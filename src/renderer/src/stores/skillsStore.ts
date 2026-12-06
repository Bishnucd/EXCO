import builtInSkillsRaw from '../data/builtInSkills.json';
import { cleanupPersistedSkillsState, dedupeSkillList } from '@shared/utils/skillDedupe';

export interface SkillItem {
  id: string;
  name: string;
  category: string;
  categorySlug: string;
  subcategory?: string;
  description: string;
  license?: string;
  content: string;
  builtIn?: boolean;
  sourceRepo?: string;
  locallyEdited?: boolean;
}

export type CustomListScope = 'api-keys' | 'plugins' | 'skills';

export interface CustomList {
  id: string;
  scope: CustomListScope;
  name: string;
  itemIds: string[];
  createdAt: number;
}

interface PersistedSkillsState {
  customSkills: SkillItem[];
  deletedIds: string[];
  disabledIds: string[];
  customCategories: string[];
}

const SKILLS_STORAGE_KEY = 'exco:skills:state:v1';
const CUSTOM_LISTS_STORAGE_KEY = 'exco:custom-lists:v1';

const BUILT_IN_SKILLS: SkillItem[] = Array.isArray(builtInSkillsRaw)
  ? (builtInSkillsRaw as SkillItem[])
  : [];

let remoteSyncedSkills: SkillItem[] = [];

function getMergedBuiltInSkills(): SkillItem[] {
  const source = remoteSyncedSkills.length === 0 ? BUILT_IN_SKILLS : remoteSyncedSkills;
  return dedupeSkillList(source).unique;
}

export async function hydrateRemoteSkills(): Promise<SkillItem[]> {
  try {
    const remote = await (window as any).exco?.skills?.getRemote?.();
    if (Array.isArray(remote) && remote.length > 0) {
      remoteSyncedSkills = dedupeSkillList(remote).unique;
      detectAndDeleteDuplicateSkills({ notify: false });
      window.dispatchEvent(new CustomEvent('exco:skills-updated'));
    }
  } catch {}
  return remoteSyncedSkills;
}

export function applySyncedCustomRepoDelta(payload: {
  upsertedSkills?: SkillItem[];
  removedIds?: string[];
}): boolean {
  const upsertedList = Array.isArray(payload?.upsertedSkills) ? payload.upsertedSkills : [];
  const removedList = Array.isArray(payload?.removedIds) ? payload.removedIds : [];
  if (upsertedList.length === 0 && removedList.length === 0) return false;

  const current = loadPersistedSkillsState();
  const deletedSet = new Set(current.deletedIds);
  const removedSet = new Set(removedList);
  const upsertedById = new Map<string, SkillItem>();
  for (const s of upsertedList) {
    if (s && s.id) upsertedById.set(s.id, s);
  }

  let changed = false;
  const nextCustomSkills: SkillItem[] = [];

  for (const existing of current.customSkills) {
    if (removedSet.has(existing.id) && !existing.locallyEdited) {
      changed = true;
      continue;
    }
    const replacement = upsertedById.get(existing.id);
    if (replacement) {
      upsertedById.delete(existing.id);
      if (!existing.locallyEdited) {
        nextCustomSkills.push(replacement);
        changed = true;
        continue;
      }
    }
    nextCustomSkills.push(existing);
  }

  const additions: SkillItem[] = [];
  for (const candidate of upsertedById.values()) {
    if (!deletedSet.has(candidate.id)) {
      additions.push(candidate);
      changed = true;
    }
  }

  if (!changed) return false;

  const nextState: PersistedSkillsState = {
    ...current,
    customSkills: [...additions, ...nextCustomSkills],
  };
  savePersistedSkillsState(nextState);
  window.dispatchEvent(new CustomEvent('exco:skills-updated'));
  return true;
}

if (typeof window !== 'undefined') {
  void hydrateRemoteSkills();
  try {
    (window as any).exco?.skills?.onRemoteSynced?.(() => {
      void hydrateRemoteSkills();
    });
    (window as any).exco?.skills?.onCustomReposSynced?.((delta: { upsertedSkills?: SkillItem[]; removedIds?: string[] }) => {
      applySyncedCustomRepoDelta(delta);
    });
  } catch {}
}

export function getBuiltInSkillCategories(): string[] {
  const set = new Set<string>();
  for (const s of getMergedBuiltInSkills()) {
    if (s.category && s.category.trim()) {
      set.add(s.category.trim());
    }
  }
  return Array.from(set).sort((a, b) => {
    if (a === 'Popular') return -1;
    if (b === 'Popular') return 1;
    return a.localeCompare(b);
  });
}

export function parseSkillMarkdown(rawMarkdown: string, fallbackName = 'custom-skill', fallbackCategory = 'Custom'): {
  name: string;
  description: string;
  license: string;
  category: string;
  content: string;
} {
  const raw = (rawMarkdown || '').trim();
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta: Record<string, string> = {};
  let body = raw;

  if (fmMatch) {
    body = fmMatch[2].trim();
    for (const line of fmMatch[1].split(/\r?\n/)) {
      const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (kv) {
        meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim();
      }
    }
  }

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

  return {
    name: meta.name || headingTitle || fallbackName,
    description: inferredDesc || 'Custom Markdown AI Skill instructions',
    license: meta.license || 'MIT',
    category: meta.category || fallbackCategory,
    content: body || raw,
  };
}

export function loadPersistedSkillsState(): PersistedSkillsState {
  try {
    const raw = localStorage.getItem(SKILLS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        customSkills: Array.isArray(parsed.customSkills) ? parsed.customSkills : [],
        deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
        disabledIds: Array.isArray(parsed.disabledIds) ? parsed.disabledIds : [],
        customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
      };
    }
  } catch {}
  return { customSkills: [], deletedIds: [], disabledIds: [], customCategories: [] };
}

export function syncSkillsToMain(state?: PersistedSkillsState): void {
  const s = state || loadPersistedSkillsState();
  try {
    (window as any).exco?.skills?.syncState?.({
      customSkills: s.customSkills,
      deletedIds: s.deletedIds,
      disabledIds: s.disabledIds,
    });
  } catch {}
}

function remapCustomSkillLists(remappedIds: Record<string, string>): void {
  if (Object.keys(remappedIds).length === 0) return;
  try {
    const lists = loadCustomLists();
    let listsChanged = false;
    const nextSkillLists = lists.skills.map(list => {
      const remapped = Array.from(
        new Set((list.itemIds || []).map(id => remappedIds[id] || id).filter(Boolean))
      );
      if (
        remapped.length !== (list.itemIds || []).length ||
        remapped.some((id, idx) => id !== list.itemIds[idx])
      ) {
        listsChanged = true;
        return { ...list, itemIds: remapped };
      }
      return list;
    });
    if (listsChanged) {
      saveCustomLists({ ...lists, skills: nextSkillLists });
    }
  } catch {}
}

function normalizeStateWithDedupe(state: PersistedSkillsState): {
  state: PersistedSkillsState;
  changed: boolean;
  removedCount: number;
  removedNames: string[];
} {
  const cleaned = cleanupPersistedSkillsState({
    customSkills: Array.isArray(state.customSkills) ? state.customSkills : [],
    builtInSkills: getMergedBuiltInSkills(),
    disabledIds: Array.isArray(state.disabledIds) ? state.disabledIds : [],
    deletedIds: Array.isArray(state.deletedIds) ? state.deletedIds : [],
  });
  const nextState: PersistedSkillsState = {
    customSkills: cleaned.customSkills,
    deletedIds: cleaned.deletedIds,
    disabledIds: cleaned.disabledIds,
    customCategories: Array.from(new Set((state.customCategories || []).map(c => c.trim()).filter(Boolean))),
  };
  if (cleaned.changed) {
    remapCustomSkillLists(cleaned.remappedIds);
  }
  return {
    state: nextState,
    changed: cleaned.changed,
    removedCount: cleaned.removedCount,
    removedNames: cleaned.removedDetails.map(d => d.removed.name),
  };
}

export function savePersistedSkillsState(state: PersistedSkillsState): PersistedSkillsState {
  const { state: cleanState } = normalizeStateWithDedupe(state);
  try {
    localStorage.setItem(SKILLS_STORAGE_KEY, JSON.stringify(cleanState));
  } catch {}
  syncSkillsToMain(cleanState);
  return cleanState;
}

export function detectAndDeleteDuplicateSkills(options?: { notify?: boolean }): {
  removedCount: number;
  remainingCount: number;
  removedNames: string[];
} {
  const raw = loadPersistedSkillsState();
  const { state: cleanState, changed, removedCount, removedNames } = normalizeStateWithDedupe(raw);
  if (changed) {
    try {
      localStorage.setItem(SKILLS_STORAGE_KEY, JSON.stringify(cleanState));
    } catch {}
    syncSkillsToMain(cleanState);
    if (options?.notify !== false && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('exco:skills-updated'));
    }
  }
  return {
    removedCount,
    remainingCount: getResolvedSkills(cleanState).length,
    removedNames,
  };
}

export function getResolvedSkills(state: PersistedSkillsState): Array<SkillItem & { enabled: boolean }> {
  const deletedSet = new Set(state.deletedIds);
  const disabledSet = new Set(state.disabledIds);
  const nonDeleted = [...state.customSkills, ...getMergedBuiltInSkills()].filter(
    s => s?.id && !deletedSet.has(s.id)
  );
  const { unique } = dedupeSkillList(nonDeleted);
  return unique.map(skill => ({
    ...skill,
    enabled: !disabledSet.has(skill.id),
  }));
}

export function loadCustomLists(): Record<CustomListScope, CustomList[]> {
  try {
    const raw = localStorage.getItem(CUSTOM_LISTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        'api-keys': Array.isArray(parsed['api-keys']) ? parsed['api-keys'] : [],
        plugins: Array.isArray(parsed.plugins) ? parsed.plugins : [],
        skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      };
    }
  } catch {}
  return { 'api-keys': [], plugins: [], skills: [] };
}

export function saveCustomLists(lists: Record<CustomListScope, CustomList[]>): void {
  try {
    localStorage.setItem(CUSTOM_LISTS_STORAGE_KEY, JSON.stringify(lists));
  } catch {}
}

/**
 * Selects up to `maxSkills` active skills matching the user's prompt so EXCO AI
 * leverages relevant domain SKILL.md workflows without overflowing context tokens.
 */
export function buildActiveSkillContext(userPrompt: string, maxSkills = 3): string | undefined {
  const trimmed = (userPrompt || '').trim().toLowerCase();
  if (!trimmed || trimmed.length < 3) return undefined;

  const state = loadPersistedSkillsState();
  const activeSkills = getResolvedSkills(state).filter(s => s.enabled);
  if (activeSkills.length === 0) return undefined;

  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'into', 'what', 'how', 'can', 'you', 'are', 'was', 'were', 'who', 'why', 'when', 'where', 'hear', 'talk', 'tell', 'say', 'yes', 'hey', 'please', 'help', 'make', 'create', 'build', 'code', 'file', 'files', 'using', 'used']);
  const tokens = Array.from(
    new Set(
      trimmed
        .split(/[^a-z0-9+.#-]+/)
        .filter(w => w.length >= 3 && !stopWords.has(w))
    )
  );
  if (tokens.length === 0) return undefined;

  const scored: Array<{ skill: SkillItem; score: number }> = [];
  for (const skill of activeSkills) {
    const nameL = skill.name.toLowerCase();
    const descL = skill.description.toLowerCase();
    const catL = `${skill.category} ${skill.subcategory || ''}`.toLowerCase();
    let score = 0;

    for (const tok of tokens) {
      const wordRe = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (wordRe.test(nameL)) score += 6;
      if (wordRe.test(catL)) score += 3;
      if (wordRe.test(descL)) score += 2;
    }

    if (score >= 4) {
      if (!skill.builtIn) score += 2; // Slightly prioritize user-added custom skills on ties
      scored.push({ skill, score });
    }
  }

  if (scored.length === 0) return undefined;
  scored.sort((a, b) => b.score - a.score);
  const picked = scored.slice(0, maxSkills);

  return picked
    .map(({ skill }) => {
      const snippet = skill.content.slice(0, 1400).trim();
      return `### Active AI Skill: ${skill.name} (${skill.category})\n${skill.description}\n\n${snippet}`;
    })
    .join('\n\n---\n\n');
}
