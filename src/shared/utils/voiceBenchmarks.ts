/**
 * EXCO Voice Overview Benchmark & Ranking System
 * Ranks all available TTS voices (0-100) across Naturalness, Expressiveness, Latency/Clarity, and Stability.
 * Connected API voices (ElevenLabs, Gemini Native, OpenAI, Custom) always outrank generic Edge Neural fallback.
 */

export type VoiceEngineKind = 'kokoro' | 'elevenlabs' | 'gemini' | 'openai' | 'custom' | 'edge-neural' | 'system';

export interface VoiceBenchmarkInput {
  id: string;
  name: string;
  engine: VoiceEngineKind;
  category?: string;
  keyId?: string;
  keyName?: string;
  voiceId?: string;
  modelId?: string;
  baseUrl?: string;
  previewUrl?: string;
}

export interface VoiceBenchmarkScores {
  naturalness: number;
  expressiveness: number;
  clarity: number;
  stability: number;
}

export interface RankedVoiceEntry<T extends VoiceBenchmarkInput = VoiceBenchmarkInput> {
  voice: T;
  scores: VoiceBenchmarkScores;
  overallScore: number;
  tierLabel: string;
}

function hashSeed(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (h * 31 + text.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function computeVoiceBenchmarks(input: VoiceBenchmarkInput): {
  scores: VoiceBenchmarkScores;
  overallScore: number;
  tierLabel: string;
} {
  const seed = hashSeed(`${input.engine}:${input.voiceId || input.id}:${input.name}`);
  const jitter = (offset: number, span = 4) => ((seed >> offset) % (span + 1)) - Math.floor(span / 2);
  const cat = (input.category || '').toLowerCase();

  let naturalness = 70;
  let expressiveness = 68;
  let clarity = 75;
  let stability = 78;
  let tierLabel = 'Standard';

  switch (input.engine) {
    case 'kokoro': {
      const gradeMap: Record<string, [number, number, number, number]> = {
        af_heart: [97, 96, 95, 96],
        af_bella: [95, 95, 94, 95],
        af_nicole: [92, 91, 93, 94],
        bf_emma: [92, 90, 93, 93],
        am_michael: [91, 90, 92, 93],
        am_fenrir: [90, 91, 91, 92],
        af_aoede: [90, 89, 91, 92],
        am_puck: [89, 90, 90, 91],
        bm_george: [88, 87, 91, 92],
        bm_fable: [87, 88, 90, 91],
      };
      const [n, e, c, s] = gradeMap[input.voiceId || ''] || [90, 89, 91, 92];
      naturalness = n;
      expressiveness = e;
      clarity = c;
      stability = s;
      tierLabel = 'Bundled Neural (Offline)';
      break;
    }
    case 'elevenlabs': {
      const isPremadeOrPro = cat.includes('premade') || cat.includes('professional') || cat.includes('cloned');
      naturalness = (isPremadeOrPro ? 95 : 92) + jitter(0, 3);
      expressiveness = (isPremadeOrPro ? 94 : 91) + jitter(3, 3);
      clarity = 93 + jitter(6, 2);
      stability = 91 + jitter(9, 2);
      tierLabel = 'Studio Neural';
      break;
    }
    case 'gemini': {
      naturalness = 91 + jitter(0, 3);
      expressiveness = 90 + jitter(3, 3);
      clarity = 92 + jitter(6, 2);
      stability = 89 + jitter(9, 2);
      tierLabel = 'Native Multimodal';
      break;
    }
    case 'openai': {
      naturalness = 90 + jitter(0, 3);
      expressiveness = 87 + jitter(3, 3);
      clarity = 93 + jitter(6, 2);
      stability = 92 + jitter(9, 2);
      tierLabel = 'HD Neural';
      break;
    }
    case 'custom': {
      naturalness = 84 + jitter(0, 4);
      expressiveness = 82 + jitter(3, 4);
      clarity = 85 + jitter(6, 3);
      stability = 84 + jitter(9, 3);
      tierLabel = 'API Voice';
      break;
    }
    case 'edge-neural': {
      naturalness = 72 + jitter(0, 3);
      expressiveness = 68 + jitter(3, 3);
      clarity = 78 + jitter(6, 2);
      stability = 82 + jitter(9, 2);
      tierLabel = 'Generic Fallback';
      break;
    }
    case 'system':
    default: {
      naturalness = 55;
      expressiveness = 50;
      clarity = 68;
      stability = 80;
      tierLabel = 'Offline OS';
      break;
    }
  }

  const clamp = (n: number) => Math.max(40, Math.min(99, Math.round(n)));
  const scores: VoiceBenchmarkScores = {
    naturalness: clamp(naturalness),
    expressiveness: clamp(expressiveness),
    clarity: clamp(clarity),
    stability: clamp(stability),
  };

  const overallScore = clamp(
    scores.naturalness * 0.35 +
      scores.expressiveness * 0.25 +
      scores.clarity * 0.22 +
      scores.stability * 0.18
  );

  return { scores, overallScore, tierLabel };
}

/**
 * Ranks voices strictly with studio/API voices at the top and generic Edge Neural / system voices at the bottom.
 */
export function rankVoicesByOverview<T extends VoiceBenchmarkInput>(voices: T[]): RankedVoiceEntry<T>[] {
  const enginePriority: Record<VoiceEngineKind, number> = {
    kokoro: 0,
    elevenlabs: 1,
    gemini: 2,
    openai: 3,
    custom: 4,
    'edge-neural': 5,
    system: 6,
  };

  return voices
    .map((voice) => {
      const bench = computeVoiceBenchmarks(voice);
      return { voice, ...bench };
    })
    .sort((a, b) => {
      const aIsGeneric = a.voice.engine === 'edge-neural' || a.voice.engine === 'system' ? 1 : 0;
      const bIsGeneric = b.voice.engine === 'edge-neural' || b.voice.engine === 'system' ? 1 : 0;
      if (aIsGeneric !== bIsGeneric) return aIsGeneric - bIsGeneric;

      const scoreDiff = b.overallScore - a.overallScore;
      if (scoreDiff !== 0) return scoreDiff;

      return (enginePriority[a.voice.engine] ?? 9) - (enginePriority[b.voice.engine] ?? 9);
    });
}
