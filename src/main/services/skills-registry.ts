import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

export interface RegistrySkillItem {
  id: string;
  name: string;
  category: string;
  categorySlug: string;
  subcategory: string;
  description: string;
  license?: string;
  content: string;
  builtIn: boolean;
  sourceRepo?: string;
  locallyEdited?: boolean;
}

interface SkillOverrides {
  customSkills: RegistrySkillItem[];
  deletedIds: string[];
  disabledIds: string[];
}

const CATEGORY_LABELS: Record<string, string> = {
  'popular': 'Popular',
  'agent-technologies': 'Agent Technologies',
  'api-development': 'API Development',
  'app-development': 'App Development',
  'automation-workflows': 'Automation & Workflows',
  'business-productivity': 'Business Productivity',
  'cloud-devops': 'Cloud & DevOps',
  'communication-integrations': 'Communication Integrations',
  'cybersecurity': 'Cybersecurity',
  'data-analytics': 'Data Analytics',
  'data-engineering': 'Data Engineering',
  'database-technologies': 'Database Technologies',
  'ml-ai': 'ML & AI',
  'multimedia-and-creative': 'Multimedia & Creative',
  'product-management': 'Product Management',
  'qa-testing': 'QA & Testing',
  'search-research': 'Search & Research',
  'software-engineering': 'Software Engineering',
  'technical-writing': 'Technical Writing',
  'ui-ux-design': 'UI/UX Design',
  'website-development': 'Website Development',
};

let cachedBuiltInSkills: RegistrySkillItem[] | null = null;
let cachedOverrides: SkillOverrides | null = null;

function resolveSkillsDir(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../skills'),
    path.resolve(__dirname, '../../skills'),
    path.join(process.resourcesPath || '', 'skills'),
    path.join(process.cwd(), 'skills'),
  ];
  return candidates.find(dir => dir && fs.existsSync(dir)) || null;
}

function getRemoteCachePath(): string {
  try {
    return path.join(app.getPath('userData'), 'exco-remote-skills.json');
  } catch {
    return path.join(process.cwd(), 'exco-remote-skills.json');
  }
}

const REMOTE_CACHE_VERSION = 2;

interface RemoteSkillsCache {
  version?: number;
  commitSha: string;
  syncedAt: number;
  entriesByPath: Record<string, { blobSha: string; skill: RegistrySkillItem }>;
}

let cachedRemoteSkills: RemoteSkillsCache | null = null;

function normalizeRemoteEntry(relPath: string, skill: RegistrySkillItem): RegistrySkillItem {
  const stripped = relPath.replace(/\\/g, '/').replace(/^skills\//i, '');
  const parts = stripped.split('/');
  const categorySlug = parts[0] || 'general';
  const subcategory = parts.length >= 3 ? parts[1] : '';
  const slugName = parts.length >= 2 ? parts[parts.length - 2] : path.basename(stripped, '.md');
  return {
    ...skill,
    id: stripped.replace(/\/SKILL\.md$/i, ''),
    name: skill.name || slugName,
    categorySlug,
    category: CATEGORY_LABELS[categorySlug] || categorySlug,
    subcategory,
    builtIn: true,
  };
}

function loadRemoteSkillsCache(): RemoteSkillsCache {
  if (cachedRemoteSkills) return cachedRemoteSkills;
  try {
    const file = getRemoteCachePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.entriesByPath) {
        const cache = parsed as RemoteSkillsCache;
        if (cache.version !== REMOTE_CACHE_VERSION) {
          const migrated: Record<string, { blobSha: string; skill: RegistrySkillItem }> = {};
          for (const [relPath, entry] of Object.entries(cache.entriesByPath)) {
            if (entry && entry.skill) {
              migrated[relPath] = {
                blobSha: entry.blobSha,
                skill: normalizeRemoteEntry(relPath, entry.skill),
              };
            }
          }
          cache.version = REMOTE_CACHE_VERSION;
          cache.entriesByPath = migrated;
          try {
            fs.writeFileSync(file, JSON.stringify(cache), 'utf8');
          } catch {}
        }
        cachedRemoteSkills = cache;
        return cachedRemoteSkills;
      }
    }
  } catch {}
  cachedRemoteSkills = { version: REMOTE_CACHE_VERSION, commitSha: '', syncedAt: 0, entriesByPath: {} };
  return cachedRemoteSkills;
}

export function getRemoteSyncedSkills(): RegistrySkillItem[] {
  const cache = loadRemoteSkillsCache();
  return Object.values(cache.entriesByPath || {})
    .map(entry => entry?.skill)
    .filter(Boolean);
}

function buildSkillFromRelPath(relPath: string, raw: string, sourceRepo?: string): RegistrySkillItem {
  const normalized = relPath.replace(/\\/g, '/').replace(/^skills\//i, '');
  const parts = normalized.split('/');
  const categorySlug = parts[0] || 'general';
  const subcategory = parts.length >= 3 ? parts[1] : '';
  const slugName = parts.length >= 2 ? parts[parts.length - 2] : path.basename(normalized, '.md');
  const { meta, body } = parseFrontmatter(raw);
  return {
    id: normalized.replace(/\/SKILL\.md$/i, ''),
    name: meta.name || slugName,
    categorySlug,
    category: CATEGORY_LABELS[categorySlug] || categorySlug,
    subcategory,
    description: meta.description || '',
    content: body || raw,
    builtIn: true,
    ...(sourceRepo ? { sourceRepo } : {}),
  };
}

export interface RemoteSkillsSyncResult {
  updated: boolean;
  totalRemote: number;
  addedOrUpdated: number;
  removed?: number;
  commitSha?: string;
  syncedAt?: number;
  error?: string;
}

export interface SkillsSyncStatus {
  commitSha: string;
  syncedAt: number;
  totalRemote: number;
  customRepos: Array<{ repo: string; commitSha: string; syncedAt: number; count: number }>;
}

export function getSkillsSyncStatus(): SkillsSyncStatus {
  const remote = loadRemoteSkillsCache();
  const custom = loadCustomReposCache();
  const customRepos = Object.entries(custom.repos || {}).map(([repo, entry]) => ({
    repo,
    commitSha: entry?.commitSha || '',
    syncedAt: entry?.syncedAt || 0,
    count: Object.keys(entry?.entriesByPath || {}).length,
  }));
  return {
    commitSha: remote.commitSha || '',
    syncedAt: remote.syncedAt || 0,
    totalRemote: Object.keys(remote.entriesByPath || {}).length,
    customRepos,
  };
}

let remoteSyncInFlight: Promise<RemoteSkillsSyncResult> | null = null;

/**
 * Incrementally syncs skills from github.com/Bishnucd/free-ai-skills using Git tree blob SHAs,
 * downloading only new or modified SKILL.md files so skills update live without an app release.
 */
export async function syncRemoteSkillsFromGitHub(options?: { force?: boolean }): Promise<RemoteSkillsSyncResult> {
  if (remoteSyncInFlight) return remoteSyncInFlight;
  remoteSyncInFlight = (async () => {
    const cache = loadRemoteSkillsCache();
    try {
      const treeResp = await fetch('https://api.github.com/repos/Bishnucd/free-ai-skills/git/trees/main?recursive=1', {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'EXCO-Skills-Sync',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!treeResp.ok) {
        const errorMsg =
          treeResp.status === 403 || treeResp.status === 429
            ? `GitHub API rate limit reached (HTTP ${treeResp.status}). Try again later.`
            : `GitHub returned HTTP ${treeResp.status}`;
        return {
          updated: false,
          totalRemote: getRemoteSyncedSkills().length,
          addedOrUpdated: 0,
          commitSha: cache.commitSha || undefined,
          syncedAt: cache.syncedAt || undefined,
          error: errorMsg,
        };
      }
      const treeData: any = await treeResp.json().catch(() => null);
      const commitSha = String(treeData?.sha || '');
      const treeItems: Array<{ path: string; type: string; sha: string }> = Array.isArray(treeData?.tree)
        ? treeData.tree
        : [];
      const skillBlobs = treeItems.filter(
        item => item && item.type === 'blob' && isSafeRepoRelPath(item.path) && /(?:^|\/)SKILL\.md$/i.test(item.path)
      );

      if (
        !options?.force &&
        commitSha &&
        cache.version === REMOTE_CACHE_VERSION &&
        commitSha === cache.commitSha &&
        Object.keys(cache.entriesByPath).length === skillBlobs.length &&
        Object.keys(cache.entriesByPath).length > 0
      ) {
        return {
          updated: false,
          totalRemote: skillBlobs.length,
          addedOrUpdated: 0,
          commitSha,
          syncedAt: cache.syncedAt || Date.now(),
        };
      }

      const nextEntries: Record<string, { blobSha: string; skill: RegistrySkillItem }> = {};
      const toFetch: Array<{ path: string; sha: string }> = [];

      for (const blob of skillBlobs) {
        const existing = cache.entriesByPath[blob.path];
        if (!options?.force && existing && existing.blobSha === blob.sha && existing.skill) {
          nextEntries[blob.path] = {
            blobSha: existing.blobSha,
            skill: normalizeRemoteEntry(blob.path, existing.skill),
          };
        } else {
          toFetch.push({ path: blob.path, sha: blob.sha });
        }
      }

      const CONCURRENCY = 10;
      let cursor = 0;
      let fetchedCount = 0;
      const ref = commitSha || 'main';

      const worker = async () => {
        while (cursor < toFetch.length) {
          const item = toFetch[cursor++];
          const rawUrl = `https://raw.githubusercontent.com/Bishnucd/free-ai-skills/${ref}/${item.path.split('/').map(encodeURIComponent).join('/')}`;
          try {
            const resp = await fetch(rawUrl, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
            if (!resp.ok) {
              const fallback = cache.entriesByPath[item.path];
              if (fallback?.skill) nextEntries[item.path] = { blobSha: fallback.blobSha, skill: normalizeRemoteEntry(item.path, fallback.skill) };
              continue;
            }
            const raw = await resp.text();
            const skill = buildSkillFromRelPath(item.path, raw, 'https://github.com/Bishnucd/free-ai-skills');
            const prevSkill = cache.entriesByPath[item.path]?.skill;
            if (!prevSkill || prevSkill.content !== skill.content || prevSkill.name !== skill.name || prevSkill.category !== skill.category) {
              fetchedCount++;
            }
            nextEntries[item.path] = { blobSha: item.sha, skill };
          } catch {
            const fallback = cache.entriesByPath[item.path];
            if (fallback?.skill) nextEntries[item.path] = { blobSha: fallback.blobSha, skill: normalizeRemoteEntry(item.path, fallback.skill) };
          }
        }
      };

      const workerCount = Math.min(CONCURRENCY, toFetch.length);
      if (workerCount > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }

      const removedCount = Object.keys(cache.entriesByPath).filter(p => !(p in nextEntries)).length;
      const now = Date.now();
      const updatedCache: RemoteSkillsCache = {
        version: REMOTE_CACHE_VERSION,
        commitSha: commitSha || cache.commitSha,
        syncedAt: now,
        entriesByPath: nextEntries,
      };
      cachedRemoteSkills = updatedCache;
      cachedBuiltInSkills = null;
      try {
        const file = getRemoteCachePath();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(updatedCache), 'utf8');
      } catch {}

      return {
        updated: fetchedCount > 0 || removedCount > 0 || commitSha !== cache.commitSha,
        totalRemote: Object.keys(nextEntries).length,
        addedOrUpdated: fetchedCount,
        removed: removedCount,
        commitSha,
        syncedAt: now,
      };
    } catch (err: any) {
      return {
        updated: false,
        totalRemote: getRemoteSyncedSkills().length,
        addedOrUpdated: 0,
        commitSha: cache.commitSha || undefined,
        syncedAt: cache.syncedAt || undefined,
        error: err?.message || 'Failed to check GitHub for skills updates.',
      };
    } finally {
      remoteSyncInFlight = null;
    }
  })();
  return remoteSyncInFlight;
}

function getOverridesPath(): string {
  try {
    return path.join(app.getPath('userData'), 'exco-skills-overrides.json');
  } catch {
    return path.join(process.cwd(), 'exco-skills-overrides.json');
  }
}

function getCustomReposCachePath(): string {
  try {
    return path.join(app.getPath('userData'), 'exco-custom-repos-cache.json');
  } catch {
    return path.join(process.cwd(), 'exco-custom-repos-cache.json');
  }
}

interface CustomRepoCacheEntry {
  commitSha: string;
  branch: string;
  syncedAt: number;
  entriesByPath: Record<string, { blobSha: string; skill: RegistrySkillItem }>;
}

interface CustomReposCache {
  repos: Record<string, CustomRepoCacheEntry>;
}

export interface CustomReposSyncResult {
  updated: boolean;
  syncedRepos: string[];
  addedOrUpdated: number;
  removed: number;
  upsertedSkills: RegistrySkillItem[];
  removedIds: string[];
}

let cachedCustomRepos: CustomReposCache | null = null;
let customReposSyncInFlight: Promise<CustomReposSyncResult> | null = null;

function loadCustomReposCache(): CustomReposCache {
  if (cachedCustomRepos) return cachedCustomRepos;
  try {
    const file = getCustomReposCachePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.repos && typeof parsed.repos === 'object') {
        cachedCustomRepos = parsed as CustomReposCache;
        return cachedCustomRepos;
      }
    }
  } catch {}
  cachedCustomRepos = { repos: {} };
  return cachedCustomRepos;
}

function saveCustomReposCache(cache: CustomReposCache): void {
  cachedCustomRepos = cache;
  try {
    const file = getCustomReposCachePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache), 'utf8');
  } catch {}
}

function isSafeGitHubSegment(val: string): boolean {
  return /^[A-Za-z0-9_.-]+$/.test(val) && val !== '.' && val !== '..';
}

function isSafeRepoRelPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) return false;
  return !relPath.split('/').some(seg => seg === '' || seg === '.' || seg === '..');
}

function extractOwnerRepoFromCustomSkill(skill: RegistrySkillItem): string | null {
  if (skill.builtIn) return null;
  const rawSource = (skill.sourceRepo || '').trim();
  let owner = '';
  let repo = '';
  const urlMatch = rawSource.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  if (urlMatch) {
    owner = urlMatch[1];
    repo = urlMatch[2].replace(/\.git$/i, '');
  } else if (/^[^/\s]+\/[^/\s]+$/.test(rawSource)) {
    const parts = rawSource.split('/');
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  } else {
    const idMatch = (skill.id || '').match(/^gh:([^/]+)\/([^/]+)\//);
    if (idMatch) {
      owner = idMatch[1];
      repo = idMatch[2];
    }
  }
  if (!isSafeGitHubSegment(owner) || !isSafeGitHubSegment(repo)) return null;
  const slug = `${owner}/${repo}`;
  if (slug.toLowerCase() === 'bishnucd/free-ai-skills') return null;
  return slug;
}

function buildCustomRepoSkill(owner: string, repo: string, relPath: string, rawMarkdown: string): RegistrySkillItem {
  const normalized = relPath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const fallbackName = parts.length >= 2 ? parts[parts.length - 2] : repo;
  const fallbackCategory = parts.length >= 3 && parts[0].toLowerCase() === 'skills' ? parts[1] : `GitHub: ${repo}`;
  const raw = (rawMarkdown || '').trim();
  const { meta, body } = parseFrontmatter(raw);

  let headingTitle = '';
  if (!meta.name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1) headingTitle = h1[1].trim();
  }

  let inferredDesc = meta.description || '';
  if (!inferredDesc) {
    const lines = body
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#') && !l.startsWith('```'));
    if (lines[0]) inferredDesc = lines[0].slice(0, 220);
  }

  const category = meta.category || fallbackCategory;
  return {
    id: `gh:${owner}/${repo}/${normalized}`,
    name: meta.name || headingTitle || fallbackName,
    category,
    categorySlug: category.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    subcategory: '',
    description: inferredDesc || 'Custom Markdown AI Skill instructions',
    license: meta.license || 'MIT',
    content: body || raw,
    builtIn: false,
    sourceRepo: `${owner}/${repo}`,
  };
}

function skillChanged(a: RegistrySkillItem, b: RegistrySkillItem): boolean {
  return (
    a.name !== b.name ||
    a.category !== b.category ||
    a.description !== b.description ||
    a.content !== b.content ||
    (a.license || '') !== (b.license || '')
  );
}

/**
 * Incrementally syncs all user-imported GitHub skill repositories (gh:owner/repo/...)
 * using Git tree/blob SHAs so new or updated SKILL.md files arrive automatically.
 */
export async function syncCustomReposFromGitHub(): Promise<CustomReposSyncResult> {
  if (customReposSyncInFlight) return customReposSyncInFlight;
  customReposSyncInFlight = (async () => {
    const empty: CustomReposSyncResult = {
      updated: false,
      syncedRepos: [],
      addedOrUpdated: 0,
      removed: 0,
      upsertedSkills: [],
      removedIds: [],
    };
    try {
      const initialOverrides = loadOverrides();
      const repoMap = new Map<string, string>();
      for (const s of initialOverrides.customSkills) {
        const slug = extractOwnerRepoFromCustomSkill(s);
        if (slug) repoMap.set(slug.toLowerCase(), slug);
      }
      if (repoMap.size === 0) return empty;

      const cache = loadCustomReposCache();
      let cacheDirty = false;
      const syncedRepos: string[] = [];
      const repoResults = new Map<string, { repoPrefix: string; entries: RegistrySkillItem[]; complete: boolean }>();

      for (const [, repoSlug] of repoMap) {
        const [owner, repo] = repoSlug.split('/');
        const existingRepoCache = cache.repos[repoSlug];
        const branchCandidates = Array.from(
          new Set([existingRepoCache?.branch, 'HEAD', 'main', 'master'].filter(Boolean) as string[])
        );

        let treeData: any = null;
        let branchUsed = existingRepoCache?.branch || 'HEAD';
        let rateLimited = false;

        for (const branch of branchCandidates) {
          try {
            const resp = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
              cache: 'no-store',
              headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': 'EXCO-Skills-Sync',
              },
              signal: AbortSignal.timeout(10000),
            });
            if (resp.status === 403 || resp.status === 429) {
              rateLimited = true;
              break;
            }
            if (resp.ok) {
              treeData = await resp.json().catch(() => null);
              branchUsed = branch;
              break;
            }
          } catch {}
        }

        if (rateLimited) break;
        if (!treeData?.tree || !Array.isArray(treeData.tree)) continue;

        syncedRepos.push(repoSlug);
        const commitSha = String(treeData.sha || '');
        const allSkillBlobs: Array<{ path: string; sha: string }> = treeData.tree.filter(
          (item: any) => item && item.type === 'blob' && isSafeRepoRelPath(item.path) && /(?:^|\/)SKILL\.md$/i.test(item.path)
        );
        const skillBlobs = allSkillBlobs.slice(0, 500);
        const complete = !treeData.truncated && allSkillBlobs.length <= 500;

        if (
          commitSha &&
          existingRepoCache &&
          existingRepoCache.commitSha === commitSha &&
          Object.keys(existingRepoCache.entriesByPath || {}).length > 0
        ) {
          repoResults.set(repoSlug, {
            repoPrefix: `gh:${owner}/${repo}/`,
            entries: Object.values(existingRepoCache.entriesByPath).map(e => e.skill).filter(Boolean),
            complete,
          });
          continue;
        }

        const nextEntries: Record<string, { blobSha: string; skill: RegistrySkillItem }> = {};
        const toFetch: Array<{ path: string; sha: string }> = [];

        for (const blob of skillBlobs) {
          const cached = existingRepoCache?.entriesByPath?.[blob.path];
          if (cached && cached.blobSha === blob.sha && cached.skill) {
            nextEntries[blob.path] = cached;
          } else {
            toFetch.push({ path: blob.path, sha: blob.sha });
          }
        }

        const CONCURRENCY = 10;
        let cursor = 0;
        const ref = commitSha || (branchUsed === 'HEAD' ? 'main' : branchUsed);

        const worker = async () => {
          while (cursor < toFetch.length) {
            const item = toFetch[cursor++];
            const encodedPath = item.path.split('/').map(encodeURIComponent).join('/');
            const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${encodedPath}`;
            try {
              const resp = await fetch(rawUrl, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
              if (!resp.ok) {
                const cached = existingRepoCache?.entriesByPath?.[item.path];
                if (cached) nextEntries[item.path] = cached;
                continue;
              }
              const rawText = await resp.text();
              const skill = buildCustomRepoSkill(owner, repo, item.path, rawText);
              nextEntries[item.path] = { blobSha: item.sha, skill };
            } catch {
              const cached = existingRepoCache?.entriesByPath?.[item.path];
              if (cached) nextEntries[item.path] = cached;
            }
          }
        };

        const workerCount = Math.min(CONCURRENCY, toFetch.length);
        if (workerCount > 0) {
          await Promise.all(Array.from({ length: workerCount }, () => worker()));
        }

        cache.repos[repoSlug] = {
          commitSha: commitSha || existingRepoCache?.commitSha || '',
          branch: branchUsed,
          syncedAt: Date.now(),
          entriesByPath: nextEntries,
        };
        cacheDirty = true;

        repoResults.set(repoSlug, {
          repoPrefix: `gh:${owner}/${repo}/`,
          entries: Object.values(nextEntries).map(e => e.skill).filter(Boolean),
          complete,
        });
      }

      if (cacheDirty) {
        saveCustomReposCache(cache);
      }

      if (repoResults.size === 0) return empty;

      // Re-read latest overrides before merging to avoid overwriting concurrent user edits
      const latest = loadOverrides();
      const deletedSet = new Set(latest.deletedIds);
      const existingById = new Map(latest.customSkills.map(s => [s.id, s]));

      const upsertedMap = new Map<string, RegistrySkillItem>();
      const removedIdsSet = new Set<string>();

      for (const [, { repoPrefix, entries, complete }] of repoResults) {
        const fetchedIds = new Set(entries.map(e => e.id));
        for (const remoteSkill of entries) {
          if (deletedSet.has(remoteSkill.id)) continue;
          const existing = existingById.get(remoteSkill.id);
          if (existing?.locallyEdited) continue;
          if (!existing || skillChanged(existing, remoteSkill)) {
            upsertedMap.set(remoteSkill.id, remoteSkill);
          }
        }
        if (complete) {
          for (const existing of latest.customSkills) {
            if (existing.id.startsWith(repoPrefix) && !existing.locallyEdited && !fetchedIds.has(existing.id)) {
              removedIdsSet.add(existing.id);
            }
          }
        }
      }

      const upsertedSkills = Array.from(upsertedMap.values());
      const removedIds = Array.from(removedIdsSet);

      if (upsertedSkills.length === 0 && removedIds.length === 0) {
        return {
          updated: false,
          syncedRepos,
          addedOrUpdated: 0,
          removed: 0,
          upsertedSkills: [],
          removedIds: [],
        };
      }

      const updatedCustomSkills: RegistrySkillItem[] = [];
      const seen = new Set<string>();

      for (const existing of latest.customSkills) {
        if (removedIdsSet.has(existing.id)) continue;
        const replacement = upsertedMap.get(existing.id);
        if (replacement) {
          updatedCustomSkills.push(replacement);
          seen.add(existing.id);
        } else {
          updatedCustomSkills.push(existing);
          seen.add(existing.id);
        }
      }

      const newlyAdded = upsertedSkills.filter(s => !seen.has(s.id));
      const mergedCustomSkills = [...newlyAdded, ...updatedCustomSkills];

      syncSkillOverrides({
        customSkills: mergedCustomSkills,
        deletedIds: latest.deletedIds,
        disabledIds: latest.disabledIds,
      });

      return {
        updated: true,
        syncedRepos,
        addedOrUpdated: upsertedSkills.length,
        removed: removedIds.length,
        upsertedSkills,
        removedIds,
      };
    } catch {
      return empty;
    } finally {
      customReposSyncInFlight = null;
    }
  })();
  return customReposSyncInFlight;
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw.trim() };
  const meta: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim();
    }
  }
  return { meta, body: match[2].trim() };
}

function loadBuiltInSkills(): RegistrySkillItem[] {
  if (cachedBuiltInSkills) return cachedBuiltInSkills;

  const remoteSkills = getRemoteSyncedSkills();
  if (remoteSkills.length > 0) {
    cachedBuiltInSkills = remoteSkills;
    return cachedBuiltInSkills;
  }

  const byId = new Map<string, RegistrySkillItem>();
  const skillsDir = resolveSkillsDir();
  if (skillsDir) {
    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.toLowerCase() === 'skill.md') {
          const rel = path.relative(skillsDir, full);
          const raw = fs.readFileSync(full, 'utf8');
          const skill = buildSkillFromRelPath(rel, raw);
          byId.set(skill.id, skill);
        }
      }
    };

    try {
      walk(skillsDir);
    } catch (err) {
      console.warn('[SkillsRegistry] Failed to load skills directory:', err);
    }
  }

  cachedBuiltInSkills = Array.from(byId.values());
  return cachedBuiltInSkills;
}

function loadOverrides(): SkillOverrides {
  if (cachedOverrides) return cachedOverrides;
  try {
    const file = getOverridesPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      cachedOverrides = {
        customSkills: Array.isArray(parsed.customSkills) ? parsed.customSkills : [],
        deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
        disabledIds: Array.isArray(parsed.disabledIds) ? parsed.disabledIds : [],
      };
      return cachedOverrides;
    }
  } catch {}
  cachedOverrides = { customSkills: [], deletedIds: [], disabledIds: [] };
  return cachedOverrides;
}

export function syncSkillOverrides(overrides: Partial<SkillOverrides>): { totalActive: number } {
  const next: SkillOverrides = {
    customSkills: Array.isArray(overrides.customSkills) ? overrides.customSkills : [],
    deletedIds: Array.isArray(overrides.deletedIds) ? overrides.deletedIds : [],
    disabledIds: Array.isArray(overrides.disabledIds) ? overrides.disabledIds : [],
  };
  cachedOverrides = next;
  try {
    const file = getOverridesPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next), 'utf8');
  } catch {}
  return { totalActive: getActiveSkills().length };
}

export function getActiveSkills(): RegistrySkillItem[] {
  const builtIns = loadBuiltInSkills();
  const overrides = loadOverrides();
  const deleted = new Set(overrides.deletedIds);
  const disabled = new Set(overrides.disabledIds);
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const deduped: RegistrySkillItem[] = [];

  for (const s of [...overrides.customSkills, ...builtIns]) {
    if (!s?.id || deleted.has(s.id) || disabled.has(s.id)) continue;
    const normId = s.id.replace(/^skills\//i, '').toLowerCase();
    const normName = (s.name || '').trim().toLowerCase();
    if (seenIds.has(normId)) continue;
    if (normName && seenNames.has(normName)) continue;
    seenIds.add(normId);
    if (normName) seenNames.add(normName);
    deduped.push(s);
  }
  return deduped;
}

export function searchActiveSkills(query: string, category?: string, limit = 12): RegistrySkillItem[] {
  const skills = getActiveSkills();
  const q = (query || '').trim().toLowerCase();
  const catFilter = (category || '').trim().toLowerCase();

  const pool = catFilter
    ? skills.filter(s => s.category.toLowerCase().includes(catFilter) || s.categorySlug.toLowerCase().includes(catFilter))
    : skills;

  if (!q) return pool.slice(0, limit);

  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'into', 'what', 'how', 'can', 'you', 'are', 'was', 'were', 'who', 'why', 'when', 'where', 'hear', 'talk', 'tell', 'say', 'yes', 'hey', 'please', 'help', 'make', 'create', 'build']);
  const tokens = q
    .split(/[^a-z0-9+.#-]+/)
    .filter(tok => tok.length >= 3 && !stopWords.has(tok));
  const scored: Array<{ skill: RegistrySkillItem; score: number }> = [];

  for (const s of pool) {
    const nameL = s.name.toLowerCase();
    const descL = s.description.toLowerCase();
    const catL = `${s.category} ${s.subcategory}`.toLowerCase();
    let score = 0;
    if (nameL === q) score += 20;
    else if (q.length >= 4 && nameL.includes(q)) score += 10;
    for (const tok of tokens) {
      const wordRe = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (wordRe.test(nameL)) score += 6;
      if (wordRe.test(catL)) score += 3;
      if (wordRe.test(descL)) score += 2;
    }
    if (score >= 4) scored.push({ skill: s, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(x => x.skill);
}

export function loadActiveSkill(idOrName: string): RegistrySkillItem | null {
  const needle = (idOrName || '').trim().toLowerCase();
  if (!needle) return null;
  const active = getActiveSkills();
  return (
    active.find(s => s.id.toLowerCase() === needle) ||
    active.find(s => s.name.toLowerCase() === needle) ||
    active.find(s => s.id.toLowerCase().endsWith(`/${needle}`) || s.name.toLowerCase().includes(needle)) ||
    null
  );
}

export function buildUniversalSkillsPrompt(userQuery: string, rendererSkillContext?: string): string | undefined {
  const active = getActiveSkills();
  if (active.length === 0 && !rendererSkillContext) return undefined;

  const categories = Array.from(new Set(active.map(s => s.category))).sort();
  const matched = searchActiveSkills(userQuery, undefined, 3);

  const lines: string[] = [
    `[EXCO AI Skills System — ${active.length} active SKILL.md workflows enabled across ${categories.length} categories: ${categories.join(', ')}]`,
    'Use the applicable AI Skill instructions below whenever relevant to structure accurate, production-grade answers.',
  ];

  if (matched.length > 0) {
    lines.push('\nRelevant Active AI Skills Matched for This Task:');
    for (const s of matched) {
      const snippet = s.content.slice(0, 1500).trim();
      lines.push(`\n### Skill: ${s.name} (${s.category})\nID: ${s.id}\nSummary: ${s.description}\n${snippet}`);
    }
  } else if (rendererSkillContext) {
    lines.push(`\n${rendererSkillContext}`);
  } else {
    // Also surface custom user skills if only a few exist so user-added skills always apply
    const customOnly = active.filter(s => !s.builtIn).slice(0, 3);
    for (const s of customOnly) {
      lines.push(`\n### Custom Skill: ${s.name} (${s.category})\nSummary: ${s.description}\n${s.content.slice(0, 1000).trim()}`);
    }
  }

  return lines.join('\n');
}
