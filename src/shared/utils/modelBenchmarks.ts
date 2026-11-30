/**
 * Unified Overview Benchmark Evaluator & Category Segregator (0-100 scale)
 * Shared by Overview UI, Chat/Work model selectors, and the Backend Model Router.
 */

import type { AIModel } from '@shared/types';

export type ModelCategory = 'turbo' | 'standard' | 'deep-thought';
export type WorkflowSelection = ModelCategory;

export type MajorUseCase =
  | 'Coding & Agents'
  | 'Research & Reasoning'
  | 'Image Creation'
  | 'Video Creation'
  | 'Fast Chat & Drafting'
  | 'Chat & General';

export interface ChecklistColumn {
  key: keyof ModelChecklistScores;
  label: string;
  shortLabel: string;
  source: string;
}

export interface ModelChecklistScores {
  chat: number;
  reasoning: number;
  coding: number;
  speed: number;
  instruction: number;
  context: number;
  vision: number;
  imageGen: number;
  videoGen: number;
  efficiency: number;
}

export const CHECKLIST_COLUMNS: ChecklistColumn[] = [
  { key: 'chat', label: 'Chat Quality', shortLabel: 'Chat', source: 'LMSYS Chatbot Arena' },
  { key: 'reasoning', label: 'Research & Reasoning', shortLabel: 'Research', source: 'GPQA Diamond / LiveBench' },
  { key: 'coding', label: 'Coding & Agents', shortLabel: 'Coding', source: 'SWE-bench / LiveCodeBench' },
  { key: 'speed', label: 'Response Speed', shortLabel: 'Speed', source: 'Artificial Analysis tok/s' },
  { key: 'instruction', label: 'Instruction Follow', shortLabel: 'IFEval', source: 'IFEval Compliance' },
  { key: 'context', label: 'Long Context Recall', shortLabel: 'Context', source: 'MRCR / Context Window' },
  { key: 'vision', label: 'Vision & Understanding', shortLabel: 'Vision', source: 'MMMU Multimodal' },
  { key: 'imageGen', label: 'Image Creation & Prompting', shortLabel: 'Image Gen', source: 'Imaging / Multimodal Benchmarks' },
  { key: 'videoGen', label: 'Video & Motion Script/Gen', shortLabel: 'Video Gen', source: 'Video Understanding & Script Benchmarks' },
  { key: 'efficiency', label: 'Cost Efficiency', shortLabel: 'Value', source: 'Price-Performance Index' },
];

export interface EvaluatedSystemModel {
  id: string;
  name: string;
  providerId: string;
  keyId: string;
  keyName: string;
  category: ModelCategory;
  useCase: MajorUseCase;
  scores: ModelChecklistScores;
  overallScore: number;
  color: string;
  liveContextWindow?: number;
}

export interface DailyBenchmarkSnapshot {
  date: string;
  fetchedAt: number;
  source: string;
  telemetryById: Record<string, { contextLength?: number; promptCost?: number; completionCost?: number }>;
}

const CHART_PALETTE = [
  '#38bdf8', // sky
  '#a855f7', // purple
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#6366f1', // indigo
  '#14b8a6', // teal
  '#f97316', // orange
];

export interface ModelBenchmarkEvalInput {
  id?: string;
  name?: string;
  providerId?: string;
  supportsVision?: boolean;
  supportsReasoning?: boolean;
  contextWindow?: number;
  capabilities?: { imageGeneration?: boolean };
  category?: ModelCategory;
}

/**
 * Computes the 10-checklist 0-100 Overview scores and overallScore for any model.
 */
export function computeModelBenchmarks(
  model: ModelBenchmarkEvalInput,
  dailyTelemetry?: Record<string, { contextLength?: number; promptCost?: number; completionCost?: number }>
): {
  scores: ModelChecklistScores;
  overallScore: number;
  category: ModelCategory;
  useCase: MajorUseCase;
  liveContextWindow?: number;
} {
  const idLower = (model.id || '').toLowerCase();
  const nameLower = (model.name || '').toLowerCase();
  const combined = `${idLower} ${nameLower}`;

  const isExplicitLightweight = /\b(flash|mini|haiku|nano|instant|lite|fast|8b|7b|4b|3b|1b|small|speed|turbo)\b/.test(combined);
  const isExplicitDeepReasoning =
    Boolean(model.supportsReasoning) ||
    /\b(opus|o1|o3|o4|r1|qwq|reasoner|thinking|deep|sonnet[-_ ]?4|sonnet[-_ ]?3[._-]7|gemini[-_ ]?(2\.5|3(\.\d+)?)[-_ ]?pro|1\.5[-_ ]?pro|405b)\b/.test(combined) ||
    /[-_/]pro$/.test(idLower.trim());

  let scores: ModelChecklistScores = {
    chat: 82,
    reasoning: 80,
    coding: 80,
    speed: 78,
    instruction: 84,
    context: 80,
    vision: model.supportsVision ? 82 : 45,
    imageGen: model.capabilities?.imageGeneration ? 90 : model.supportsVision ? 70 : 48,
    videoGen: combined.includes('veo') || combined.includes('sora') || combined.includes('video') ? 95 : model.supportsVision ? 66 : 44,
    efficiency: 78,
  };
  let useCase: MajorUseCase = 'Chat & General';

  if (combined.includes('imagen') || combined.includes('dall-e') || combined.includes('image-gen') || combined.includes('gpt-image')) {
    scores = { chat: 65, reasoning: 58, coding: 42, speed: 78, instruction: 88, context: 60, vision: 92, imageGen: 97, videoGen: 62, efficiency: 76 };
    useCase = 'Image Creation';
  } else if (combined.includes('veo') || combined.includes('sora') || combined.includes('runway') || combined.includes('video')) {
    scores = { chat: 64, reasoning: 62, coding: 45, speed: 62, instruction: 86, context: 65, vision: 91, imageGen: 88, videoGen: 97, efficiency: 68 };
    useCase = 'Video Creation';
  } else if (combined.includes('claude') && (combined.includes('sonnet-4') || combined.includes('4.5') || combined.includes('4-5') || combined.includes('3-7') || combined.includes('3.7'))) {
    scores = { chat: 95, reasoning: 93, coding: 97, speed: 70, instruction: 93, context: 86, vision: 88, imageGen: 72, videoGen: 68, efficiency: 68 };
    useCase = 'Coding & Agents';
  } else if (combined.includes('claude') && combined.includes('opus')) {
    scores = { chat: 94, reasoning: 95, coding: 94, speed: 54, instruction: 92, context: 85, vision: 86, imageGen: 70, videoGen: 66, efficiency: 52 };
    useCase = 'Research & Reasoning';
  } else if (combined.includes('claude') && combined.includes('haiku')) {
    scores = { chat: 84, reasoning: 76, coding: 82, speed: 94, instruction: 86, context: 80, vision: 78, imageGen: 64, videoGen: 58, efficiency: 92 };
    useCase = 'Fast Chat & Drafting';
  } else if (combined.includes('claude')) {
    scores = { chat: 91, reasoning: 88, coding: 91, speed: 76, instruction: 90, context: 84, vision: 85, imageGen: 69, videoGen: 65, efficiency: 72 };
    useCase = 'Coding & Agents';
  } else if (combined.includes('gemini') && (combined.includes('flash') || combined.includes('lite'))) {
    scores = { chat: 87, reasoning: 81, coding: 83, speed: 97, instruction: 91, context: 97, vision: 92, imageGen: 83, videoGen: 81, efficiency: 97 };
    useCase = 'Fast Chat & Drafting';
  } else if (combined.includes('gemini') && combined.includes('pro')) {
    scores = { chat: 94, reasoning: 94, coding: 91, speed: 72, instruction: 94, context: 99, vision: 96, imageGen: 86, videoGen: 84, efficiency: 78 };
    useCase = 'Research & Reasoning';
  } else if (combined.includes('gemini')) {
    scores = { chat: 89, reasoning: 85, coding: 85, speed: 88, instruction: 91, context: 96, vision: 93, imageGen: 84, videoGen: 82, efficiency: 89 };
    useCase = 'Chat & General';
  } else if (/(\bo3\b|\bo1\b|o3-|o1-|o4-mini)/.test(combined)) {
    scores = { chat: 91, reasoning: 97, coding: 95, speed: 62, instruction: 91, context: 83, vision: 82, imageGen: 68, videoGen: 62, efficiency: 66 };
    useCase = 'Research & Reasoning';
  } else if (combined.includes('gpt-4o-mini') || combined.includes('gpt-4.1-mini') || combined.includes('mini') || combined.includes('nano')) {
    scores = { chat: 84, reasoning: 76, coding: 79, speed: 93, instruction: 86, context: 80, vision: 83, imageGen: 72, videoGen: 62, efficiency: 95 };
    useCase = 'Fast Chat & Drafting';
  } else if (combined.includes('gpt-4o') || combined.includes('gpt-4') || combined.includes('gpt-5')) {
    scores = { chat: 91, reasoning: 86, coding: 88, speed: 80, instruction: 91, context: 82, vision: 92, imageGen: 82, videoGen: 74, efficiency: 76 };
    useCase = 'Chat & General';
  } else if (combined.includes('deepseek') && combined.includes('r1')) {
    scores = { chat: 91, reasoning: 96, coding: 92, speed: 68, instruction: 85, context: 80, vision: 40, imageGen: 42, videoGen: 40, efficiency: 94 };
    useCase = 'Research & Reasoning';
  } else if (combined.includes('deepseek')) {
    scores = { chat: 88, reasoning: 85, coding: 89, speed: 86, instruction: 86, context: 80, vision: 40, imageGen: 42, videoGen: 40, efficiency: 96 };
    useCase = 'Coding & Agents';
  } else if (combined.includes('qwen') && combined.includes('coder')) {
    scores = { chat: 84, reasoning: 82, coding: 90, speed: 85, instruction: 85, context: 78, vision: 40, imageGen: 40, videoGen: 38, efficiency: 93 };
    useCase = 'Coding & Agents';
  } else if (combined.includes('llama') || combined.includes('mistral') || combined.includes('gemma')) {
    scores = {
      chat: isExplicitLightweight ? 81 : 86,
      reasoning: isExplicitLightweight ? 76 : 82,
      coding: isExplicitLightweight ? 78 : 84,
      speed: isExplicitLightweight ? 93 : 84,
      instruction: 84,
      context: 78,
      vision: model.supportsVision ? 80 : 40,
      imageGen: 46,
      videoGen: 42,
      efficiency: 95,
    };
    useCase = isExplicitLightweight ? 'Fast Chat & Drafting' : 'Chat & General';
  } else if (isExplicitDeepReasoning && !isExplicitLightweight) {
    scores = { chat: 89, reasoning: 92, coding: 90, speed: 65, instruction: 88, context: 84, vision: 76, imageGen: 65, videoGen: 60, efficiency: 70 };
    useCase = 'Research & Reasoning';
  } else if (isExplicitLightweight) {
    scores = { chat: 84, reasoning: 76, coding: 79, speed: 94, instruction: 86, context: 84, vision: 80, imageGen: 68, videoGen: 60, efficiency: 94 };
    useCase = 'Fast Chat & Drafting';
  }

  // Enrich with live daily internet telemetry (context window & cost value)
  let liveContextWindow = model.contextWindow;
  if (dailyTelemetry) {
    const matchKey = Object.keys(dailyTelemetry).find(k => k.toLowerCase().endsWith(idLower) || k.toLowerCase().includes(idLower));
    if (matchKey) {
      const tel = dailyTelemetry[matchKey];
      if (tel.contextLength && tel.contextLength > 0) {
        liveContextWindow = tel.contextLength;
        scores.context = tel.contextLength >= 1_000_000 ? 98 : tel.contextLength >= 200_000 ? 90 : tel.contextLength >= 128_000 ? 84 : 74;
      }
      if (typeof tel.promptCost === 'number') {
        const perMillion = tel.promptCost * 1_000_000;
        scores.efficiency = perMillion <= 0.15 ? 97 : perMillion <= 0.5 ? 91 : perMillion <= 2 ? 82 : perMillion <= 5 ? 72 : 60;
      }
    }
  } else if (typeof model.contextWindow === 'number' && model.contextWindow > 0) {
    scores.context =
      model.contextWindow >= 1_000_000 ? 97 : model.contextWindow >= 200_000 ? 90 : model.contextWindow >= 128_000 ? 84 : scores.context;
  }

  const values = Object.values(scores);
  const overallScore = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const category = model.category || segregateCategoryFromScores(scores);

  return {
    scores,
    overallScore,
    category,
    useCase,
    liveContextWindow,
  };
}

/**
 * Segregates a model strictly into 'turbo' | 'standard' | 'deep-thought' from its 0-100 Overview scores:
 * - Deep Thought: high reasoning depth (reasoning >= 90) with deliberate speed (< 85)
 * - Turbo: ultra-fast response speed (speed >= 90) and high cost/compute efficiency (efficiency >= 88)
 * - Standard: balanced general-purpose, coding, and multimodal capability
 */
export function segregateCategoryFromScores(scores: ModelChecklistScores): ModelCategory {
  if (scores.reasoning >= 90 && scores.speed < 85) {
    return 'deep-thought';
  }
  if (scores.speed >= 90 && scores.efficiency >= 88) {
    return 'turbo';
  }
  return 'standard';
}

/**
 * Computes a 0-100 ranking score tailored to the user's manually chosen workflow category.
 */
export function scoreModelForWorkflowCategory(
  scores: ModelChecklistScores,
  overallScore: number,
  category: ModelCategory
): number {
  switch (category) {
    case 'turbo':
      return Math.round(scores.speed * 0.65 + scores.efficiency * 0.25 + overallScore * 0.1);
    case 'deep-thought':
      return Math.round(scores.reasoning * 0.55 + scores.coding * 0.3 + overallScore * 0.15);
    case 'standard':
    default:
      return Math.round(overallScore * 0.5 + scores.chat * 0.25 + scores.instruction * 0.15 + scores.coding * 0.1);
  }
}

/**
 * Computes a numeric recency/generation rank (higher = newer generation model)
 * so newer models take priority over older generations even if an older model
 * has a slightly higher raw benchmark score.
 */
export function getModelRecencyRank(model: { id?: string; name?: string }): number {
  const combined = `${model.id || ''} ${model.name || ''}`.toLowerCase();
  let rank = 50; // baseline for unknown/current models

  // Explicit model family generation checks (newest -> oldest)
  if (/gemini[-_ ]?3([._-]?5)?/.test(combined)) rank = 96;
  else if (/gemini[-_ ]?2\.5/.test(combined)) rank = 90;
  else if (/gemini[-_ ]?2([._-]?0)?/.test(combined)) rank = 80;
  else if (/gemini[-_ ]?1\.5/.test(combined)) rank = 60;
  else if (/gemini[-_ ]?1([._-]?0)?/.test(combined)) rank = 40;
  else if (/claude[-_ ]?(sonnet|opus|haiku)?[-_ ]?4[._-]5|claude[-_ ]?4\.5/.test(combined)) rank = 97;
  else if (/claude[-_ ]?(sonnet|opus|haiku)?[-_ ]?4(\b|[-_])|claude[-_ ]?4\b/.test(combined)) rank = 93;
  else if (/claude[-_ ]?3[._-]7/.test(combined)) rank = 86;
  else if (/claude[-_ ]?3[._-]5/.test(combined)) rank = 76;
  else if (/claude[-_ ]?3(\b|[-_])/.test(combined)) rank = 55;
  else if (/claude[-_ ]?2/.test(combined)) rank = 30;
  else if (/\bgpt[-_ ]?5(\b|[._-])/.test(combined)) rank = 98;
  else if (/\bo4\b|o4-/.test(combined)) rank = 95;
  else if (/\bo3\b|o3-/.test(combined)) rank = 92;
  else if (/gpt[-_ ]?4\.5/.test(combined)) rank = 89;
  else if (/gpt[-_ ]?4\.1/.test(combined)) rank = 87;
  else if (/gpt[-_ ]?4o/.test(combined)) rank = 78;
  else if (/\bo1\b|o1-/.test(combined)) rank = 75;
  else if (/gpt[-_ ]?4(\b|[-_])/.test(combined)) rank = 58;
  else if (/gpt[-_ ]?3\.5/.test(combined)) rank = 25;
  else if (/deepseek[-_ ]?(r2|v4)/.test(combined)) rank = 94;
  else if (/deepseek[-_ ]?(r1|v3)/.test(combined)) rank = 85;
  else if (/deepseek[-_ ]?v2/.test(combined)) rank = 62;
  else if (/llama[-_ ]?4/.test(combined)) rank = 93;
  else if (/llama[-_ ]?3\.3/.test(combined)) rank = 82;
  else if (/llama[-_ ]?3\.2/.test(combined)) rank = 74;
  else if (/llama[-_ ]?3\.1/.test(combined)) rank = 68;
  else if (/llama[-_ ]?3(\b|[-_])/.test(combined)) rank = 56;
  else if (/llama[-_ ]?2/.test(combined)) rank = 28;
  else if (/qwen[-_ ]?3/.test(combined)) rank = 91;
  else if (/qwen[-_ ]?2\.5/.test(combined)) rank = 79;
  else if (/qwen[-_ ]?2(\b|[-_])/.test(combined)) rank = 58;
  else if (/grok[-_ ]?3/.test(combined)) rank = 91;
  else if (/grok[-_ ]?2/.test(combined)) rank = 72;

  // Date-stamp nudge (e.g. 2026..., 2025..., 2024..., 2023...)
  if (/\b2026\d{0,4}\b/.test(combined)) rank = Math.max(rank, 96) + 2;
  else if (/\b2025\d{0,4}\b/.test(combined)) rank = Math.max(rank, 86) + 1;
  else if (/\b2024\d{0,4}\b/.test(combined) && rank === 50) rank = 68;
  else if (/\b2023\d{0,4}\b/.test(combined)) rank = Math.min(rank, 45);

  return rank;
}

/**
 * Comparator that prioritizes newer-generation models first, then higher score.
 */
export function compareModelsByRecencyAndScore<T extends { id?: string; name?: string; overallScore?: number }>(
  a: T,
  b: T,
  scoreExtractor?: (m: T) => number
): number {
  const recencyDiff = getModelRecencyRank(b) - getModelRecencyRank(a);
  if (recencyDiff !== 0) return recencyDiff;
  const aScore = scoreExtractor ? scoreExtractor(a) : (a.overallScore ?? 0);
  const bScore = scoreExtractor ? scoreExtractor(b) : (b.overallScore ?? 0);
  return bScore - aScore;
}

/**
 * Strictly classifies whether a model belongs to 'work' (coding, agentic tools, deep reasoning)
 * or 'chat' (conversational, fast drafting, multimodal chat).
 */
export function getModelSurface(model: ModelBenchmarkEvalInput): 'chat' | 'work' {
  const combined = `${model.id || ''} ${model.name || ''}`.toLowerCase();
  const isExplicitChat =
    /\b(flash|lite|mini|nano|haiku|instant|3\.5|imagen|dall-e|gpt-image|veo|sora)\b/.test(combined) &&
    !/\b(coder|codex|thinking|reasoner|r1|o3|o4)\b/.test(combined);
  if (isExplicitChat) return 'chat';

  if (
    Boolean(model.supportsReasoning) ||
    /\b(opus|sonnet|o1|o3|o4|r1|qwq|reasoner|thinking|coder|codex|devstral|codestral|deepseek|swe|agent)\b/.test(combined) ||
    /gemini[-_ ]?[\d.]+[-_ ]?pro|[-_/]pro$/.test((model.id || '').toLowerCase().trim())
  ) {
    return 'work';
  }

  const { useCase } = computeModelBenchmarks(model);
  return useCase === 'Coding & Agents' || useCase === 'Research & Reasoning' ? 'work' : 'chat';
}

export function evaluateSystemModel(
  model: AIModel,
  keyId: string,
  keyName: string,
  colorIndex: number,
  dailyTelemetry?: Record<string, { contextLength?: number; promptCost?: number; completionCost?: number }>
): EvaluatedSystemModel {
  const evaluated = computeModelBenchmarks(model, dailyTelemetry);

  return {
    id: model.id,
    name: model.name || model.id,
    providerId: model.providerId,
    keyId,
    keyName,
    category: evaluated.category,
    useCase: evaluated.useCase,
    scores: evaluated.scores,
    overallScore: evaluated.overallScore,
    color: CHART_PALETTE[colorIndex % CHART_PALETTE.length],
    liveContextWindow: evaluated.liveContextWindow,
  };
}
