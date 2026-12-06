/**
 * EXCO Hybrid Video Studio Engine (OpenHiggsfield Architecture)
 * Orchestrates AI Video Director planning (bible + timed shot list),
 * hybrid Cloud BYOK (Higgsfield / fal.ai / Replicate / Gemini / OpenAI / HF),
 * Local GPU ComfyUI, Kokoro-82M Voiceover narration, and FFmpeg / Canvas Cinema assembly.
 */

import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { app, shell } from 'electron';
import { getApiKeys } from '@main/database';
import { getApiKey as getStoredApiKey, decrypt } from '@main/services/credential-vault';
import { providerManager } from '@main/services/ai-providers';
import {
  collectAllModelCandidates,
  routeTurnWithOverviewer,
} from '@main/services/model-router';
import { synthesizeWithVoiceStudio } from '@main/services/voice-studio';
import { loadActiveSkill } from '@main/services/skills-registry';
import { resolveApiKeyProfile } from '@shared/utils';

const execFileAsync = promisify(execFile);

export type VideoAspectRatio = '16:9' | '9:16' | '1:1';
export type VideoTier = 'draft' | 'standard' | 'max';
export type VideoBackendId =
  | 'auto'
  | 'comfyui'
  | 'fal'
  | 'higgsfield'
  | 'replicate'
  | 'google'
  | 'openai'
  | 'huggingface'
  | 'builtin-cinema';
export type VideoCameraMotion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'tilt-up' | 'static';

export interface VideoShotSpec {
  id: string;
  index: number;
  title: string;
  visualPrompt: string;
  cameraMotion: VideoCameraMotion;
  mood: string;
  narration: string;
  caption: string;
  durationSec: number;
  accentColor: string;
  stillStatus: 'pending' | 'rendering' | 'ready' | 'failed';
  videoStatus: 'pending' | 'rendering' | 'ready' | 'failed';
  stillDataUrl?: string;
  videoDataUrl?: string;
  audioBase64?: string;
  audioMime?: string;
  backendUsed?: string;
  error?: string;
}

export interface VideoBible {
  visualTheme: string;
  colorPalette: string[];
  cameraLanguage: string;
  characters: string;
}

export interface VideoProjectManifest {
  id: string;
  title: string;
  prompt: string;
  style: string;
  aspectRatio: VideoAspectRatio;
  tier: VideoTier;
  backend: VideoBackendId;
  comfyUrl: string;
  voiceId: string;
  includeVoiceover: boolean;
  includeCaptions: boolean;
  llmModelUsed?: string;
  bible: VideoBible;
  shots: VideoShotSpec[];
  exportedVideoPath?: string;
  exportedVideoUrl?: string;
  exportedMime?: string;
  createdAt: number;
  updatedAt: number;
  status: 'planned' | 'rendering' | 'ready' | 'exported' | 'error';
}

export interface VideoBackendDescriptor {
  id: Exclude<VideoBackendId, 'auto'>;
  name: string;
  kind: 'local-gpu' | 'cloud-byok' | 'builtin';
  available: boolean;
  supportsImage: boolean;
  supportsVideo: boolean;
  detail: string;
  models: string[];
}

export interface VideoBackendsDetectionResult {
  comfyUrl: string;
  ffmpegAvailable: boolean;
  recommendedBackend: Exclude<VideoBackendId, 'auto'>;
  backends: VideoBackendDescriptor[];
}

const DEFAULT_COMFY_URL = 'http://127.0.0.1:8188';

export function assertSafeVideoProjectId(rawId: string): string {
  const clean = String(rawId || '').trim();
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(clean)) {
    throw new Error(`Invalid video project ID: "${clean}"`);
  }
  return clean;
}

export function validateComfyBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl || DEFAULT_COMFY_URL).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid ComfyUI URL: "${candidate}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported ComfyUI URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('ComfyUI URL must not include embedded credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === '100.100.100.200' ||
    host === '0.0.0.0' ||
    host.startsWith('169.254.')
  ) {
    throw new Error(`Blocked unsafe ComfyUI host: ${host}`);
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function getProjectsDir(): string {
  let base: string;
  try {
    base = app.getPath('userData');
  } catch {
    base = process.cwd();
  }
  const dir = path.join(base, 'exco-video-projects');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getExportsDir(): string {
  let base: string;
  try {
    base = app.getPath('userData');
  } catch {
    base = process.cwd();
  }
  const dir = path.join(base, 'exco-video-exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getProjectFilePath(projectId: string): string {
  const safeId = assertSafeVideoProjectId(projectId);
  return path.join(getProjectsDir(), `${safeId}.json`);
}

function writeManifestAtomic(manifest: VideoProjectManifest): void {
  const target = getProjectFilePath(manifest.id);
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

async function resolveKeySecret(match: any): Promise<string | null> {
  try {
    const k = await getStoredApiKey(match.providerId, match.keyName);
    if (k) return k;
  } catch {}
  if (match?.encryptedKey && !String(match.encryptedKey).startsWith('encrypted:')) {
    try {
      return await decrypt(match.encryptedKey);
    } catch {}
  }
  return null;
}

async function collectMediaCredentials(): Promise<Record<string, string>> {
  const creds: Record<string, string> = {};
  const entries = getApiKeys();
  for (const entry of entries) {
    const secret = await resolveKeySecret(entry);
    if (!secret) continue;
    const hint = `${entry.providerId || ''} ${entry.keyName || ''}`.toLowerCase();
    const sTrim = secret.trim();
    if (hint.includes('higgsfield') && !creds.higgsfield) creds.higgsfield = sTrim;
    if ((hint.includes('fal') || sTrim.startsWith('fal-')) && !creds.fal) creds.fal = sTrim;
    if ((hint.includes('replicate') || sTrim.startsWith('r8_')) && !creds.replicate) creds.replicate = sTrim;
    if ((hint.includes('huggingface') || sTrim.startsWith('hf_')) && !creds.huggingface) creds.huggingface = sTrim;
    if ((entry.providerId === 'google' || sTrim.startsWith('AIza')) && !creds.google) creds.google = sTrim;
    if (entry.providerId === 'openai' && !creds.openai) creds.openai = sTrim;
  }
  return creds;
}

async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { shell: false, timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function probeComfyUI(baseUrl: string): Promise<{ online: boolean; models: string[]; detail: string }> {
  try {
    const resp = await fetch(`${baseUrl}/system_stats`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (!resp.ok) {
      return { online: false, models: [], detail: `ComfyUI returned HTTP ${resp.status}` };
    }
    let models: string[] = [];
    try {
      const objResp = await fetch(`${baseUrl}/object_info/CheckpointLoaderSimple`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      });
      if (objResp.ok) {
        const objData: any = await objResp.json().catch(() => null);
        const list = objData?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
        if (Array.isArray(list)) models = list.slice(0, 12).map(String);
      }
    } catch {}
    return {
      online: true,
      models,
      detail: models.length > 0 ? `Connected (${models.length} local checkpoints detected)` : 'Connected on local GPU',
    };
  } catch {
    return { online: false, models: [], detail: `Not detected at ${baseUrl}` };
  }
}

export async function detectVideoBackends(comfyUrl?: string): Promise<VideoBackendsDetectionResult> {
  const safeComfy = validateComfyBaseUrl(comfyUrl);
  const [creds, comfy, ffmpegAvailable] = await Promise.all([
    collectMediaCredentials(),
    probeComfyUI(safeComfy),
    isFfmpegAvailable(),
  ]);

  const backends: VideoBackendDescriptor[] = [
    {
      id: 'comfyui',
      name: 'Local ComfyUI (Open-Weights GPU)',
      kind: 'local-gpu',
      available: comfy.online,
      supportsImage: true,
      supportsVideo: true,
      detail: comfy.detail,
      models: comfy.models.length > 0 ? comfy.models : ['LTX-2.5', 'FLUX Klein', 'Wan 2.2'],
    },
    {
      id: 'higgsfield',
      name: 'Higgsfield Platform API',
      kind: 'cloud-byok',
      available: Boolean(creds.higgsfield),
      supportsImage: true,
      supportsVideo: true,
      detail: creds.higgsfield ? 'API key configured in EXCO Vault' : 'Add a key named "higgsfield" in API Keys',
      models: ['higgsfield-soul', 'kling-video', 'seedance', 'wan-2.5'],
    },
    {
      id: 'fal',
      name: 'fal.ai Queue API',
      kind: 'cloud-byok',
      available: Boolean(creds.fal),
      supportsImage: true,
      supportsVideo: true,
      detail: creds.fal ? 'API key configured in EXCO Vault' : 'Add a key named "fal" in API Keys',
      models: ['fal-ai/ltx-video', 'fal-ai/wan-t2v', 'fal-ai/flux/schnell'],
    },
    {
      id: 'replicate',
      name: 'Replicate Video & Image API',
      kind: 'cloud-byok',
      available: Boolean(creds.replicate),
      supportsImage: true,
      supportsVideo: true,
      detail: creds.replicate ? 'API key configured in EXCO Vault' : 'Add an r8_... key in API Keys',
      models: ['lightricks/ltx-video', 'black-forest-labs/flux-schnell'],
    },
    {
      id: 'google',
      name: 'Google Gemini Imagen / Veo',
      kind: 'cloud-byok',
      available: Boolean(creds.google),
      supportsImage: true,
      supportsVideo: false,
      detail: creds.google ? 'Google AIza key ready for still keyframes' : 'Add a Gemini AIza key in API Keys',
      models: ['imagen-3.0-generate-002'],
    },
    {
      id: 'openai',
      name: 'OpenAI Image Generator',
      kind: 'cloud-byok',
      available: Boolean(creds.openai),
      supportsImage: true,
      supportsVideo: false,
      detail: creds.openai ? 'OpenAI key ready for still keyframes' : 'Add an OpenAI key in API Keys',
      models: ['gpt-image-1', 'dall-e-3'],
    },
    {
      id: 'huggingface',
      name: 'Hugging Face FLUX Inference',
      kind: 'cloud-byok',
      available: Boolean(creds.huggingface),
      supportsImage: true,
      supportsVideo: false,
      detail: creds.huggingface ? 'HF token ready for FLUX keyframes' : 'Add an hf_... token in API Keys',
      models: ['black-forest-labs/FLUX.1-schnell'],
    },
    {
      id: 'builtin-cinema',
      name: 'EXCO Built-In Motion Cinema & Kokoro VO',
      kind: 'builtin',
      available: true,
      supportsImage: true,
      supportsVideo: true,
      detail: ffmpegAvailable
        ? 'Offline AI storyboard + Ken Burns motion + Kokoro TTS + FFmpeg MP4/WebM'
        : 'Offline AI storyboard + Ken Burns motion + Kokoro TTS + Canvas WebM',
      models: ['exco-cinema-director-v1', 'kokoro-82m-tts'],
    },
  ];

  const priorityOrder: Array<Exclude<VideoBackendId, 'auto'>> = [
    'comfyui',
    'higgsfield',
    'fal',
    'replicate',
    'google',
    'openai',
    'huggingface',
    'builtin-cinema',
  ];
  const recommendedBackend =
    priorityOrder.find(id => backends.find(b => b.id === id)?.available) || 'builtin-cinema';

  return {
    comfyUrl: safeComfy,
    ffmpegAvailable,
    recommendedBackend,
    backends,
  };
}

function getShotCountForTier(tier: VideoTier): number {
  if (tier === 'draft') return 3;
  if (tier === 'max') return 7;
  return 5;
}

function buildDeterministicVideoPlan(input: {
  prompt: string;
  style: string;
  tier: VideoTier;
}): { title: string; bible: VideoBible; shots: Array<Omit<VideoShotSpec, 'stillStatus' | 'videoStatus'>> } {
  const count = getShotCountForTier(input.tier);
  const cleanPrompt = input.prompt.trim().replace(/\s+/g, ' ');
  const shortTitle = cleanPrompt.split(/\s+/).slice(0, 6).join(' ');
  const palettes: Record<string, string[]> = {
    cyberpunk: ['#090d1f', '#00f0ff', '#ff2e97', '#f59e0b'],
    anime: ['#18122b', '#ff6b9d', '#7c3aed', '#fde047'],
    'product-ad': ['#0f172a', '#38bdf8', '#e2e8f0', '#6366f1'],
    documentary: ['#1c1917', '#d97706', '#a8a29e', '#fafaf9'],
    minimal: ['#111827', '#f3f4f6', '#10b981', '#6b7280'],
    cinematic: ['#0b1020', '#f97316', '#38bdf8', '#f8fafc'],
  };
  const palette = palettes[input.style] || palettes.cinematic;
  const beats = [
    { role: 'Establishing Wide', motion: 'zoom-in' as const, mood: 'atmospheric' },
    { role: 'Subject Reveal', motion: 'pan-right' as const, mood: 'intimate' },
    { role: 'Rising Action', motion: 'tilt-up' as const, mood: 'kinetic' },
    { role: 'Core Detail', motion: 'zoom-in' as const, mood: 'dramatic' },
    { role: 'Turning Point', motion: 'pan-left' as const, mood: 'intense' },
    { role: 'Hero Climax', motion: 'zoom-out' as const, mood: 'epic' },
    { role: 'Final Horizon', motion: 'zoom-out' as const, mood: 'resonant' },
  ];

  const shots = Array.from({ length: count }, (_, idx) => {
    const beat = beats[idx % beats.length];
    return {
      id: `shot-${idx + 1}`,
      index: idx + 1,
      title: `${beat.role}`,
      visualPrompt: `${input.style} film still (${beat.role}): ${cleanPrompt}, ${beat.mood} lighting, rich composition, sharp focal subject`,
      cameraMotion: beat.motion,
      mood: beat.mood,
      narration:
        idx === 0
          ? `${shortTitle}. Notice the world coming into focus.`
          : idx === count - 1
            ? `Every frame converges into the final moment.`
            : `Scene ${idx + 1}: ${beat.role.toLowerCase()} brings new momentum to the story.`,
      caption: idx === 0 ? shortTitle : `${beat.role} · Scene ${idx + 1}`,
      durationSec: input.tier === 'draft' ? 4 : 5,
      accentColor: palette[(idx + 1) % palette.length],
    };
  });

  return {
    title: shortTitle || 'Untitled EXCO Film',
    bible: {
      visualTheme: `${input.style} aesthetic driven by "${cleanPrompt.slice(0, 120)}"`,
      colorPalette: palette,
      cameraLanguage: 'Anamorphic framing, deliberate camera motion, smooth crossfade transitions',
      characters: 'Primary subject anchored visually across every shot',
    },
    shots,
  };
}

function tryExtractJsonObject(raw: string): any | null {
  const cleaned = (raw || '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

export async function createVideoPlan(input: {
  prompt: string;
  style?: string;
  aspectRatio?: VideoAspectRatio;
  tier?: VideoTier;
  backend?: VideoBackendId;
  comfyUrl?: string;
  voiceId?: string;
  includeVoiceover?: boolean;
  includeCaptions?: boolean;
}): Promise<VideoProjectManifest> {
  const prompt = String(input?.prompt || '').trim();
  if (!prompt) throw new Error('A video prompt or concept is required.');

  const style = (input.style || 'cinematic').trim();
  const aspectRatio: VideoAspectRatio =
    input.aspectRatio === '9:16' || input.aspectRatio === '1:1' ? input.aspectRatio : '16:9';
  const tier: VideoTier = input.tier === 'draft' || input.tier === 'max' ? input.tier : 'standard';
  const backend: VideoBackendId = input.backend || 'auto';
  const comfyUrl = validateComfyBaseUrl(input.comfyUrl);
  const voiceId = (input.voiceId || 'af_heart').trim();
  const includeVoiceover = input.includeVoiceover !== false;
  const includeCaptions = input.includeCaptions !== false;
  const shotTargetCount = getShotCountForTier(tier);

  let plan = buildDeterministicVideoPlan({ prompt, style, tier });
  let llmModelUsed: string | undefined;

  try {
    const allKeys = getApiKeys();
    const pool = await collectAllModelCandidates(allKeys, resolveKeySecret);
    if (pool.length > 0) {
      const directorSkill = loadActiveSkill('video-director');
      const directorRules = directorSkill
        ? `\nFollow OpenHiggsfield video-director discipline:\n${directorSkill.content.slice(0, 1200)}`
        : '';

      const decision = await routeTurnWithOverviewer({
        pool,
        promptText: prompt,
        requestedModel: 'auto',
        workflowMode: 'standard',
        preferredFailover: true,
      });
      const candidate = decision?.candidates?.[0] || pool[0];
      if (candidate) {
        const profile = resolveApiKeyProfile(candidate.keySecret, candidate.providerId, candidate.keyName);
        const prov = providerManager.getProviderForKeyProfile(candidate.providerId, candidate.keySecret, candidate.keyName);
        if (prov) {
          prov.updateConfig({
            apiKey: candidate.keySecret,
            ...(profile.baseUrl || candidate.baseUrl ? { baseUrl: profile.baseUrl || candidate.baseUrl } : {}),
          });
          const sys = [
            'You are OpenHiggsfield Video Director inside EXCO. Convert the user prompt into a concise production manifest JSON.',
            'Return STRICT JSON ONLY matching this shape:',
            '{"title":"...", "bible":{"visualTheme":"...","colorPalette":["#hex1","#hex2","#hex3"],"cameraLanguage":"...","characters":"..."}, "shots":[{"title":"...","visualPrompt":"...","cameraMotion":"zoom-in|zoom-out|pan-left|pan-right|tilt-up|static","mood":"...","narration":"short spoken line <= 18 words","caption":"short subtitle <= 10 words","durationSec":4,"accentColor":"#hex"}]}',
            `Create exactly ${shotTargetCount} shots in "${style}" style for ${aspectRatio} aspect ratio.${directorRules}`,
          ].join('\n');

          const response = await providerManager.complete(prov.getId(), {
            model: candidate.modelId,
            systemPrompt: sys,
            messages: [
              {
                id: `dir-${Date.now()}`,
                conversationId: 'video-director',
                role: 'user',
                content: prompt,
                createdAt: Date.now(),
                status: 'complete',
              },
            ],
            temperature: 0.6,
            maxTokens: 1600,
          });
          const parsed = tryExtractJsonObject(response?.content || '');
          if (parsed && Array.isArray(parsed.shots) && parsed.shots.length > 0) {
            const validMotions = new Set<VideoCameraMotion>([
              'zoom-in',
              'zoom-out',
              'pan-left',
              'pan-right',
              'tilt-up',
              'static',
            ]);
            const palette: string[] = Array.isArray(parsed.bible?.colorPalette) && parsed.bible.colorPalette.length >= 2
              ? parsed.bible.colorPalette.map(String).slice(0, 5)
              : plan.bible.colorPalette;
            plan = {
              title: String(parsed.title || plan.title).slice(0, 100),
              bible: {
                visualTheme: String(parsed.bible?.visualTheme || plan.bible.visualTheme),
                colorPalette: palette,
                cameraLanguage: String(parsed.bible?.cameraLanguage || plan.bible.cameraLanguage),
                characters: String(parsed.bible?.characters || plan.bible.characters),
              },
              shots: parsed.shots.slice(0, 10).map((s: any, idx: number) => ({
                id: `shot-${idx + 1}`,
                index: idx + 1,
                title: String(s?.title || `Shot ${idx + 1}`).slice(0, 60),
                visualPrompt: String(s?.visualPrompt || prompt).slice(0, 600),
                cameraMotion: validMotions.has(s?.cameraMotion) ? s.cameraMotion : 'zoom-in',
                mood: String(s?.mood || 'cinematic').slice(0, 32),
                narration: String(s?.narration || '').slice(0, 260),
                caption: String(s?.caption || s?.title || '').slice(0, 120),
                durationSec: Math.min(10, Math.max(2, Number(s?.durationSec) || 4)),
                accentColor: /^#[0-9A-Fa-f]{6}$/.test(String(s?.accentColor || ''))
                  ? String(s.accentColor)
                  : palette[idx % palette.length],
              })),
            };
            llmModelUsed = candidate.modelId;
          }
        }
      }
    }
  } catch {
    // Clean deterministic plan already constructed above
  }

  const nowTs = Date.now();
  const id = `vid_${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
  const manifest: VideoProjectManifest = {
    id,
    title: plan.title,
    prompt,
    style,
    aspectRatio,
    tier,
    backend,
    comfyUrl,
    voiceId,
    includeVoiceover,
    includeCaptions,
    ...(llmModelUsed ? { llmModelUsed } : {}),
    bible: plan.bible,
    shots: plan.shots.map(s => ({
      ...s,
      stillStatus: 'pending',
      videoStatus: 'pending',
    })),
    createdAt: nowTs,
    updatedAt: nowTs,
    status: 'planned',
  };

  writeManifestAtomic(manifest);
  return manifest;
}

export function listVideoProjects(): VideoProjectManifest[] {
  const dir = getProjectsDir();
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  const projects: VideoProjectManifest[] = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (parsed && parsed.id && Array.isArray(parsed.shots)) {
        projects.push(parsed as VideoProjectManifest);
      }
    } catch {}
  }
  return projects.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function getVideoProject(projectId: string): VideoProjectManifest | null {
  const file = getProjectFilePath(projectId);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as VideoProjectManifest;
  } catch {
    return null;
  }
}

export function deleteVideoProject(projectId: string): boolean {
  const file = getProjectFilePath(projectId);
  if (!fs.existsSync(file)) return false;
  try {
    fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getDimensionsForAspect(ratio: VideoAspectRatio): { width: number; height: number } {
  if (ratio === '9:16') return { width: 720, height: 1280 };
  if (ratio === '1:1') return { width: 1024, height: 1024 };
  return { width: 1280, height: 720 };
}

export function generateProceduralStoryboardSvg(
  manifest: VideoProjectManifest,
  shot: VideoShotSpec
): string {
  const { width, height } = getDimensionsForAspect(manifest.aspectRatio);
  const bg = manifest.bible.colorPalette[0] || '#0b1020';
  const accent = shot.accentColor || manifest.bible.colorPalette[1] || '#38bdf8';
  const secondary = manifest.bible.colorPalette[2] || '#a855f7';
  const seed = (shot.index * 73 + manifest.title.length * 19) % 360;
  const orbX = Math.round(width * (0.28 + ((shot.index * 0.21) % 0.48)));
  const orbY = Math.round(height * (0.34 + ((shot.index * 0.13) % 0.25)));
  const horizonY = Math.round(height * 0.66);
  const titleSafe = escapeXml(shot.title);
  const moodSafe = escapeXml(`${manifest.style.toUpperCase()} · ${shot.mood.toUpperCase()} · ${shot.cameraMotion.toUpperCase()}`);
  const promptSnippet = escapeXml(shot.visualPrompt.slice(0, 88) + (shot.visualPrompt.length > 88 ? '...' : ''));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escapeXml(bg)}"/>
      <stop offset="55%" stop-color="#131c36"/>
      <stop offset="100%" stop-color="${escapeXml(secondary)}" stop-opacity="0.45"/>
    </linearGradient>
    <radialGradient id="sun" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${escapeXml(accent)}" stop-opacity="0.92"/>
      <stop offset="45%" stop-color="${escapeXml(secondary)}" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="${escapeXml(bg)}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(accent)}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#050814" stop-opacity="0.96"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sky)"/>
  <circle cx="${orbX}" cy="${orbY}" r="${Math.round(Math.min(width, height) * 0.34)}" fill="url(#sun)"/>
  <g opacity="0.24" stroke="${escapeXml(accent)}" stroke-width="1.5" fill="none">
    <circle cx="${orbX}" cy="${orbY}" r="${Math.round(Math.min(width, height) * 0.22)}" transform="rotate(${seed} ${orbX} ${orbY})"/>
    <line x1="0" y1="${horizonY}" x2="${width}" y2="${horizonY}"/>
  </g>
  <path d="M0 ${horizonY} Q ${Math.round(width * 0.25)} ${horizonY - 58} ${Math.round(width * 0.5)} ${horizonY - 14} T ${width} ${horizonY - 26} L ${width} ${height} L 0 ${height} Z" fill="url(#floor)"/>
  <g opacity="0.2" stroke="#ffffff" stroke-width="1">
    <line x1="${Math.round(width / 3)}" y1="0" x2="${Math.round(width / 3)}" y2="${height}"/>
    <line x1="${Math.round((width * 2) / 3)}" y1="0" x2="${Math.round((width * 2) / 3)}" y2="${height}"/>
  </g>
  <rect x="36" y="34" width="240" height="32" rx="16" fill="#000000" fill-opacity="0.48" stroke="${escapeXml(accent)}" stroke-opacity="0.5"/>
  <text x="52" y="55" fill="#ffffff" font-family="system-ui,Segoe UI,sans-serif" font-size="13" font-weight="600">${moodSafe}</text>
  <text x="40" y="${height - 86}" fill="#ffffff" font-family="system-ui,Segoe UI,sans-serif" font-size="${Math.round(width * 0.032)}" font-weight="700">${titleSafe}</text>
  <text x="40" y="${height - 54}" fill="#cbd5e1" font-family="system-ui,Segoe UI,sans-serif" font-size="${Math.round(width * 0.017)}">${promptSnippet}</text>
</svg>`;

  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

async function renderStillViaCloudOrComfy(
  backend: Exclude<VideoBackendId, 'auto' | 'builtin-cinema'>,
  manifest: VideoProjectManifest,
  shot: VideoShotSpec,
  creds: Record<string, string>
): Promise<{ stillDataUrl: string; videoDataUrl?: string } | null> {
  const { width, height } = getDimensionsForAspect(manifest.aspectRatio);

  if (backend === 'fal' && creds.fal) {
    const resp = await fetch('https://fal.run/fal-ai/flux/schnell', {
      method: 'POST',
      headers: {
        Authorization: `Key ${creds.fal}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: shot.visualPrompt,
        image_size: manifest.aspectRatio === '9:16' ? 'portrait_16_9' : manifest.aspectRatio === '1:1' ? 'square_hd' : 'landscape_16_9',
        num_images: 1,
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (resp.ok) {
      const json: any = await resp.json().catch(() => null);
      const url = json?.images?.[0]?.url;
      if (typeof url === 'string' && /^https:\/\//i.test(url)) {
        const imgResp = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (imgResp.ok) {
          const mime = imgResp.headers.get('content-type') || 'image/jpeg';
          const b64 = Buffer.from(await imgResp.arrayBuffer()).toString('base64');
          return { stillDataUrl: `data:${mime};base64,${b64}` };
        }
      }
    }
  }

  if (backend === 'huggingface' && creds.huggingface) {
    const resp = await fetch('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.huggingface}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ inputs: shot.visualPrompt }),
      signal: AbortSignal.timeout(45000),
    });
    if (resp.ok) {
      const mime = resp.headers.get('content-type') || 'image/png';
      if (mime.startsWith('image/')) {
        const b64 = Buffer.from(await resp.arrayBuffer()).toString('base64');
        return { stillDataUrl: `data:${mime};base64,${b64}` };
      }
    }
  }

  if (backend === 'google' && creds.google) {
    const resp = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict',
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': creds.google,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          instances: [{ prompt: shot.visualPrompt }],
          parameters: { sampleCount: 1, aspectRatio: manifest.aspectRatio },
        }),
        signal: AbortSignal.timeout(45000),
      }
    );
    if (resp.ok) {
      const json: any = await resp.json().catch(() => null);
      const b64 = json?.predictions?.[0]?.bytesBase64Encoded;
      if (typeof b64 === 'string' && b64.length > 0) {
        return { stillDataUrl: `data:image/png;base64,${b64}` };
      }
    }
  }

  if (backend === 'openai' && creds.openai) {
    const resp = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.openai}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-image-1',
        prompt: shot.visualPrompt,
        size: manifest.aspectRatio === '9:16' ? '1024x1536' : manifest.aspectRatio === '1:1' ? '1024x1024' : '1536x1024',
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (resp.ok) {
      const json: any = await resp.json().catch(() => null);
      const b64 = json?.data?.[0]?.b64_json;
      if (typeof b64 === 'string' && b64.length > 0) {
        return { stillDataUrl: `data:image/png;base64,${b64}` };
      }
    }
  }

  if (backend === 'replicate' && creds.replicate) {
    const resp = await fetch('https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.replicate}`,
        Prefer: 'wait=30',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: { prompt: shot.visualPrompt, aspect_ratio: manifest.aspectRatio },
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (resp.ok) {
      const json: any = await resp.json().catch(() => null);
      const outUrl = Array.isArray(json?.output) ? json.output[0] : json?.output;
      if (typeof outUrl === 'string' && /^https:\/\//i.test(outUrl)) {
        const imgResp = await fetch(outUrl, { signal: AbortSignal.timeout(20000) });
        if (imgResp.ok) {
          const mime = imgResp.headers.get('content-type') || 'image/webp';
          const b64 = Buffer.from(await imgResp.arrayBuffer()).toString('base64');
          return { stillDataUrl: `data:${mime};base64,${b64}` };
        }
      }
    }
  }

  if (backend === 'higgsfield' && creds.higgsfield) {
    const parts = creds.higgsfield.split(':');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (parts.length === 2) {
      headers['hf-api-key'] = parts[0];
      headers['hf-secret'] = parts[1];
    } else {
      headers.Authorization = `Bearer ${creds.higgsfield}`;
    }
    const resp = await fetch('https://platform.higgsfield.ai/v1/text2image/soul', {
      method: 'POST',
      headers,
      body: JSON.stringify({ params: { prompt: shot.visualPrompt, width_and_height: `${width}x${height}` } }),
      signal: AbortSignal.timeout(30000),
    });
    if (resp.ok) {
      const json: any = await resp.json().catch(() => null);
      const statusUrl = json?.status_url;
      if (typeof statusUrl === 'string' && /^https:\/\/platform\.higgsfield\.ai\//i.test(statusUrl)) {
        for (let poll = 0; poll < 15; poll++) {
          await new Promise(r => setTimeout(r, 2000));
          const st = await fetch(statusUrl, { headers, signal: AbortSignal.timeout(10000) });
          if (!st.ok) break;
          const stJson: any = await st.json().catch(() => null);
          const imgUrl = stJson?.results?.raw?.url || stJson?.results?.min?.url || stJson?.images?.[0]?.url;
          if (typeof imgUrl === 'string' && /^https:\/\//i.test(imgUrl)) {
            const imgResp = await fetch(imgUrl, { signal: AbortSignal.timeout(20000) });
            if (imgResp.ok) {
              const mime = imgResp.headers.get('content-type') || 'image/jpeg';
              const b64 = Buffer.from(await imgResp.arrayBuffer()).toString('base64');
              return { stillDataUrl: `data:${mime};base64,${b64}` };
            }
            break;
          }
          if (stJson?.status === 'failed' || stJson?.status === 'nsfw') break;
        }
      }
    }
  }

  if (backend === 'comfyui') {
    const comfy = await probeComfyUI(manifest.comfyUrl);
    if (comfy.online && comfy.models.length > 0) {
      const ckpt = comfy.models[0];
      const graph = {
        prompt: {
          '3': { class_type: 'KSampler', inputs: { seed: Date.now() % 2147483647, steps: 16, cfg: 6.5, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
          '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
          '5': { class_type: 'EmptyLatentImage', inputs: { width: Math.min(1024, width), height: Math.min(1024, height), batch_size: 1 } },
          '6': { class_type: 'CLIPTextEncode', inputs: { text: shot.visualPrompt, clip: ['4', 1] } },
          '7': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, watermark, lowres, distorted', clip: ['4', 1] } },
          '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
          '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'EXCO_OHF', images: ['8', 0] } },
        },
      };
      const qResp = await fetch(`${manifest.comfyUrl}/prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(graph),
        signal: AbortSignal.timeout(10000),
      });
      if (qResp.ok) {
        const qJson: any = await qResp.json().catch(() => null);
        const promptId = qJson?.prompt_id;
        if (promptId) {
          for (let poll = 0; poll < 30; poll++) {
            await new Promise(r => setTimeout(r, 2000));
            const hResp = await fetch(`${manifest.comfyUrl}/history/${encodeURIComponent(promptId)}`, { signal: AbortSignal.timeout(5000) });
            if (!hResp.ok) continue;
            const hJson: any = await hResp.json().catch(() => null);
            const imgMeta = hJson?.[promptId]?.outputs?.['9']?.images?.[0];
            if (imgMeta?.filename) {
              const viewUrl = `${manifest.comfyUrl}/view?filename=${encodeURIComponent(imgMeta.filename)}&subfolder=${encodeURIComponent(imgMeta.subfolder || '')}&type=${encodeURIComponent(imgMeta.type || 'output')}`;
              const vResp = await fetch(viewUrl, { signal: AbortSignal.timeout(15000) });
              if (vResp.ok) {
                const b64 = Buffer.from(await vResp.arrayBuffer()).toString('base64');
                return { stillDataUrl: `data:image/png;base64,${b64}` };
              }
              break;
            }
          }
        }
      }
    }
  }

  return null;
}

export async function renderShotAssets(
  projectId: string,
  shotId: string,
  options?: {
    backend?: VideoBackendId;
    includeVoiceover?: boolean;
    voiceId?: string;
  }
): Promise<VideoProjectManifest> {
  const manifest = getVideoProject(projectId);
  if (!manifest) throw new Error('Video project not found');

  const shotIdx = manifest.shots.findIndex(s => s.id === shotId);
  if (shotIdx === -1) throw new Error(`Shot "${shotId}" not found`);

  const targetShot = manifest.shots[shotIdx];
  const requestedBackend = options?.backend || manifest.backend || 'auto';
  const creds = await collectMediaCredentials();

  const tryOrder: Array<Exclude<VideoBackendId, 'auto'>> =
    requestedBackend === 'auto'
      ? ['comfyui', 'higgsfield', 'fal', 'replicate', 'google', 'openai', 'huggingface', 'builtin-cinema']
      : requestedBackend === 'builtin-cinema'
        ? ['builtin-cinema']
        : [requestedBackend, 'builtin-cinema'];

  let stillDataUrl: string | undefined;
  let videoDataUrl: string | undefined;
  let backendUsed = 'builtin-cinema';

  for (const candidate of tryOrder) {
    if (candidate === 'builtin-cinema') {
      stillDataUrl = generateProceduralStoryboardSvg(manifest, targetShot);
      backendUsed = 'builtin-cinema';
      break;
    }
    try {
      const rendered = await renderStillViaCloudOrComfy(candidate, manifest, targetShot, creds);
      if (rendered?.stillDataUrl) {
        stillDataUrl = rendered.stillDataUrl;
        videoDataUrl = rendered.videoDataUrl;
        backendUsed = candidate;
        break;
      }
    } catch {}
  }

  let audioBase64 = targetShot.audioBase64;
  let audioMime = targetShot.audioMime;
  const wantVoice = options?.includeVoiceover ?? manifest.includeVoiceover;
  if (wantVoice && targetShot.narration?.trim()) {
    try {
      const vo = await synthesizeWithVoiceStudio({
        text: targetShot.narration.trim(),
        voice: options?.voiceId || manifest.voiceId || 'af_heart',
        fallbackToKokoro: true,
      });
      if (vo?.audioBase64) {
        audioBase64 = vo.audioBase64;
        audioMime = vo.mimeType || 'audio/wav';
      }
    } catch {}
  }

  manifest.shots[shotIdx] = {
    ...targetShot,
    stillStatus: stillDataUrl ? 'ready' : 'failed',
    videoStatus: stillDataUrl ? 'ready' : 'failed',
    stillDataUrl,
    videoDataUrl,
    audioBase64,
    audioMime,
    backendUsed,
  };
  manifest.updatedAt = Date.now();
  manifest.status = manifest.shots.every(s => s.stillStatus === 'ready') ? 'ready' : 'rendering';
  writeManifestAtomic(manifest);
  return manifest;
}

export async function updateVideoShot(
  projectId: string,
  shotId: string,
  patch: Partial<Pick<VideoShotSpec, 'title' | 'visualPrompt' | 'cameraMotion' | 'mood' | 'narration' | 'caption' | 'durationSec'>>
): Promise<VideoProjectManifest> {
  const manifest = getVideoProject(projectId);
  if (!manifest) throw new Error('Video project not found');
  const idx = manifest.shots.findIndex(s => s.id === shotId);
  if (idx === -1) throw new Error(`Shot "${shotId}" not found`);

  manifest.shots[idx] = {
    ...manifest.shots[idx],
    ...patch,
    durationSec: patch.durationSec ? Math.min(12, Math.max(2, Number(patch.durationSec))) : manifest.shots[idx].durationSec,
  };
  manifest.updatedAt = Date.now();
  writeManifestAtomic(manifest);
  return manifest;
}

export async function saveExportedVideo(input: {
  projectId: string;
  base64Data: string;
  extension?: 'webm' | 'mp4';
}): Promise<{ exportedPath: string; format: 'webm' | 'mp4'; convertedWithFfmpeg: boolean }> {
  const safeId = assertSafeVideoProjectId(input.projectId);
  const exportsDir = getExportsDir();
  const base64Clean = String(input.base64Data || '').replace(/^data:[^;]+;base64,/i, '');
  if (!base64Clean) throw new Error('Empty exported video payload');

  const buf = Buffer.from(base64Clean, 'base64');
  const rawWebmPath = path.join(exportsDir, `${safeId}.webm`);
  fs.writeFileSync(rawWebmPath, buf);

  let finalPath = rawWebmPath;
  let finalFormat: 'webm' | 'mp4' = 'webm';
  let convertedWithFfmpeg = false;

  if (input.extension === 'mp4' && (await isFfmpegAvailable())) {
    const mp4Path = path.join(exportsDir, `${safeId}.mp4`);
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', rawWebmPath, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', mp4Path],
        { shell: false, timeout: 120000 }
      );
      if (fs.existsSync(mp4Path)) {
        finalPath = mp4Path;
        finalFormat = 'mp4';
        convertedWithFfmpeg = true;
      }
    } catch {}
  }

  const manifest = getVideoProject(safeId);
  if (manifest) {
    manifest.exportedVideoPath = finalPath;
    manifest.exportedMime = finalFormat === 'mp4' ? 'video/mp4' : 'video/webm';
    manifest.status = 'exported';
    manifest.updatedAt = Date.now();
    writeManifestAtomic(manifest);
  }

  return { exportedPath: finalPath, format: finalFormat, convertedWithFfmpeg };
}

export function revealExportedVideo(filePath: string): boolean {
  const exportsDir = path.resolve(getExportsDir());
  const resolved = path.resolve(String(filePath || ''));
  if (!resolved.startsWith(exportsDir + path.sep) || !fs.existsSync(resolved)) {
    return false;
  }
  shell.showItemInFolder(resolved);
  return true;
}
