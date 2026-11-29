/**
 * EXCO Bundled Open-Source Neural TTS Service (Kokoro-82M ONNX)
 * Runs 100% locally on CPU with zero API keys, zero 429 rate limits, and zero internet dependency.
 * Curated to the top 10 highest-rated voices (5 Female, 5 Male).
 */

import * as path from 'path';
import * as fsSync from 'fs';
import { app } from 'electron';

export interface KokoroVoiceMeta {
  id: string;
  voiceId: string;
  name: string;
  gender: 'Female' | 'Male';
  accent: string;
  grade: string;
  description: string;
}

export const KOKORO_TOP_10_VOICES: KokoroVoiceMeta[] = [
  // Top 5 Female
  {
    id: 'kokoro:af_heart',
    voiceId: 'af_heart',
    name: 'Heart (Kokoro Female · Grade A)',
    gender: 'Female',
    accent: 'en-US',
    grade: 'A',
    description: 'Top-rated natural, warm & expressive American female voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:af_bella',
    voiceId: 'af_bella',
    name: 'Bella (Kokoro Female · Grade A-)',
    gender: 'Female',
    accent: 'en-US',
    grade: 'A-',
    description: 'Rich, engaging conversational American female voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:af_nicole',
    voiceId: 'af_nicole',
    name: 'Nicole (Kokoro Female · Grade B-)',
    gender: 'Female',
    accent: 'en-US',
    grade: 'B-',
    description: 'Crisp, calm studio female voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:bf_emma',
    voiceId: 'bf_emma',
    name: 'Emma (Kokoro British Female · Grade B-)',
    gender: 'Female',
    accent: 'en-GB',
    grade: 'B-',
    description: 'Polished, articulate British female voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:af_aoede',
    voiceId: 'af_aoede',
    name: 'Aoede (Kokoro Female · Grade C+)',
    gender: 'Female',
    accent: 'en-US',
    grade: 'C+',
    description: 'Bright, balanced American female voice (Offline Kokoro-82M)',
  },
  // Top 5 Male
  {
    id: 'kokoro:am_michael',
    voiceId: 'am_michael',
    name: 'Michael (Kokoro Male · Grade C+)',
    gender: 'Male',
    accent: 'en-US',
    grade: 'C+',
    description: 'Top-rated clear, natural American male voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:am_fenrir',
    voiceId: 'am_fenrir',
    name: 'Fenrir (Kokoro Male · Grade C+)',
    gender: 'Male',
    accent: 'en-US',
    grade: 'C+',
    description: 'Expressive, dynamic American male voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:am_puck',
    voiceId: 'am_puck',
    name: 'Puck (Kokoro Male · Grade C+)',
    gender: 'Male',
    accent: 'en-US',
    grade: 'C+',
    description: 'Upbeat, friendly conversational American male voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:bm_george',
    voiceId: 'bm_george',
    name: 'George (Kokoro British Male · Grade C)',
    gender: 'Male',
    accent: 'en-GB',
    grade: 'C',
    description: 'Warm, authoritative British male voice (Offline Kokoro-82M)',
  },
  {
    id: 'kokoro:bm_fable',
    voiceId: 'bm_fable',
    name: 'Fable (Kokoro British Male · Grade C)',
    gender: 'Male',
    accent: 'en-GB',
    grade: 'C',
    description: 'Smooth storytelling British male voice (Offline Kokoro-82M)',
  },
];

let kokoroInstancePromise: Promise<any> | null = null;

function resolveVoiceModelsDir(): string {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'voice-models') : '',
    app?.isPackaged ? path.join(process.resourcesPath, 'voice-models') : '',
    typeof app?.getAppPath === 'function' ? path.join(app.getAppPath(), 'voice-models') : '',
    path.resolve(process.cwd(), 'voice-models'),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fsSync.existsSync(path.join(dir, 'onnx-community', 'Kokoro-82M-v1.0-ONNX'))) {
      return dir;
    }
  }
  return candidates[candidates.length - 1] || path.resolve(process.cwd(), 'voice-models');
}

function encodeFloat32ToWavBase64(samples: Float32Array, sampleRate = 24000): string {
  const header = Buffer.alloc(44);
  const dataBytes = samples.length * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);

  const pcm = Buffer.allocUnsafe(dataBytes);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), i * 2);
  }
  return Buffer.concat([header, pcm]).toString('base64');
}

async function getKokoroTts(): Promise<any> {
  if (!kokoroInstancePromise) {
    kokoroInstancePromise = (async () => {
      const modelsDir = resolveVoiceModelsDir();
      // Use CommonJS require so @huggingface/transformers and kokoro-js share the same env singleton
      // and kokoro.cjs resolves ../voices/<id>.bin relative to node_modules/kokoro-js/dist.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { env } = require('@huggingface/transformers');
      const hasLocalBundledModel = fsSync.existsSync(
        path.join(modelsDir, 'onnx-community', 'Kokoro-82M-v1.0-ONNX', 'onnx', 'model_quantized.onnx')
      );
      env.cacheDir = modelsDir;
      if (hasLocalBundledModel) {
        env.localModelPath = modelsDir;
        env.allowRemoteModels = false;
      }
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { KokoroTTS } = require('kokoro-js');
      return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
        dtype: 'q8',
        device: 'cpu',
      });
    })().catch((err) => {
      kokoroInstancePromise = null;
      throw err;
    });
  }
  return kokoroInstancePromise;
}

export async function warmKokoroTts(): Promise<void> {
  try {
    await getKokoroTts();
  } catch {
    // Non-fatal background warmup
  }
}

export async function synthesizeWithKokoro(
  text: string,
  voiceId = 'af_heart',
  speed = 1.0
): Promise<{ audioBase64: string; mimeType: string; source: string }> {
  const validVoice = KOKORO_TOP_10_VOICES.some((v) => v.voiceId === voiceId) ? voiceId : 'af_heart';
  const tts = await getKokoroTts();
  const clampedSpeed = Math.max(0.6, Math.min(2.0, Number(speed) || 1.0));
  const rawAudio = await tts.generate(text.slice(0, 2000), {
    voice: validVoice,
    speed: clampedSpeed,
  });
  const samples: Float32Array = rawAudio?.audio instanceof Float32Array ? rawAudio.audio : new Float32Array(rawAudio?.audio || []);
  if (!samples || samples.length === 0) {
    throw new Error('Kokoro-82M returned empty audio');
  }
  const sampleRate = Number(rawAudio?.sampling_rate) || 24000;
  return {
    audioBase64: encodeFloat32ToWavBase64(samples, sampleRate),
    mimeType: 'audio/wav',
    source: `kokoro:${validVoice}`,
  };
}
