/**
 * EXCO Shared Skill Deduplication Utilities
 * Single source of truth used by both Main (skills-registry.ts) and Renderer (skillsStore.ts)
 * to detect and delete duplicate AI skills across built-ins, remote sync, uploads, and GitHub imports.
 */

export interface DedupeSkillLike {
  id: string;
  name: string;
  description?: string;
  content: string;
  builtIn?: boolean;
  locallyEdited?: boolean;
  sourceRepo?: string;
}

export type DuplicateReason = 'id' | 'name' | 'content';

export interface DuplicateMatch<T extends DedupeSkillLike> {
  match: T;
  reason: DuplicateReason;
}

export interface DuplicateRemovalDetail<T extends DedupeSkillLike> {
  removed: T;
  kept: T;
  reason: DuplicateReason;
}

export function normalizeSkillIdKey(id: string): string {
  return (id || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^skills\//i, '')
    .replace(/(?:\/SKILL)?\.md$/i, '')
    .toLowerCase();
}

export function normalizeSkillNameKey(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeSkillContentKey(content: string): string {
  const stripped = (content || '')
    .trim()
    .replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return stripped.length >= 40 ? stripped : '';
}

function getSkillDedupeKeys(skill: DedupeSkillLike): {
  idKey: string;
  nameKey: string;
  contentKey: string;
} {
  return {
    idKey: normalizeSkillIdKey(skill.id),
    nameKey: normalizeSkillNameKey(skill.name),
    contentKey: normalizeSkillContentKey(skill.content),
  };
}

/**
 * Checks whether `candidate` duplicates any skill in `existing`.
 */
export function findDuplicateSkill<T extends DedupeSkillLike>(
  candidate: DedupeSkillLike,
  existing: T[]
): DuplicateMatch<T> | null {
  const cand = getSkillDedupeKeys(candidate);
  if (!cand.idKey) return null;

  for (const item of existing) {
    if (!item?.id) continue;
    const keys = getSkillDedupeKeys(item);
    if (cand.idKey === keys.idKey) return { match: item, reason: 'id' };
    if (cand.nameKey && cand.nameKey.length >= 2 && cand.nameKey === keys.nameKey) {
      return { match: item, reason: 'name' };
    }
    if (cand.contentKey && cand.contentKey === keys.contentKey) {
      return { match: item, reason: 'content' };
    }
  }
  return null;
}

/**
 * Deduplicates an ordered list of skills in place order (first seen entry wins).
 */
export function dedupeSkillList<T extends DedupeSkillLike>(skills: T[]): {
  unique: T[];
  removed: Array<DuplicateRemovalDetail<T>>;
} {
  const unique: T[] = [];
  const removed: Array<DuplicateRemovalDetail<T>> = [];
  const byId = new Map<string, T>();
  const byName = new Map<string, T>();
  const byContent = new Map<string, T>();

  for (const skill of skills) {
    if (!skill?.id) continue;
    const { idKey, nameKey, contentKey } = getSkillDedupeKeys(skill);

    let kept: T | undefined;
    let reason: DuplicateReason | undefined;

    if (idKey && byId.has(idKey)) {
      kept = byId.get(idKey);
      reason = 'id';
    } else if (nameKey && nameKey.length >= 2 && byName.has(nameKey)) {
      kept = byName.get(nameKey);
      reason = 'name';
    } else if (contentKey && byContent.has(contentKey)) {
      kept = byContent.get(contentKey);
      reason = 'content';
    }

    if (kept && reason) {
      removed.push({ removed: skill, kept, reason });
      continue;
    }

    unique.push(skill);
    if (idKey) byId.set(idKey, skill);
    if (nameKey && nameKey.length >= 2) byName.set(nameKey, skill);
    if (contentKey) byContent.set(contentKey, skill);
  }

  return { unique, removed };
}

/**
 * Persistently detects and deletes duplicate skills across customSkills and builtIns:
 * 1. Deduplicates built-in/remote skills against each other.
 * 2. Deduplicates customSkills among themselves (keeping `locallyEdited` entries first).
 * 3. Deletes unedited custom/imported copies that duplicate a built-in skill while migrating disabled flags cleanly.
 */
export function cleanupPersistedSkillsState<T extends DedupeSkillLike>(params: {
  customSkills: T[];
  builtInSkills: T[];
  disabledIds: string[];
  deletedIds: string[];
}): {
  changed: boolean;
  customSkills: T[];
  builtInSkills: T[];
  disabledIds: string[];
  deletedIds: string[];
  removedCount: number;
  remappedIds: Record<string, string>;
  removedDetails: Array<DuplicateRemovalDetail<T>>;
} {
  const cleanBuiltInRes = dedupeSkillList(params.builtInSkills || []);
  const cleanBuiltIns = cleanBuiltInRes.unique;

  const customList = Array.isArray(params.customSkills) ? params.customSkills : [];
  // Prioritize locallyEdited skills so user modifications never get dropped in favor of unedited duplicates
  const orderedCustom = [
    ...customList.filter(s => s && s.locallyEdited),
    ...customList.filter(s => s && !s.locallyEdited),
  ];
  const customDedupe = dedupeSkillList(orderedCustom);

  const remappedIds: Record<string, string> = {};
  const removedDetails: Array<DuplicateRemovalDetail<T>> = [...cleanBuiltInRes.removed, ...customDedupe.removed];
  for (const r of customDedupe.removed) {
    remappedIds[r.removed.id] = r.kept.id;
  }

  const finalCustom: T[] = [];
  for (const custom of customDedupe.unique) {
    const dupBuiltIn = findDuplicateSkill(custom, cleanBuiltIns);
    if (dupBuiltIn && !custom.locallyEdited) {
      removedDetails.push({
        removed: custom,
        kept: dupBuiltIn.match,
        reason: dupBuiltIn.reason,
      });
      remappedIds[custom.id] = dupBuiltIn.match.id;
      continue;
    }
    finalCustom.push(custom);
  }

  const rawDisabled = Array.isArray(params.disabledIds) ? params.disabledIds : [];
  const nextDisabled = Array.from(
    new Set(
      rawDisabled
        .map(id => remappedIds[id] || id)
        .filter(Boolean)
    )
  );

  const rawDeleted = Array.isArray(params.deletedIds) ? params.deletedIds : [];
  const nextDeleted = Array.from(new Set(rawDeleted.filter(Boolean)));

  const removedCount = removedDetails.length;
  const changed =
    removedCount > 0 ||
    finalCustom.length !== customList.length ||
    nextDisabled.length !== rawDisabled.length ||
    nextDeleted.length !== rawDeleted.length;

  return {
    changed,
    customSkills: finalCustom,
    builtInSkills: cleanBuiltIns,
    disabledIds: nextDisabled,
    deletedIds: nextDeleted,
    removedCount,
    remappedIds,
    removedDetails,
  };
}
