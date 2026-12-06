import { describe, it, expect } from 'vitest';
import {
  dedupeSkillList,
  findDuplicateSkill,
  cleanupPersistedSkillsState,
  normalizeSkillIdKey,
  normalizeSkillNameKey,
  normalizeSkillContentKey,
} from './skillDedupe';
import builtInSkillsRaw from '../../renderer/src/data/builtInSkills.json';

describe('skillDedupe utilities', () => {
  it('detects and removes duplicates by normalized id, name, and content', () => {
    const sharedBody =
      '--- \nname: copy\n---\n# Structured Workflow\nRun unit tests, inspect git diffs, and verify build gates carefully.';
    const input = [
      { id: 'popular/react', name: 'React Patterns', content: 'Always use functional components cleanly in TypeScript.' },
      { id: 'skills/popular/react/SKILL.md', name: 'React Alt Name', content: 'Different text' },
      { id: 'custom:1', name: 'react-patterns', content: 'Different text 2' },
      { id: 'custom:2', name: 'Alpha Workflow', content: sharedBody },
      { id: 'gh:someone/repo/skills/workflow/SKILL.md', name: 'Totally Renamed Workflow', content: '# Structured Workflow\n  Run unit tests, inspect git diffs, and verify build gates carefully.' },
      { id: 'custom:unique', name: 'Unique Tool', content: 'Short' },
      { id: 'custom:unique-2', name: 'Another Short Tool', content: 'Short' },
    ];

    const res = dedupeSkillList(input);
    expect(res.unique.map(s => s.id)).toEqual([
      'popular/react',
      'custom:2',
      'custom:unique',
      'custom:unique-2',
    ]);
    expect(res.removed).toHaveLength(3);
    expect(res.removed.map(r => r.reason)).toEqual(['id', 'name', 'content']);
  });

  it('prunes unedited duplicates from customSkills while preserving locallyEdited overrides and disabled state', () => {
    const builtIns = [
      {
        id: 'dev-workflows/ralph-loop',
        name: 'Ralph Loop',
        content: '# Ralph Loop\nIterate against tests and verification checks until every acceptance criterion passes.',
        builtIn: true,
      },
      {
        id: 'popular/clean-code',
        name: 'Clean Code',
        content: '# Clean Code\nKeep functions small, focused, and easy to read with shallow nesting.',
        builtIn: true,
      },
    ];

    const customSkills = [
      {
        id: 'gh:snarktank/ralph/skills/ralph/SKILL.md',
        name: 'ralph-loop',
        content: '# Ralph Loop\nIterate against tests and verification checks until every acceptance criterion passes.',
        builtIn: false,
      },
      {
        id: 'custom:edited-clean-code',
        name: 'Clean Code',
        content: '# Clean Code (Team Custom)\nAlways enforce team ESLint + Prettier formatting before commit.',
        builtIn: false,
        locallyEdited: true,
      },
      {
        id: 'custom:dup-unedited-clean',
        name: 'clean-code',
        content: '# Clean Code\nKeep functions small, focused, and easy to read with shallow nesting.',
        builtIn: false,
      },
    ];

    const result = cleanupPersistedSkillsState({
      customSkills,
      builtInSkills: builtIns,
      disabledIds: ['gh:snarktank/ralph/skills/ralph/SKILL.md', 'gh:snarktank/ralph/skills/ralph/SKILL.md'],
      deletedIds: ['foo', 'foo'],
    });

    expect(result.changed).toBe(true);
    expect(result.customSkills.map(s => s.id)).toEqual(['custom:edited-clean-code']);
    expect(result.disabledIds).toEqual(['dev-workflows/ralph-loop']);
    expect(result.deletedIds).toEqual(['foo']);
    expect(result.removedCount).toBe(2);
  });

  it('verifies bundled builtInSkills.json contains zero duplicate skills', () => {
    const builtIns = builtInSkillsRaw as Array<{ id: string; name: string; content: string }>;
    expect(builtIns.length).toBeGreaterThan(800);
    const { unique, removed } = dedupeSkillList(builtIns);
    expect(removed).toEqual([]);
    expect(unique).toHaveLength(builtIns.length);
  });

  it('exposes clean normalization and match helpers', () => {
    expect(normalizeSkillIdKey('skills/popular/react/SKILL.md')).toBe('popular/react');
    expect(normalizeSkillNameKey('  Get-Shit_Done (v2) ')).toBe('get shit done v2');
    expect(normalizeSkillContentKey('too short')).toBe('');

    const match = findDuplicateSkill(
      { id: 'custom:99', name: 'Ralph Loop', content: 'x' },
      [{ id: 'dev-workflows/ralph-loop', name: 'ralph-loop', content: 'y' }]
    );
    expect(match?.reason).toBe('name');
  });
});
