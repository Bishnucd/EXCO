/**
 * EXCO Autonomous Workspace Agent Runtime
 * ReAct multi-step tool execution engine with 3-tier Access Limiter
 * Tiers:
 *   - 'ask': Ask user confirmation before EVERY workspace action
 *   - 'selected-folder' (Default): Auto-run normal workspace actions, ask on major actions (shell commands, deletes, outside workspace)
 *   - 'full-access' (Turbo): Full autonomous execution without confirmation prompts
 */

import * as path from 'path';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import { spawn } from 'child_process';
import {
  getApiKeys,
  getConversation,
  createConversation,
  updateConversation,
  createMessage,
  updateMessage,
  getMessages,
} from '@main/database';
import { getApiKey as getStoredApiKey, decrypt } from '@main/services/credential-vault';
import { providerManager } from '@main/services/ai-providers';
import {
  buildUniversalSkillsPrompt,
  searchActiveSkills,
  loadActiveSkill,
} from '@main/services/skills-registry';
import {
  collectAllModelCandidates,
  getModelQualityTier,
  isAuthError,
  isQuotaOrModelUnavailableError,
  markKeyAuthFailed,
  markKeyPaidExhausted,
  markModelExhausted,
  excludeModelForSession,
  isBillingOrAccessError,
  clearModelExhaustion,
  routeTurnWithOverviewer,
  type RoutedCandidate,
} from '@main/services/model-router';
import { classifyModelCategory, inferProviderFromApiKey, resolveApiKeyProfile, isPathWithin, type ModelCategory } from '@shared/utils';
import {
  WORKSPACE_ORGANIZATION_PROMPT,
  resolveCleanWorkspaceWritePath,
  findOrganizedFallbackPath,
  formatWorkspaceFileContent,
} from '@main/services/workspace-organizer';
import type { ApiKeyEntry, PermissionLevel, ToolCall } from '@shared/types';

export type AgentToolName =
  | 'list_dir'
  | 'read_file'
  | 'search_files'
  | 'write_file'
  | 'edit_file'
  | 'delete_file'
  | 'run_command'
  | 'search_ai_skills'
  | 'load_ai_skill';

export type ApprovalDecision = 'allow-once' | 'allow-run' | 'deny';

export interface WorkspaceAgentStep {
  id: string;
  tool: AgentToolName;
  args: Record<string, any>;
  thought?: string;
  major: boolean;
  status: 'pending-approval' | 'running' | 'completed' | 'denied' | 'error';
  output?: string;
  error?: string;
}

export interface WorkspaceAgentEvent {
  runId: string;
  type: 'status' | 'step-update' | 'approval-required' | 'files-changed' | 'done' | 'error';
  message?: string;
  step?: WorkspaceAgentStep;
  finalContent?: string;
  modelId?: string;
  providerId?: string;
}

interface PendingApproval {
  resolve: (decision: ApprovalDecision) => void;
}

interface ActiveRun {
  conversationId?: string;
  aborted: boolean;
  allowAllInRun: boolean;
  abortController: AbortController;
  pendingApprovals: Map<string, PendingApproval>;
}

const activeRuns = new Map<string, ActiveRun>();

function emitAgentEvent(event: WorkspaceAgentEvent): void {
  if (global.mainWindow && !global.mainWindow.isDestroyed()) {
    global.mainWindow.webContents.send('work:agent-event', event);
  }
}

export function resolveWorkspaceApproval(runId: string, stepId: string, decision: ApprovalDecision): boolean {
  const run = activeRuns.get(runId);
  if (!run) return false;
  const pending = run.pendingApprovals.get(stepId);
  if (!pending) return false;
  if (decision === 'allow-run') {
    run.allowAllInRun = true;
  }
  run.pendingApprovals.delete(stepId);
  pending.resolve(decision);
  return true;
}

export function cancelWorkspaceAgent(runId: string): boolean {
  const run = activeRuns.get(runId);
  if (!run) return false;
  run.aborted = true;
  try {
    run.abortController.abort();
  } catch {}
  for (const [, pending] of run.pendingApprovals) {
    pending.resolve('deny');
  }
  run.pendingApprovals.clear();
  return true;
}

export function cancelWorkspaceAgentByConversation(conversationId: string): void {
  if (!conversationId) return;
  for (const [runId, run] of activeRuns.entries()) {
    if (run.conversationId === conversationId) {
      cancelWorkspaceAgent(runId);
    }
  }
}

function normalizeAllowedRoots(primaryPath: string, extraPaths?: string[]): string[] {
  const raw = [primaryPath, ...(Array.isArray(extraPaths) ? extraPaths : [])].filter(
    p => typeof p === 'string' && p.trim().length > 0
  );
  const resolved: string[] = [];
  for (const item of raw) {
    const abs = fsSync.existsSync(item) ? fsSync.realpathSync(item) : path.resolve(item);
    if (!resolved.some(existing => isPathWithin(existing, abs) && isPathWithin(abs, existing))) {
      resolved.push(abs);
    }
  }
  return resolved;
}

function isWithinAnyRoot(target: string, allowedRoots: string[]): boolean {
  return allowedRoots.some(root => isPathWithin(root, target));
}

function isMajorAction(tool: AgentToolName, args: Record<string, any>, allowedRoots: string[], primaryRoot: string): boolean {
  if (tool === 'delete_file') {
    return true;
  }
  const target = typeof args?.path === 'string' ? args.path : typeof args?.dir === 'string' ? args.dir : '';
  if (target) {
    const resolved = path.isAbsolute(target) ? path.resolve(target) : path.resolve(primaryRoot, target);
    if (!isWithinAnyRoot(resolved, allowedRoots)) {
      return true;
    }
  }
  return false;
}

function requiresApproval(
  accessLevel: PermissionLevel,
  run: ActiveRun,
  tool: AgentToolName,
  args: Record<string, any>,
  allowedRoots: string[],
  primaryRoot: string
): boolean {
  if (run.allowAllInRun) return false;
  if (accessLevel === 'full-access') return false;
  if (accessLevel === 'ask') return true;
  // Default ('selected-folder'): auto-run normal actions inside project folders, ask on major actions
  return isMajorAction(tool, args, allowedRoots, primaryRoot);
}

function resolveWorkspaceTarget(allowedRoots: string[], primaryRoot: string, inputPath: string): string {
  const cleaned = (inputPath || '.').trim();
  let resolved: string;

  if (path.isAbsolute(cleaned)) {
    resolved = path.resolve(cleaned);
  } else {
    // Allow prefixing with a synced folder's basename when multiple project folders are synced
    const normalizedRel = cleaned.replace(/\\/g, '/').replace(/^\.\//, '');
    const matchedRoot = allowedRoots.find(root => {
      const base = path.basename(root);
      return base && (normalizedRel === base || normalizedRel.startsWith(base + '/'));
    });
    if (matchedRoot && allowedRoots.length > 1) {
      const base = path.basename(matchedRoot);
      const sub = normalizedRel === base ? '.' : normalizedRel.slice(base.length + 1);
      resolved = path.resolve(matchedRoot, sub);
    } else {
      resolved = path.resolve(primaryRoot, cleaned);
    }
  }

  if (!isWithinAnyRoot(resolved, allowedRoots)) {
    throw new Error(`Access denied: "${inputPath}" is outside the active project and its synced folders. Even Turbo mode is strictly sandboxed to selected project folders.`);
  }
  if (fsSync.existsSync(resolved)) {
    const targetReal = fsSync.realpathSync(resolved);
    if (!isWithinAnyRoot(targetReal, allowedRoots)) {
      throw new Error(`Access denied: symlink target "${targetReal}" escapes the selected project folders.`);
    }
  }
  return resolved;
}

async function listDirTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const targetDir = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.path || '.'));
  const maxDepth = Math.min(3, Math.max(1, Number(args.depth) || 2));
  const lines: string[] = [];

  async function walk(dir: string, depth: number, prefix: string): Promise<void> {
    if (lines.length > 200) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const sorted = entries
      .filter(e => !['node_modules', '.git', 'dist', '.next', '.turbo'].includes(e.name))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const entry of sorted) {
      if (lines.length > 200) {
        lines.push(`${prefix}... (truncated)`);
        return;
      }
      const marker = entry.isDirectory() ? '[DIR]' : '[FILE]';
      lines.push(`${prefix}${marker} ${entry.name}`);
      if (entry.isDirectory() && depth < maxDepth) {
        await walk(path.join(dir, entry.name), depth + 1, `${prefix}  `);
      }
    }
  }

  await walk(targetDir, 1, '');
  return lines.length > 0 ? lines.join('\n') : '(empty directory)';
}

async function readFileTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const exactFile = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.path || ''));
  const targetFile = findOrganizedFallbackPath(exactFile, allowedRoots, primaryRoot);
  const raw = await fs.readFile(targetFile, 'utf8');
  const allLines = raw.split(/\r?\n/);
  const start = Math.max(1, Number(args.startLine) || 1);
  const end = Math.min(allLines.length, Number(args.endLine) || Math.min(allLines.length, start + 249));
  const slice = allLines.slice(start - 1, end).map((line, i) => `${start + i}: ${line}`);
  const header = `File: ${path.relative(primaryRoot, targetFile) || targetFile} (lines ${start}-${end} of ${allLines.length})`;
  const text = `${header}\n${slice.join('\n')}`;
  return text.length > 14000 ? `${text.slice(0, 14000)}\n... [truncated]` : text;
}

async function searchFilesTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const baseDir = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.dir || '.'));
  const query = String(args.pattern || '').trim();
  if (!query) throw new Error('pattern is required for search_files');

  let regex: RegExp;
  try {
    regex = new RegExp(query, 'i');
  } catch {
    regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }

  const hits: string[] = [];
  async function scan(dir: string): Promise<void> {
    if (hits.length >= 60) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (hits.length >= 60) return;
      if (['node_modules', '.git', 'dist', 'build', '.next'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await scan(full);
      } else {
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > 512 * 1024) continue;
        const content = await fs.readFile(full, 'utf8').catch(() => '');
        if (!content || content.includes('\u0000')) continue;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (regex.test(lines[i])) {
            const rel = path.relative(primaryRoot, full) || full;
            hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 180)}`);
            if (hits.length >= 60) return;
          }
        }
      }
    }
  }

  await scan(baseDir);
  return hits.length > 0 ? hits.join('\n') : `No matches found for "${query}"`;
}

async function writeFileTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const exactTarget = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.path || ''));
  const targetRoot = allowedRoots.find(root => isPathWithin(root, exactTarget)) || primaryRoot;
  const cleanTarget = resolveCleanWorkspaceWritePath(exactTarget, targetRoot);
  const rawContent = typeof args.content === 'string' ? args.content : '';
  const formattedContent = formatWorkspaceFileContent(cleanTarget.resolvedPath, rawContent);
  await fs.mkdir(path.dirname(cleanTarget.resolvedPath), { recursive: true });
  await fs.writeFile(cleanTarget.resolvedPath, formattedContent, 'utf8');
  const rel = path.relative(primaryRoot, cleanTarget.resolvedPath) || cleanTarget.relativeToRoot;
  return cleanTarget.redirectedFolder
    ? `Wrote ${formattedContent.length} chars to ${rel} (cleanly organized under ${cleanTarget.redirectedFolder}/ — reference "./${cleanTarget.relativeToRoot}" if needed)`
    : `Wrote ${formattedContent.length} chars to ${rel}`;
}

async function editFileTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const exactFile = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.path || ''));
  const targetFile = findOrganizedFallbackPath(exactFile, allowedRoots, primaryRoot);
  const target = String(args.target ?? '');
  const replacement = String(args.replacement ?? '');
  if (!target) throw new Error('target snippet is required for edit_file');
  const existing = await fs.readFile(targetFile, 'utf8');
  if (!existing.includes(target)) {
    throw new Error(`Target text not found in ${args.path}. Re-read lines first to match exact whitespace.`);
  }
  const updated = existing.split(target).join(replacement);
  await fs.writeFile(targetFile, updated, 'utf8');
  return `Updated ${path.relative(primaryRoot, targetFile) || targetFile}`;
}

async function deleteFileTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const exactPath = resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.path || ''));
  const targetPath = findOrganizedFallbackPath(exactPath, allowedRoots, primaryRoot);
  if (!fsSync.existsSync(targetPath)) {
    throw new Error(`File does not exist: ${args.path}`);
  }
  const rel = path.relative(primaryRoot, targetPath) || targetPath;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronMod = require('electron');
    if (typeof electronMod?.shell?.trashItem === 'function') {
      await electronMod.shell.trashItem(path.resolve(targetPath));
      return `Moved ${rel} to Recycle Bin`;
    }
  } catch {}
  const stat = await fs.stat(targetPath);
  if (stat.isDirectory()) {
    await fs.rm(targetPath, { recursive: true, force: true });
  } else {
    await fs.unlink(targetPath);
  }
  return `Deleted ${rel}`;
}

function isAllowedSystemToolPath(resolvedPath: string): boolean {
  const lower = resolvedPath.toLowerCase();
  return (
    lower.startsWith('c:\\windows\\') ||
    lower.startsWith('c:\\program files\\') ||
    lower.startsWith('c:\\program files (x86)\\')
  );
}

export function validateShellCommandWithinWorkspace(command: string, allowedRoots: string[]): void {
  // Reject any parent-directory traversal (even single ../ or ..\), explicit directory switches outside root,
  // UNC/network shares, home-dir shortcuts (~), environment variable paths, encoded PowerShell, and network exfil commands
  if (
    /(?:^|[\s"'`=,(\\/])\.\.(?:$|[\s"'`;,)\/\\])/.test(command) ||
    /(?:^|\s)(?:cd|set-location|sl|pushd)\s+(?:\.\.|[a-z]:|[\\/]|~|\$env:|%)/i.test(command)
  ) {
    throw new Error('Command blocked: directory change/traversal outside synced project folders is not allowed.');
  }
  if (/(?:^|[\s"'`=,(])(?:\\\\|\/\/)[^\s"'`]+/.test(command)) {
    throw new Error('Command blocked: UNC/network share paths are not allowed.');
  }
  if (/(?:^|[\s"'`=,(])~(?:[\\/]|$|\s)/.test(command)) {
    throw new Error('Command blocked: home-directory (~) path references are outside the project sandbox.');
  }
  if (/%[A-Za-z_][A-Za-z0-9_]*%|\$env:[A-Za-z0-9_]+/i.test(command)) {
    throw new Error('Command blocked: environment variable path expansion is not allowed inside agent commands.');
  }
  if (/(?:^|\s)-(?:e|en|enc|enco|encod|encode|encoded|encodedcommand)\b/i.test(command)) {
    throw new Error('Command blocked: encoded PowerShell payloads are not allowed.');
  }
  if (
    /(?:^|[\s;|&`])(?:curl|curl\.exe|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|certutil|bitsadmin|nc|ncat|ssh|scp|sftp)\b/i.test(command) ||
    /(?:Net\.WebClient|System\.Net\.Http\.HttpClient)\b/i.test(command)
  ) {
    throw new Error('Command blocked: outbound network transfer tools are restricted by the workspace sandbox.');
  }

  // Ignore URL schemes (http://, https://, file://, ws://) before scanning for Windows drive paths like C:\ or C:foo
  const scrubbedUrls = command.replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'`]+/g, ' ');
  const driveMatches = scrubbedUrls.match(/(?:^|[\s"'`=,(])([A-Za-z]:[^\s"'`]*)/g) || [];
  for (const rawMatch of driveMatches) {
    const abs = rawMatch.replace(/^[\s"'`=,(]+/, '');
    const clean = abs.replace(/["'`;,)]+$/, '');
    if (!/^[A-Za-z]:[\\/]/.test(clean)) {
      throw new Error(`Command blocked: drive-relative path "${clean}" is not allowed.`);
    }
    const resolved = path.resolve(clean);
    if (!isWithinAnyRoot(resolved, allowedRoots) && !isAllowedSystemToolPath(resolved)) {
      throw new Error(`Command blocked: referenced path "${clean}" is outside the active project and its synced folders.`);
    }
  }
}

function isPowerShellSyntax(command: string): boolean {
  return /\b(Get-|Set-|Select-|Test-|New-|Remove-|Copy-|Move-|Invoke-|Write-|Out-|Where-Object|ForEach-Object|Select-Object|Measure-Object|Format-|Start-Process)\b/i.test(command) ||
    /\$env:|\$\?|\bif\s*\(\s*\$\?|\|\s*Select-Object\b/i.test(command);
}

async function execSpawnedCommand(
  cmd: string,
  args: string[] | null,
  cwd: string,
  useShell: boolean
): Promise<{ code: number; stdout: string; stderr: string }> {
  const MAX_CAPTURE = 256 * 1024;
  return await new Promise((resolve, reject) => {
    const child = args
      ? spawn(cmd, args, { cwd, shell: useShell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(cmd, { cwd, shell: useShell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`Command timed out after 45000ms.\n${[stdout.trim(), stderr.trim()].filter(Boolean).join('\n').slice(0, 3500)}`));
    }, 45000);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE) {
        stdout += chunk.toString('utf8').slice(0, MAX_CAPTURE - stdout.length);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE) {
        stderr += chunk.toString('utf8').slice(0, MAX_CAPTURE - stderr.length);
      }
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(err?.message || 'Command failed'));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function runCommandTool(allowedRoots: string[], primaryRoot: string, args: Record<string, any>): Promise<string> {
  const rawCmd =
    args.command ??
    args.cmd ??
    args.commandLine ??
    args.CommandLine ??
    args.script ??
    args.shell ??
    args.input ??
    args.code ??
    '';
  const command = String(rawCmd).trim();
  if (!command) throw new Error('command is required for run_command');
  const cwd = args.cwd
    ? resolveWorkspaceTarget(allowedRoots, primaryRoot, String(args.cwd))
    : resolveWorkspaceTarget(allowedRoots, primaryRoot, '.');
  validateShellCommandWithinWorkspace(command, allowedRoots);

  const isWin = process.platform === 'win32';
  const usePs = isWin && isPowerShellSyntax(command);

  let res = usePs
    ? await execSpawnedCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], cwd, false)
    : await execSpawnedCommand(command, null, cwd, true);

  // If cmd.exe failed due to PowerShell/unrecognized syntax on Windows, retry cleanly with powershell.exe
  if (
    isWin &&
    !usePs &&
    res.code !== 0 &&
    /is not recognized as an internal or external command|the syntax of the command is incorrect/i.test(res.stderr)
  ) {
    res = await execSpawnedCommand(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      cwd,
      false
    );
  }

  const out = [res.stdout.trim(), res.stderr.trim() ? `[stderr]\n${res.stderr.trim()}` : ''].filter(Boolean).join('\n');
  if (res.code === 0) {
    const summary = out || '(command exited with code 0, no output)';
    return summary.length > 8000 ? `${summary.slice(0, 8000)}\n... [truncated]` : summary;
  }
  throw new Error((out || `Command exited with code ${res.code}`).slice(0, 4000));
}

function escapeControlCharsInJsonStrings(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function tryParseJsonLenient(candidate: string): any | null {
  try {
    return JSON.parse(candidate);
  } catch {
    try {
      return JSON.parse(escapeControlCharsInJsonStrings(candidate));
    } catch {
      return null;
    }
  }
}

function extractBalancedJsonValues(raw: string): string[] {
  const results: string[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let startIdx = -1;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{' || ch === '[') {
      if (depth === 0) startIdx = i;
      depth += 1;
    } else if (ch === '}' || ch === ']') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && startIdx >= 0) {
          results.push(raw.slice(startIdx, i + 1));
          startIdx = -1;
        }
      }
    }
  }
  return results;
}

export function parseAgentToolCalls(rawText: string): Array<{ tool: AgentToolName; args: Record<string, any>; thought?: string }> | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;

  const validTools = new Set<string>([
    'list_dir',
    'read_file',
    'search_files',
    'write_file',
    'edit_file',
    'delete_file',
    'run_command',
    'search_ai_skills',
    'load_ai_skill',
  ]);

  const toNormalized = (parsed: any): Array<{ tool: AgentToolName; args: Record<string, any>; thought?: string }> => {
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const normalized: Array<{ tool: AgentToolName; args: Record<string, any>; thought?: string }> = [];
    for (const item of list) {
      if (item && typeof item.tool === 'string' && validTools.has(item.tool)) {
        let resolvedArgs: Record<string, any> = {};
        if (item.args && typeof item.args === 'object') {
          resolvedArgs = item.args;
        } else if (item.arguments && typeof item.arguments === 'object') {
          resolvedArgs = item.arguments;
        } else if (item.input && typeof item.input === 'object') {
          resolvedArgs = item.input;
        } else {
          // Fallback: collect top-level parameter keys if the model omitted the nested "args" wrapper
          const { tool: _t, thought: _th, ...rest } = item;
          resolvedArgs = rest;
        }
        normalized.push({
          tool: item.tool as AgentToolName,
          args: resolvedArgs,
          thought: typeof item.thought === 'string' ? item.thought : undefined,
        });
      }
    }
    return normalized;
  };

  const candidates: string[] = [trimmed];
  const fencedMatches = Array.from(trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (const m of fencedMatches) {
    if (m[1]) candidates.push(m[1].trim());
  }

  for (const candidate of candidates) {
    const parsed = tryParseJsonLenient(candidate);
    if (!parsed) continue;
    const normalized = toNormalized(parsed);
    if (normalized.length > 0) return normalized;
  }

  // Fallback: extract one or more balanced JSON values (e.g. prose + JSON or concatenated {...}--{...})
  const extractedCalls: Array<{ tool: AgentToolName; args: Record<string, any>; thought?: string }> = [];
  for (const slice of extractBalancedJsonValues(trimmed)) {
    const parsed = tryParseJsonLenient(slice);
    if (!parsed) continue;
    for (const item of toNormalized(parsed)) {
      extractedCalls.push(item);
    }
  }
  if (extractedCalls.length > 0) return extractedCalls;

  // Recover completed tool objects inside a truncated JSON array "[{...}, {..."
  if (trimmed.startsWith('[')) {
    for (const slice of extractBalancedJsonValues(trimmed.slice(1))) {
      const parsed = tryParseJsonLenient(slice);
      if (!parsed) continue;
      for (const item of toNormalized(parsed)) {
        extractedCalls.push(item);
      }
    }
    if (extractedCalls.length > 0) return extractedCalls;
  }

  return null;
}

export interface RunWorkspaceAgentInput {
  runId: string;
  conversationId?: string;
  workspacePath: string;
  workspacePaths?: string[];
  prompt: string | any[];
  attachments?: any[];
  modelId?: string;
  providerId?: string;
  keyId?: string;
  preferredFailover?: boolean;
  workflowMode?: ModelCategory;
  accessLevel: PermissionLevel;
  skillContext?: string;
  skipUserMessage?: boolean;
  replaceAssistantMessageId?: string;
  isRetry?: boolean;
}

export async function runWorkspaceAgent(input: RunWorkspaceAgentInput): Promise<{
  conversationId: string;
  userMessage: any;
  assistantMessage: any;
  steps: WorkspaceAgentStep[];
  errorsFaced?: string[];
  failoverNote?: string;
}> {
  const {
    runId,
    workspacePath,
    workspacePaths,
    prompt,
    attachments,
    modelId: requestedModel,
    providerId: requestedProvider,
    keyId,
    workflowMode = 'standard',
    accessLevel,
    skillContext,
    skipUserMessage,
    replaceAssistantMessageId,
    isRetry,
  } = input;

  if (!workspacePath || !fsSync.existsSync(workspacePath)) {
    throw new Error('Please select at least one workspace folder first before running project agent tasks.');
  }
  const primaryRoot = fsSync.realpathSync(workspacePath);
  const allowedRoots = normalizeAllowedRoots(primaryRoot, workspacePaths);
  let projectInstructions = '';
  for (const instrFile of ['AGENTS.md', 'CLAUDE.md']) {
    const candidatePath = path.join(primaryRoot, instrFile);
    if (fsSync.existsSync(candidatePath)) {
      try {
        const raw = fsSync.readFileSync(candidatePath, 'utf8').trim();
        if (raw) {
          projectInstructions = `\nRepository Instructions (${instrFile}):\n${raw.slice(0, 4000)}`;
          break;
        }
      } catch {}
    }
  }

  let convId = input.conversationId;
  if (!convId || !getConversation(convId)) {
    const promptPreview = typeof prompt === 'string' ? prompt.trim().slice(0, 48) : 'Workspace Task';
    const created = createConversation({
      title: `[Work] ${promptPreview || path.basename(workspacePath)}`,
      modelId: requestedModel || 'auto',
      providerId: requestedProvider || 'default',
    });
    convId = created.id;
  }

  const normalizedContent =
    Array.isArray(attachments) && attachments.length > 0 && typeof prompt === 'string'
      ? [...(prompt.trim() ? [{ type: 'text', text: prompt }] : []), ...attachments]
      : prompt;

  const userMessage = skipUserMessage
    ? null
    : createMessage({
        conversationId: convId,
        role: 'user',
        content: normalizedContent,
        status: 'complete',
      });

  // Resolve active API keys cleanly
  const allKeys = getApiKeys();
  const resolveKeySecret = async (match: ApiKeyEntry): Promise<string | null> => {
    const k = await getStoredApiKey(match.providerId, match.keyName);
    if (k) return k;
    if (match.encryptedKey && !match.encryptedKey.startsWith('encrypted:')) {
      try {
        return await decrypt(match.encryptedKey);
      } catch {}
    }
    return null;
  };

  const runState: ActiveRun = {
    conversationId: convId,
    aborted: false,
    allowAllInRun: accessLevel === 'full-access',
    abortController: new AbortController(),
    pendingApprovals: new Map(),
  };
  activeRuns.set(runId, runState);

  if (isRetry && requestedModel && requestedModel !== 'auto' && requestedModel !== 'default') {
    clearModelExhaustion(requestedModel);
  }
  const pool = await collectAllModelCandidates(allKeys, resolveKeySecret, runState.abortController.signal);
  if (pool.length === 0) {
    activeRuns.delete(runId);
    const assistantMessage = createMessage({
      conversationId: convId,
      role: 'assistant',
      content: '⚠️ **API Key Required**: Click **API Keys** in the **Sidebar** to add your API key so the Workspace Agent can execute tasks.',
      modelId: 'No API Key',
      providerId: 'none',
      status: 'complete',
    });
    emitAgentEvent({ runId, type: 'done', finalContent: assistantMessage.content as string });
    return { conversationId: convId, userMessage, assistantMessage, steps: [] };
  }

  const promptStr = typeof prompt === 'string' ? prompt : '';
  const decision = await routeTurnWithOverviewer({
    pool,
    promptText: promptStr,
    requestedModel: requestedModel && requestedModel !== 'default' ? requestedModel : undefined,
    preferredKeyId: keyId,
    workflowMode,
    surface: 'work',
    hasHeavyAttachments: false,
    hasAnyAttachment: Array.isArray(attachments) && attachments.length > 0,
    preferredFailover: true,
    signal: runState.abortController.signal,
    onStatus: (msg) => emitAgentEvent({ runId, type: 'status', message: msg }),
  });

  // Preserve router order: best Overview-scored model in chosen category first, trying ALL API keys for the same model before moving to next-best model
  const candidates: RoutedCandidate[] = decision?.candidates || pool;

  const systemPrompt = [
    `You are EXCO Work Agent operating strictly inside the active project's folder sandbox.`,
    `Primary Workspace Folder: "${primaryRoot}".`,
    allowedRoots.length > 1
      ? `Synced Project Folders (${allowedRoots.length} accessible folders):\n${allowedRoots.map((r, i) => `  ${i + 1}. "${r}"`).join('\n')}`
      : `Selected Workspace Folder: "${primaryRoot}".`,
    `Active Access Limiter Tier: "${accessLevel}" (${accessLevel === 'ask' ? 'Ask Every Time' : accessLevel === 'full-access' ? 'Turbo Autonomous (Strict Folder Sandbox)' : 'Default — auto normal workspace ops, ask major ops'}).`,
    'CRITICAL SECURITY BOUNDARY: You are strictly forbidden from accessing, reading, writing, deleting, or running commands outside the provided workspace/synced folders.',
    allowedRoots.length > 1
      ? 'Note: Use full paths or prefix relative paths with a synced folder name (e.g. "FolderB/file.ts") when working across different synced folders.'
      : '',
    '',
    'You have real tools to inspect files, search code, write/edit/delete files, and execute shell commands.',
    'When you want to run a tool step, reply ONLY with ONE valid JSON tool object (for write_file, create ONE file per step — never batch multiple files into one huge array) and stop right after the closing brace; escape newlines in JSON strings as \\n:',
    '{"thought":"short explanation of why","tool":"read_file","args":{"path":"relative/path.ts"}}',
    'Or a JSON array of up to 3 read-only tool calls when inspecting multiple files in parallel.',
    '',
    'Available tools:',
    '- list_dir: {"path": ".", "depth": 2}',
    '- read_file: {"path": "file.ts", "startLine": 1, "endLine": 250}',
    '- search_files: {"pattern": "searchText", "dir": "."}',
    '- write_file: {"path": "file.ts", "content": "full contents"}',
    '- edit_file: {"path": "file.ts", "target": "exact existing text", "replacement": "new text"}',
    '- delete_file: {"path": "file.ts"}',
    '- run_command: {"command": "npm test", "cwd": "."}',
    '- search_ai_skills: {"query": "topic", "category": "optional-category"} — Search EXCO active SKILL.md workflows',
    '- load_ai_skill: {"id": "category/subcat/skill-name"} — Load full SKILL.md instructions for a task',
    '',
    'Rules:',
    '1. Always inspect existing files before claiming how code works or editing blindly.',
    '2. Prefer edit_file for targeted changes and verify builds/tests with run_command after code edits when appropriate.',
    '3. If a tool returns Permission denied by user, adapt and report clearly without retrying the denied call.',
    '4. When a task benefits from specialized engineering, API, security, frontend, or testing workflows, call search_ai_skills / load_ai_skill to use EXCO active AI Skills.',
    '5. When all needed actions are complete (or no workspace tools are needed), reply with a clear, concise final Markdown answer referencing exact files and observed command output.',
    '',
    WORKSPACE_ORGANIZATION_PROMPT,
    projectInstructions,
    buildUniversalSkillsPrompt(typeof prompt === 'string' ? prompt : '', skillContext) || '',
  ].filter(Boolean).join('\n');

  const scratchHistory: Array<{ role: 'user' | 'assistant'; content: any }> = getMessages(convId).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content,
  }));

  const executedSteps: WorkspaceAgentStep[] = [];
  let finalReply = '';
  let usedModel = candidates[0]?.modelId || requestedModel || 'auto';
  let usedProvider = candidates[0]?.providerId || requestedProvider || 'auto';
  let totalTokens: any = undefined;

  const failedAuthKeys = new Set<string>();
  const failoverErrors: string[] = [];
  let activeTurnNumber = 1;
  const callModelOnce = async (msgs: Array<{ role: 'user' | 'assistant'; content: any }>) => {
    let lastErr: any;
    let attemptsMade = 0;
    for (let i = 0; i < candidates.length && attemptsMade < 40; i++) {
      if (runState.aborted || runState.abortController.signal.aborted || !getConversation(convId!)) {
        throw new Error('Workspace agent run cancelled');
      }
      const cand = candidates[i];
      if (failedAuthKeys.has(cand.keyId)) continue;
      attemptsMade += 1;
      const prov = providerManager.getProviderForKeyProfile(cand.providerId, cand.keySecret, cand.keyName);
      if (!prov) continue;
      const profile = resolveApiKeyProfile(cand.keySecret, cand.providerId, cand.keyName);
      const effectiveBase = profile.baseUrl || cand.baseUrl;
      const patch: { apiKey: string; baseUrl?: string } = { apiKey: cand.keySecret || '' };
      if (effectiveBase) {
        patch.baseUrl = effectiveBase;
      }
      prov.updateConfig(patch);
      const attemptStartedAt = Date.now();
      emitAgentEvent({
        runId,
        type: 'status',
        message: attemptsMade === 1
          ? `Interfacing ${cand.providerId.toUpperCase()} (${cand.modelId}) · Step ${activeTurnNumber}...`
          : `Using ${cand.providerId.toUpperCase()} (${cand.modelId}) · Step ${activeTurnNumber}...`,
      });
      const attemptCtrl = new AbortController();
      const onParentAbort = () => attemptCtrl.abort();
      runState.abortController.signal.addEventListener('abort', onParentAbort, { once: true });
      let attemptTimedOut = false;
      const attemptTimer = setTimeout(() => {
        attemptTimedOut = true;
        attemptCtrl.abort();
      }, 28000);

      const heartbeat = setInterval(() => {
        if (runState.aborted || attemptCtrl.signal.aborted) return;
        const sec = Math.max(1, Math.round((Date.now() - attemptStartedAt) / 1000));
        emitAgentEvent({
          runId,
          type: 'status',
          message: `Waiting on ${cand.providerId.toUpperCase()} (${cand.modelId}) · Step ${activeTurnNumber} (${sec}s)...`,
        });
      }, 1000);
      try {
        const res = await prov.complete({
          model: cand.modelId,
          systemPrompt,
          maxTokens: 16384,
          messages: msgs.map((m, idx) => ({
            id: `agent-msg-${idx}`,
            conversationId: convId!,
            role: m.role,
            content: m.content,
            createdAt: Date.now(),
            status: 'complete',
          })) as any,
          signal: attemptCtrl.signal,
        });
        const rawContent = (res?.content || '').trim();
        if (!rawContent) {
          throw new Error(`Empty output from ${cand.modelId}`);
        }
        usedModel = res.model || cand.modelId;
        usedProvider = cand.providerId;
        if (res.usage) totalTokens = res.usage;
        // Move winning candidate to the front for subsequent tool-loop steps
        if (i > 0) {
          candidates.splice(i, 1);
          candidates.unshift(cand);
        }
        return rawContent;
      } catch (err: any) {
        if (runState.aborted || runState.abortController.signal.aborted) {
          throw err;
        }
        const errMsg = attemptTimedOut
          ? `${cand.modelId} timed out after 28s`
          : err instanceof Error
          ? err.message
          : String(err || 'Provider error');
        const shortErr = errMsg.replace(/\s+/g, ' ').trim().slice(0, 180);
        const errMsgL = errMsg.toLowerCase();
        const isBillingExhausted =
          errMsgL.includes('add credits') ||
          errMsgL.includes('insufficient balance') ||
          errMsgL.includes('insufficient quota') ||
          errMsgL.includes('payment required') ||
          errMsgL.includes('402');
        if (isBillingOrAccessError(err)) {
          excludeModelForSession(cand.keyId, cand.modelId);
        }
        if (isBillingExhausted) {
          markKeyPaidExhausted(cand.keySecret);
        }
        if (isAuthError(err) || isBillingExhausted) {
          failedAuthKeys.add(cand.keyId);
          markKeyAuthFailed(cand.keyId, errMsg);
        } else {
          markModelExhausted(cand.keyId, cand.modelId, errMsg);
        }
        lastErr = new Error(errMsg);
        failoverErrors.push(`${cand.modelId} (${cand.providerDisplayName || cand.providerId}): ${shortErr}`);
        const hasNext = candidates.slice(i + 1).some(c => !failedAuthKeys.has(c.keyId));
        if (hasNext) {
          emitAgentEvent({
            runId,
            type: 'status',
            message: `⚠️ ${cand.providerId.toUpperCase()} (${cand.modelId}) failed: ${shortErr} — switching to working model...`,
          });
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(attemptTimer);
        clearInterval(heartbeat);
        runState.abortController.signal.removeEventListener('abort', onParentAbort);
      }
    }
    throw lastErr || new Error('All configured AI providers failed or returned empty output');
  };

  try {
    const MAX_TURNS = 14;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      activeTurnNumber = turn + 1;
      if (runState.aborted) {
        finalReply = '⏹️ **Workspace Agent stopped by user.**';
        break;
      }

      emitAgentEvent({
        runId,
        type: 'status',
        message: turn === 0 ? 'Preparing workspace context & tools...' : `Reasoning next action (Step ${turn + 1})...`,
      });

      const modelText = await callModelOnce(scratchHistory);
      const toolCalls = parseAgentToolCalls(modelText);

      if (!toolCalls || toolCalls.length === 0) {
        const looksLikeTruncatedTool =
          (modelText.trim().startsWith('{') || modelText.trim().startsWith('[')) &&
          /"tool"\s*:/.test(modelText) &&
          turn < MAX_TURNS - 2;
        if (looksLikeTruncatedTool) {
          scratchHistory.push({
            role: 'user',
            content: 'Your previous JSON tool call was truncated before closing. Emit ONLY ONE valid smaller JSON tool call object now (create one file per step).',
          });
          continue;
        }
        finalReply = modelText.trim() || 'Completed.';
        break;
      }

      const observations: string[] = [];
      let modifiedFiles = false;

      for (const call of toolCalls) {
        if (runState.aborted) break;

        const step: WorkspaceAgentStep = {
          id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          tool: call.tool,
          args: call.args,
          thought: call.thought,
          major: isMajorAction(call.tool, call.args, allowedRoots, primaryRoot),
          status: 'running',
        };

        if (requiresApproval(accessLevel, runState, call.tool, call.args, allowedRoots, primaryRoot)) {
          step.status = 'pending-approval';
          executedSteps.push(step);
          emitAgentEvent({ runId, type: 'approval-required', step: { ...step } });

          const decision = await new Promise<ApprovalDecision>(resolve => {
            runState.pendingApprovals.set(step.id, { resolve });
          });

          if (decision === 'deny' || runState.aborted) {
            step.status = 'denied';
            step.output = 'User denied permission for this action.';
            emitAgentEvent({ runId, type: 'step-update', step: { ...step } });
            observations.push(`[Tool ${call.tool}] DENIED by user.`);
            continue;
          }
          step.status = 'running';
          emitAgentEvent({ runId, type: 'step-update', step: { ...step } });
        } else {
          executedSteps.push(step);
          emitAgentEvent({ runId, type: 'step-update', step: { ...step } });
        }

        const describeToolAction = (toolName: string, args: Record<string, any> = {}): string => {
          const targetPath = String(args.path || args.filePath || args.dir || '').trim();
          switch (toolName) {
            case 'list_dir':
              return `Scanning directory ${targetPath || '.'}`;
            case 'read_file':
              return `Reading file ${targetPath || '(target)'}`;
            case 'search_files':
              return `Searching files for "${String(args.query || args.pattern || '').slice(0, 40)}"`;
            case 'write_file':
              return `Writing file ${targetPath || '(target)'}`;
            case 'edit_file':
              return `Editing file ${targetPath || '(target)'}`;
            case 'delete_file':
              return `Deleting file ${targetPath || '(target)'}`;
            case 'run_command':
              return `Running command: ${String(args.command || '').slice(0, 48)}`;
            case 'search_ai_skills':
              return `Searching AI Skills for "${String(args.query || args.category || 'all').slice(0, 40)}"`;
            case 'load_ai_skill':
              return `Loading AI Skill "${String(args.id || args.name || '').slice(0, 40)}"`;
            default:
              return `Running tool ${toolName}`;
          }
        };

        const toolActionLabel = describeToolAction(call.tool, call.args);
        emitAgentEvent({ runId, type: 'status', message: `${toolActionLabel}...` });
        const toolStartedAt = Date.now();
        const toolTicker = setInterval(() => {
          if (runState.aborted) return;
          const secs = Math.max(1, Math.floor((Date.now() - toolStartedAt) / 1000));
          emitAgentEvent({ runId, type: 'status', message: `${toolActionLabel} · ${secs}s...` });
        }, 1000);

        try {
          let result = '';
          switch (call.tool) {
            case 'list_dir':
              result = await listDirTool(allowedRoots, primaryRoot, call.args);
              break;
            case 'read_file':
              result = await readFileTool(allowedRoots, primaryRoot, call.args);
              break;
            case 'search_files':
              result = await searchFilesTool(allowedRoots, primaryRoot, call.args);
              break;
            case 'write_file':
              result = await writeFileTool(allowedRoots, primaryRoot, call.args);
              modifiedFiles = true;
              break;
            case 'edit_file':
              result = await editFileTool(allowedRoots, primaryRoot, call.args);
              modifiedFiles = true;
              break;
            case 'delete_file':
              result = await deleteFileTool(allowedRoots, primaryRoot, call.args);
              modifiedFiles = true;
              break;
            case 'run_command':
              result = await runCommandTool(allowedRoots, primaryRoot, call.args);
              modifiedFiles = true;
              break;
            case 'search_ai_skills': {
              const hits = searchActiveSkills(String(call.args?.query || ''), call.args?.category ? String(call.args.category) : undefined, 12);
              result = hits.length > 0
                ? hits.map(h => `- ${h.id} | ${h.name} (${h.category}): ${h.description}`).join('\n')
                : 'No matching AI skills found.';
              break;
            }
            case 'load_ai_skill': {
              const skill = loadActiveSkill(String(call.args?.id || call.args?.name || ''));
              result = skill
                ? `# ${skill.name} (${skill.category})\nID: ${skill.id}\n${skill.description}\n\n${skill.content}`
                : 'Requested AI skill not found or currently disabled.';
              break;
            }
          }
          step.status = 'completed';
          step.output = result;
          emitAgentEvent({ runId, type: 'step-update', step: { ...step } });
          observations.push(`[Tool ${call.tool} RESULT]\n${result}`);
        } catch (toolErr: any) {
          step.status = 'error';
          step.error = toolErr?.message || 'Tool execution error';
          emitAgentEvent({ runId, type: 'step-update', step: { ...step } });
          observations.push(`[Tool ${call.tool} ERROR]\n${step.error}`);
        } finally {
          clearInterval(toolTicker);
        }
      }

      if (modifiedFiles) {
        emitAgentEvent({ runId, type: 'files-changed' });
      }

      scratchHistory.push({ role: 'assistant', content: modelText });
      scratchHistory.push({
        role: 'user',
        content: `Tool execution observations:\n\n${observations.join('\n\n')}\n\nContinue with the next JSON tool call if needed, or write your final answer in Markdown.`,
      });
    }

    if (runState.aborted || runState.abortController.signal.aborted || !getConversation(convId!)) {
      return {
        conversationId: convId,
        userMessage,
        assistantMessage: null as any,
        steps: executedSteps,
        aborted: true,
      } as any;
    }

    if (!finalReply) {
      finalReply = 'Reached maximum autonomous steps cleanly. Review the step logs above for details.';
    }

    const toolCallsForDb: ToolCall[] = executedSteps.map(s => ({
      id: s.id,
      name: s.tool,
      arguments: {
        ...s.args,
        __thought: s.thought,
        __major: s.major,
      },
      result: s.output,
      error: s.error,
      status: s.status === 'completed' ? 'completed' : s.status === 'denied' || s.status === 'error' ? 'error' : 'pending',
    }));

    const assistantMessage = replaceAssistantMessageId
      ? (updateMessage(replaceAssistantMessageId, {
          content: finalReply,
          modelId: usedModel,
          providerId: usedProvider,
          toolCalls: toolCallsForDb.length > 0 ? toolCallsForDb : undefined,
          tokens: totalTokens,
          status: 'complete',
        }) ||
        createMessage({
          conversationId: convId,
          role: 'assistant',
          content: finalReply,
          modelId: usedModel,
          providerId: usedProvider,
          toolCalls: toolCallsForDb.length > 0 ? toolCallsForDb : undefined,
          tokens: totalTokens,
          status: 'complete',
        }))
      : createMessage({
          conversationId: convId,
          role: 'assistant',
          content: finalReply,
          modelId: usedModel,
          providerId: usedProvider,
          toolCalls: toolCallsForDb.length > 0 ? toolCallsForDb : undefined,
          tokens: totalTokens,
          status: 'complete',
        });

    const failoverNote =
      failoverErrors.length > 0
        ? `${failoverErrors.join('; ')}. Switched cleanly to ${usedModel}.`
        : undefined;

    updateConversation(convId, { modelId: usedModel, providerId: usedProvider });
    emitAgentEvent({
      runId,
      type: 'done',
      finalContent: finalReply,
      modelId: usedModel,
      providerId: usedProvider,
    });

    return {
      conversationId: convId,
      userMessage,
      assistantMessage,
      steps: executedSteps,
      errorsFaced: failoverErrors.length > 0 ? failoverErrors : undefined,
      failoverNote,
    };
  } catch (err: any) {
    if (runState.aborted || runState.abortController.signal.aborted || !getConversation(convId!)) {
      return {
        conversationId: convId,
        userMessage,
        assistantMessage: null as any,
        steps: executedSteps,
        aborted: true,
      } as any;
    }
    const errText = `❌ **Workspace Agent Error**: ${err?.message || 'Execution failed'}`;
    const assistantMessage = replaceAssistantMessageId
      ? (updateMessage(replaceAssistantMessageId, {
          content: errText,
          modelId: usedModel,
          providerId: usedProvider,
          status: 'error',
        }) ||
        createMessage({
          conversationId: convId,
          role: 'assistant',
          content: errText,
          modelId: usedModel,
          providerId: usedProvider,
          status: 'error',
        }))
      : createMessage({
          conversationId: convId,
          role: 'assistant',
          content: errText,
          modelId: usedModel,
          providerId: usedProvider,
          status: 'error',
        });
    emitAgentEvent({ runId, type: 'error', message: errText });
    return {
      conversationId: convId,
      userMessage,
      assistantMessage,
      steps: executedSteps,
      errorsFaced: failoverErrors.length > 0 ? failoverErrors : [err?.message || 'Execution failed'],
    };
  } finally {
    activeRuns.delete(runId);
  }
}
