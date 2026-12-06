/**
 * EXCO Voice Studio Service
 * Performance-aware TTS & Voice Cloning router comparing bundled Kokoro-82M (CPU-fast)
 * vs. open-source VoiceStudio (voicestudio.sh — OmniVoice, F5-TTS, CosyVoice, Parler-TTS).
 */

import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { KOKORO_TOP_10_VOICES, synthesizeWithKokoro } from '@main/services/kokoro-tts';

export type VoiceStudioEngineId = 'auto' | 'kokoro' | 'voicestudio';

export interface VoiceStudioConfig {
  activeEngine: VoiceStudioEngineId;
  voiceStudioUrl: string;
  voiceStudioModel: string;
  voiceStudioVoicePrompt: string;
  referenceAudioBase64?: string;
  referenceAudioName?: string;
  kokoroVoiceId: string;
  speed: number;
}

export interface VoiceEngineProfile {
  id: 'kokoro' | 'voicestudio';
  name: string;
  tagline: string;
  available: boolean;
  architecture: string;
  hardwareRequirement: string;
  latencyProfile: string;
  supportsCloning: boolean;
  supportsVoiceDesign: boolean;
  license: string;
  recommendedFor: string;
  models: string[];
  detail: string;
  benchmarkLatencyMs?: number;
}

export interface VoiceStudioStatus {
  config: VoiceStudioConfig;
  voiceStudioOnline: boolean;
  voiceStudioModels: string[];
  kokoroVoices: typeof KOKORO_TOP_10_VOICES;
  engines: VoiceEngineProfile[];
  effectiveEngine: 'kokoro' | 'voicestudio';
}

export interface VoiceBenchmarkResult {
  testedAt: number;
  recommendedEngine: 'kokoro' | 'voicestudio';
  reason: string;
  results: Array<{
    engine: 'kokoro' | 'voicestudio';
    available: boolean;
    latencyMs: number | null;
    audioBytes: number;
    error?: string;
  }>;
}

const DEFAULT_VOICESTUDIO_URL = 'http://127.0.0.1:7860';
const DEFAULT_VOICESTUDIO_MODELS = [
  'k2-fsa/OmniVoice',
  'F5-TTS',
  'CosyVoice-300M',
  'Parler-TTS',
];

const DEFAULT_CONFIG: VoiceStudioConfig = {
  activeEngine: 'auto',
  voiceStudioUrl: DEFAULT_VOICESTUDIO_URL,
  voiceStudioModel: 'k2-fsa/OmniVoice',
  voiceStudioVoicePrompt: 'Warm, articulate natural studio narrator',
  kokoroVoiceId: 'af_heart',
  speed: 1.0,
};

export function validateVoiceStudioUrl(rawUrl?: string): string {
  const candidate = (rawUrl || DEFAULT_VOICESTUDIO_URL).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid VoiceStudio URL: "${candidate}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported VoiceStudio protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('VoiceStudio URL must not include embedded credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === '100.100.100.200' ||
    host === '0.0.0.0' ||
    host.startsWith('169.254.')
  ) {
    throw new Error(`Blocked unsafe VoiceStudio host: ${host}`);
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function getConfigPath(): string {
  let base: string;
  try {
    base = app.getPath('userData');
  } catch {
    base = process.cwd();
  }
  fs.mkdirSync(base, { recursive: true });
  return path.join(base, 'exco-voice-studio-config.json');
}

let cachedConfig: VoiceStudioConfig | null = null;

export function loadVoiceStudioConfig(): VoiceStudioConfig {
  if (cachedConfig) return cachedConfig;
  try {
    const file = getConfigPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        const resolved: VoiceStudioConfig = {
          ...DEFAULT_CONFIG,
          ...parsed,
          voiceStudioUrl: validateVoiceStudioUrl(parsed.voiceStudioUrl || DEFAULT_VOICESTUDIO_URL),
          speed: Math.min(2.0, Math.max(0.5, Number(parsed.speed) || 1.0)),
        };
        cachedConfig = resolved;
        return resolved;
      }
    }
  } catch {}
  cachedConfig = { ...DEFAULT_CONFIG };
  return cachedConfig;
}

export function saveVoiceStudioConfig(patch: Partial<VoiceStudioConfig>): VoiceStudioConfig {
  const current = loadVoiceStudioConfig();
  const next: VoiceStudioConfig = {
    ...current,
    ...patch,
    activeEngine:
      patch.activeEngine === 'kokoro' || patch.activeEngine === 'voicestudio' || patch.activeEngine === 'auto'
        ? patch.activeEngine
        : current.activeEngine,
    voiceStudioUrl: validateVoiceStudioUrl(patch.voiceStudioUrl ?? current.voiceStudioUrl),
    voiceStudioModel: String(patch.voiceStudioModel ?? current.voiceStudioModel).trim() || DEFAULT_VOICESTUDIO_MODELS[0],
    voiceStudioVoicePrompt: String(patch.voiceStudioVoicePrompt ?? current.voiceStudioVoicePrompt).slice(0, 400),
    kokoroVoiceId: String(patch.kokoroVoiceId ?? current.kokoroVoiceId).trim() || 'af_heart',
    speed: Math.min(2.0, Math.max(0.5, Number(patch.speed ?? current.speed) || 1.0)),
  };
  cachedConfig = next;
  const file = getConfigPath();
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
  return next;
}

export async function probeVoiceStudioServer(rawUrl?: string): Promise<{
  online: boolean;
  models: string[];
  detail: string;
}> {
  const baseUrl = validateVoiceStudioUrl(rawUrl);
  let online = false;
  let models: string[] = [];

  for (const healthPath of ['/health', '/v1/models']) {
    try {
      const resp = await fetch(`${baseUrl}${healthPath}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      });
      if (resp.ok) {
        online = true;
        if (healthPath === '/v1/models') {
          const j: any = await resp.json().catch(() => null);
          if (Array.isArray(j?.models)) models = j.models.map(String);
          else if (Array.isArray(j?.data)) models = j.data.map((m: any) => String(m?.id || m)).filter(Boolean);
        }
        break;
      }
    } catch {}
  }

  if (online && models.length === 0) {
    try {
      const mResp = await fetch(`${baseUrl}/v1/models`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      });
      if (mResp.ok) {
        const j: any = await mResp.json().catch(() => null);
        if (Array.isArray(j?.models)) models = j.models.map(String);
        else if (Array.isArray(j?.data)) models = j.data.map((m: any) => String(m?.id || m)).filter(Boolean);
      }
    } catch {}
  }

  return {
    online,
    models: models.length > 0 ? models : DEFAULT_VOICESTUDIO_MODELS,
    detail: online
      ? `Connected at ${baseUrl} (${models.length || DEFAULT_VOICESTUDIO_MODELS.length} models ready)`
      : `Not detected at ${baseUrl} (install/start open-source VoiceStudio from voicestudio.sh)`,
  };
}

export async function getVoiceStudioStatus(): Promise<VoiceStudioStatus> {
  const config = loadVoiceStudioConfig();
  const probe = await probeVoiceStudioServer(config.voiceStudioUrl);

  const effectiveEngine: 'kokoro' | 'voicestudio' =
    config.activeEngine === 'voicestudio'
      ? probe.online
        ? 'voicestudio'
        : 'kokoro'
      : config.activeEngine === 'kokoro'
        ? 'kokoro'
        : probe.online
          ? 'voicestudio'
          : 'kokoro';

  const engines: VoiceEngineProfile[] = [
    {
      id: 'kokoro',
      name: 'Kokoro-82M (Bundled Offline)',
      tagline: 'Ultra-fast local CPU neural TTS — zero GPU, zero setup',
      available: true,
      architecture: '82M-param ONNX (`kokoro-js`)',
      hardwareRequirement: 'CPU-friendly (~300 MB RAM)',
      latencyProfile: 'Fastest (~150–450ms per utterance)',
      supportsCloning: false,
      supportsVoiceDesign: false,
      license: 'Apache-2.0 / MIT',
      recommendedFor: 'Low-latency live voice chat, low-RAM/CPU laptops, instant offline playback',
      models: ['Kokoro-82M-v1.0-ONNX'],
      detail: '10 curated Grade A–C+ studio voices bundled inside EXCO',
    },
    {
      id: 'voicestudio',
      name: 'VoiceStudio OSS (voicestudio.sh)',
      tagline: 'Local open-source multi-model voice cloning & design studio',
      available: probe.online,
      architecture: 'Local Electron/PyTorch server (OmniVoice, F5-TTS, CosyVoice, Parler-TTS)',
      hardwareRequirement: 'GPU recommended (CUDA / Apple Silicon)',
      latencyProfile: 'Studio (~500–2500ms; higher expressiveness)',
      supportsCloning: true,
      supportsVoiceDesign: true,
      license: 'AGPL-3.0 (models vary)',
      recommendedFor: 'Zero-shot voice cloning, character acting, custom voice design, video narration',
      models: probe.models,
      detail: probe.detail,
    },
  ];

  return {
    config,
    voiceStudioOnline: probe.online,
    voiceStudioModels: probe.models,
    kokoroVoices: KOKORO_TOP_10_VOICES,
    engines,
    effectiveEngine,
  };
}

async function callVoiceStudioHttp(params: {
  baseUrl: string;
  text: string;
  model: string;
  voicePrompt?: string;
  referenceAudioBase64?: string;
  speed?: number;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const payload = {
    model: params.model,
    input: params.text,
    text: params.text,
    voice: params.voicePrompt || 'default',
    voice_prompt: params.voicePrompt,
    speed: params.speed || 1.0,
    response_format: 'wav',
    ...(params.referenceAudioBase64 ? { reference_audio: params.referenceAudioBase64 } : {}),
  };

  let lastErr = 'VoiceStudio HTTP synthesis failed';
  for (const endpoint of ['/v1/audio/speech', '/api/tts']) {
    try {
      const resp = await fetch(`${params.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        lastErr = `VoiceStudio returned HTTP ${resp.status}`;
        continue;
      }
      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('application/json')) {
        const json: any = await resp.json().catch(() => null);
        const b64 = json?.audioBase64 || json?.audio_base64 || json?.audio;
        if (typeof b64 === 'string' && b64.length > 0) {
          return { audioBase64: b64, mimeType: json?.mimeType || 'audio/wav' };
        }
      } else {
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length > 0) {
          return {
            audioBase64: buf.toString('base64'),
            mimeType: ctype.includes('mpeg') || ctype.includes('mp3') ? 'audio/mpeg' : 'audio/wav',
          };
        }
      }
    } catch (err: any) {
      lastErr = err?.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

export async function synthesizeWithVoiceStudio(input: {
  text: string;
  engine?: VoiceStudioEngineId;
  voice?: string;
  model?: string;
  speed?: number;
  voiceStudioUrl?: string;
  referenceAudioBase64?: string;
  fallbackToKokoro?: boolean;
}): Promise<{ audioBase64: string; mimeType: string; source: string; latencyMs: number }> {
  const text = String(input?.text || '').trim();
  if (!text) throw new Error('Empty text for speech synthesis');

  const cfg = loadVoiceStudioConfig();
  const targetEngine = input.engine || cfg.activeEngine || 'auto';
  const baseUrl = validateVoiceStudioUrl(input.voiceStudioUrl || cfg.voiceStudioUrl);
  const speed = Math.min(2.0, Math.max(0.5, Number(input.speed ?? cfg.speed) || 1.0));
  const started = Date.now();

  let useVoiceStudio = targetEngine === 'voicestudio';
  if (targetEngine === 'auto') {
    const probe = await probeVoiceStudioServer(baseUrl);
    useVoiceStudio = probe.online;
  }

  if (useVoiceStudio) {
    try {
      const res = await callVoiceStudioHttp({
        baseUrl,
        text,
        model: input.model || cfg.voiceStudioModel,
        voicePrompt: input.voice || cfg.voiceStudioVoicePrompt,
        referenceAudioBase64: input.referenceAudioBase64 || cfg.referenceAudioBase64,
        speed,
      });
      return {
        ...res,
        source: `voicestudio:${input.model || cfg.voiceStudioModel}`,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (input.fallbackToKokoro === false) throw err;
    }
  }

  const kokoroRes = await synthesizeWithKokoro(text, input.voice || cfg.kokoroVoiceId || 'af_heart', speed);
  return {
    ...kokoroRes,
    latencyMs: Date.now() - started,
  };
}

export async function benchmarkVoiceEngines(input?: {
  text?: string;
  voiceStudioUrl?: string;
  voice?: string;
  model?: string;
}): Promise<VoiceBenchmarkResult> {
  const sampleText = (input?.text || 'EXCO voice benchmark testing speed, clarity, and naturalness.').trim();
  const cfg = loadVoiceStudioConfig();
  const vsUrl = validateVoiceStudioUrl(input?.voiceStudioUrl || cfg.voiceStudioUrl);

  const results: VoiceBenchmarkResult['results'] = [];

  // 1. Benchmark Kokoro-82M
  const kStart = Date.now();
  try {
    const kOut = await synthesizeWithKokoro(sampleText, input?.voice || cfg.kokoroVoiceId || 'af_heart', cfg.speed);
    results.push({
      engine: 'kokoro',
      available: true,
      latencyMs: Date.now() - kStart,
      audioBytes: Buffer.from(kOut.audioBase64, 'base64').length,
    });
  } catch (err: any) {
    results.push({
      engine: 'kokoro',
      available: false,
      latencyMs: null,
      audioBytes: 0,
      error: err?.message || 'Kokoro synthesis unavailable',
    });
  }

  // 2. Benchmark VoiceStudio OSS
  const vsStart = Date.now();
  const probe = await probeVoiceStudioServer(vsUrl);
  if (probe.online) {
    try {
      const vsOut = await callVoiceStudioHttp({
        baseUrl: vsUrl,
        text: sampleText,
        model: input?.model || cfg.voiceStudioModel,
        voicePrompt: cfg.voiceStudioVoicePrompt,
        referenceAudioBase64: cfg.referenceAudioBase64,
        speed: cfg.speed,
      });
      results.push({
        engine: 'voicestudio',
        available: true,
        latencyMs: Date.now() - vsStart,
        audioBytes: Buffer.from(vsOut.audioBase64, 'base64').length,
      });
    } catch (err: any) {
      results.push({
        engine: 'voicestudio',
        available: false,
        latencyMs: null,
        audioBytes: 0,
        error: err?.message || 'VoiceStudio synthesis failed',
      });
    }
  } else {
    results.push({
      engine: 'voicestudio',
      available: false,
      latencyMs: null,
      audioBytes: 0,
      error: `VoiceStudio server not running at ${vsUrl}`,
    });
  }

  const kokoroRes = results.find(r => r.engine === 'kokoro');
  const vsRes = results.find(r => r.engine === 'voicestudio');

  let recommendedEngine: 'kokoro' | 'voicestudio' = 'kokoro';
  let reason = 'Kokoro-82M is ready offline on CPU with zero external dependencies.';

  if (vsRes?.available && kokoroRes?.available) {
    if ((vsRes.latencyMs ?? 99999) <= (kokoroRes.latencyMs ?? 0) * 1.25) {
      recommendedEngine = 'voicestudio';
      reason = `VoiceStudio OSS matched/beat Kokoro latency (${vsRes.latencyMs}ms vs ${kokoroRes.latencyMs}ms) while unlocking cloning & multi-model control.`;
    } else {
      recommendedEngine = 'kokoro';
      reason = `Kokoro-82M responded faster (${kokoroRes.latencyMs}ms vs ${vsRes.latencyMs}ms) for real-time chat; switch to VoiceStudio OSS whenever cloning or character acting is needed.`;
    }
  } else if (vsRes?.available && !kokoroRes?.available) {
    recommendedEngine = 'voicestudio';
    reason = `VoiceStudio OSS succeeded locally in ${vsRes.latencyMs}ms.`;
  } else if (kokoroRes?.available && !vsRes?.available) {
    recommendedEngine = 'kokoro';
    reason = `Kokoro-82M succeeded in ${kokoroRes.latencyMs}ms (VoiceStudio OSS server is not running at ${vsUrl}).`;
  }

  return {
    testedAt: Date.now(),
    recommendedEngine,
    reason,
    results,
  };
}
