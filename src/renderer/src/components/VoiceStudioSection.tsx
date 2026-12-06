import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  Volume2,
  Cpu,
  Server,
  Zap,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Upload,
  Play,
  Trash2,
  ExternalLink,
} from 'lucide-react';
import { cn } from '@shared/utils';

type VoiceEngineId = 'auto' | 'kokoro' | 'voicestudio';

interface VoiceStudioConfig {
  activeEngine: VoiceEngineId;
  voiceStudioUrl: string;
  voiceStudioModel: string;
  voiceStudioVoicePrompt: string;
  referenceAudioBase64?: string;
  referenceAudioName?: string;
  kokoroVoiceId: string;
  speed: number;
}

interface VoiceEngineProfile {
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
}

interface KokoroVoiceMeta {
  id: string;
  voiceId: string;
  name: string;
  gender: 'Female' | 'Male';
  accent: string;
  grade: string;
  description: string;
}

interface BenchmarkResult {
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

interface VoiceStudioSectionProps {
  showNotice: (type: 'success' | 'error', text: string) => void;
}

export const VoiceStudioSection: React.FC<VoiceStudioSectionProps> = ({ showNotice }) => {
  const [config, setConfig] = useState<VoiceStudioConfig>({
    activeEngine: 'auto',
    voiceStudioUrl: 'http://127.0.0.1:7860',
    voiceStudioModel: 'k2-fsa/OmniVoice',
    voiceStudioVoicePrompt: 'Warm, articulate natural studio narrator',
    kokoroVoiceId: 'af_heart',
    speed: 1.0,
  });
  const [engines, setEngines] = useState<VoiceEngineProfile[]>([]);
  const [kokoroVoices, setKokoroVoices] = useState<KokoroVoiceMeta[]>([]);
  const [vsModels, setVsModels] = useState<string[]>(['k2-fsa/OmniVoice', 'F5-TTS', 'CosyVoice-300M', 'Parler-TTS']);
  const [vsOnline, setVsOnline] = useState(false);
  const [effectiveEngine, setEffectiveEngine] = useState<'kokoro' | 'voicestudio'>('kokoro');
  const [scanning, setScanning] = useState(false);

  const [sampleText, setSampleText] = useState(
    'Welcome to EXCO Voice Studio. Compare bundled Kokoro-82M speed against open-source VoiceStudio cloning.'
  );
  const [synthesizing, setSynthesizing] = useState(false);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(null);
  const [lastPlaybackInfo, setLastPlaybackInfo] = useState<{ source: string; latencyMs: number } | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const refInputRef = useRef<HTMLInputElement>(null);

  const loadStatus = async () => {
    setScanning(true);
    try {
      const status = await (window as any).exco?.voiceStudio?.getStatus?.();
      if (status) {
        if (status.config) setConfig(status.config);
        setEngines(Array.isArray(status.engines) ? status.engines : []);
        setKokoroVoices(Array.isArray(status.kokoroVoices) ? status.kokoroVoices : []);
        setVsModels(Array.isArray(status.voiceStudioModels) ? status.voiceStudioModels : []);
        setVsOnline(Boolean(status.voiceStudioOnline));
        setEffectiveEngine(status.effectiveEngine || 'kokoro');
      }
    } catch {
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const persistConfig = async (patch: Partial<VoiceStudioConfig>, noticeText?: string) => {
    try {
      const updated = await (window as any).exco?.voiceStudio?.saveConfig?.(patch);
      if (updated) setConfig(updated);
      await loadStatus();
      if (noticeText) showNotice('success', noticeText);
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to save Voice Studio settings.');
    }
  };

  const handleBenchmark = async () => {
    setBenchmarking(true);
    try {
      const res: BenchmarkResult = await (window as any).exco?.voiceStudio?.benchmark?.({
        text: sampleText,
        voiceStudioUrl: config.voiceStudioUrl,
        voice: config.kokoroVoiceId,
        model: config.voiceStudioModel,
      });
      if (res) {
        setBenchmark(res);
        showNotice('success', `Benchmark complete — recommended: ${res.recommendedEngine === 'kokoro' ? 'Kokoro-82M' : 'VoiceStudio OSS'}`);
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Voice benchmark failed.');
    } finally {
      setBenchmarking(false);
    }
  };

  const handleSynthesizePreview = async (forcedEngine?: VoiceEngineId) => {
    if (!sampleText.trim()) {
      showNotice('error', 'Enter text to test speech synthesis.');
      return;
    }
    setSynthesizing(true);
    try {
      const res = await (window as any).exco?.voiceStudio?.synthesize?.({
        text: sampleText.trim(),
        engine: forcedEngine || config.activeEngine,
        voice: (forcedEngine || config.activeEngine) === 'voicestudio' ? config.voiceStudioVoicePrompt : config.kokoroVoiceId,
        model: config.voiceStudioModel,
        speed: config.speed,
        voiceStudioUrl: config.voiceStudioUrl,
        referenceAudioBase64: config.referenceAudioBase64,
        fallbackToKokoro: forcedEngine ? false : true,
      });
      if (res?.audioBase64) {
        const mime = res.mimeType || 'audio/wav';
        setAudioUrl(`data:${mime};base64,${res.audioBase64}`);
        setLastPlaybackInfo({ source: res.source || 'kokoro', latencyMs: Number(res.latencyMs) || 0 });
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Speech synthesis failed.');
    } finally {
      setSynthesizing(false);
    }
  };

  const handleUploadReferenceAudio = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      showNotice('error', 'Reference audio clip must be under 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.replace(/^data:[^;]+;base64,/i, '');
      await persistConfig(
        { referenceAudioBase64: b64, referenceAudioName: file.name },
        `Loaded cloning reference clip: ${file.name}`
      );
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-[rgb(var(--color-foreground))] flex items-center gap-1.5">
              <Mic className="w-4 h-4 text-[rgb(var(--color-primary))]" />
              <span>Voice Studio (Kokoro-82M vs Open-Source VoiceStudio)</span>
            </h3>
            <span className="badge badge-success text-xs whitespace-nowrap">
              Active: {effectiveEngine === 'voicestudio' ? 'VoiceStudio OSS' : 'Kokoro-82M'}
            </span>
          </div>
          <p className="text-xs text-[rgb(var(--color-foreground-muted))]">
            Benchmark real latency & capabilities side-by-side and pick Kokoro-82M (CPU speed) or open-source VoiceStudio (cloning & voice design) for EXCO chat + Video Studio.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleBenchmark}
            disabled={benchmarking}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[rgb(var(--color-primary))] text-[rgb(var(--color-primary-foreground))] hover:bg-[rgb(var(--color-primary-hover))] disabled:opacity-60"
          >
            {benchmarking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
            <span>{benchmarking ? 'Benchmarking...' : 'Benchmark Performance'}</span>
          </button>
          <button
            type="button"
            onClick={loadStatus}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] hover:bg-[rgb(var(--color-surface-hover))]"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', scanning && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Engine Mode Selector Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => persistConfig({ activeEngine: 'auto' }, 'Voice Engine set to Auto (Performance Recommended).')}
          className={cn(
            'p-3 rounded-xl border text-left transition-colors space-y-1',
            config.activeEngine === 'auto'
              ? 'border-[rgb(var(--color-primary))] bg-[rgb(var(--color-primary))]/10'
              : 'border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] hover:bg-[rgb(var(--color-surface-hover))]'
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[rgb(var(--color-primary))]" />
              Auto (Smart Switch)
            </span>
            {config.activeEngine === 'auto' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
          </div>
          <p className="text-[11px] text-[rgb(var(--color-foreground-muted))]">
            Uses VoiceStudio OSS when local server is running, and automatically uses Kokoro-82M offline for instant CPU speech.
          </p>
        </button>

        {engines.map(eng => {
          const isSelected = config.activeEngine === eng.id;
          return (
            <button
              key={eng.id}
              type="button"
              onClick={() => persistConfig({ activeEngine: eng.id }, `Switched EXCO active voice engine to ${eng.name}.`)}
              className={cn(
                'p-3 rounded-xl border text-left transition-colors space-y-1.5',
                isSelected
                  ? 'border-[rgb(var(--color-primary))] bg-[rgb(var(--color-primary))]/10'
                  : 'border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] hover:bg-[rgb(var(--color-surface-hover))]'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1.5 truncate">
                  {eng.id === 'kokoro' ? <Cpu className="w-3.5 h-3.5 text-sky-500" /> : <Server className="w-3.5 h-3.5 text-violet-500" />}
                  <span className="truncate">{eng.name}</span>
                </span>
                {eng.available ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-[rgb(var(--color-foreground-muted))]">{eng.tagline}</p>
              <div className="grid grid-cols-2 gap-1 text-[10px] pt-1 border-t border-[rgb(var(--color-border))]/60">
                <div><strong>Speed:</strong> {eng.latencyProfile.split(' ')[0]}</div>
                <div><strong>Hardware:</strong> {eng.hardwareRequirement.split(' ')[0]}</div>
                <div><strong>Cloning:</strong> {eng.supportsCloning ? 'Yes (Zero-shot)' : 'No (Preset)'}</div>
                <div><strong>License:</strong> {eng.license.split(' ')[0]}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Performance Benchmark Results */}
      {benchmark && (
        <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-emerald-500">
                Performance Recommendation: {benchmark.recommendedEngine === 'kokoro' ? 'Kokoro-82M (Bundled)' : 'VoiceStudio OSS'}
              </span>
              <p className="text-xs text-[rgb(var(--color-foreground))] mt-0.5">{benchmark.reason}</p>
            </div>
            <button
              type="button"
              onClick={() => persistConfig({ activeEngine: benchmark.recommendedEngine }, `Applied recommended engine: ${benchmark.recommendedEngine}`)}
              className="px-2.5 py-1 text-xs font-medium rounded-lg bg-emerald-500 text-white hover:bg-emerald-600"
            >
              Use Recommended
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {benchmark.results.map(r => (
              <div key={r.engine} className="p-2.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{r.engine === 'kokoro' ? 'Kokoro-82M' : 'VoiceStudio OSS'}</span>
                  <span className="font-mono text-[11px]">
                    {r.available && r.latencyMs !== null ? `${r.latencyMs} ms · ${(r.audioBytes / 1024).toFixed(1)} KB` : 'Offline'}
                  </span>
                </div>
                {r.error && <p className="text-[11px] text-[rgb(var(--color-foreground-muted))] mt-1">{r.error}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Side-by-Side Engine Settings */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Kokoro-82M Settings */}
        <div className="p-3.5 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[rgb(var(--color-foreground))]">Kokoro-82M Offline Voices</h4>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">Ready Offline</span>
          </div>
          <select
            value={config.kokoroVoiceId}
            onChange={e => void persistConfig({ kokoroVoiceId: e.target.value })}
            className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
          >
            {kokoroVoices.map(v => (
              <option key={v.voiceId} value={v.voiceId}>
                {v.name} ({v.accent})
              </option>
            ))}
          </select>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[rgb(var(--color-foreground-muted))]">Speech Speed: {config.speed.toFixed(2)}x</span>
            <input
              type="range"
              min="0.5"
              max="2.0"
              step="0.05"
              value={config.speed}
              onChange={e => setConfig(c => ({ ...c, speed: Number(e.target.value) }))}
              onMouseUp={() => void persistConfig({ speed: config.speed })}
              onTouchEnd={() => void persistConfig({ speed: config.speed })}
              className="w-36"
            />
          </div>
          <button
            type="button"
            onClick={() => handleSynthesizePreview('kokoro')}
            disabled={synthesizing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))]"
          >
            <Play className="w-3 h-3" />
            <span>Test Kokoro-82M</span>
          </button>
        </div>

        {/* Open-Source VoiceStudio Settings */}
        <div className="p-3.5 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[rgb(var(--color-foreground))]">VoiceStudio Open Source Server</h4>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full', vsOnline ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500')}>
              {vsOnline ? 'Connected' : 'Local Server Not Detected'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={config.voiceStudioUrl}
              onChange={e => setConfig(c => ({ ...c, voiceStudioUrl: e.target.value }))}
              onBlur={() => void persistConfig({ voiceStudioUrl: config.voiceStudioUrl })}
              placeholder="http://127.0.0.1:7860"
              className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
            />
            <select
              value={config.voiceStudioModel}
              onChange={e => void persistConfig({ voiceStudioModel: e.target.value })}
              className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
            >
              {vsModels.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <input
            type="text"
            value={config.voiceStudioVoicePrompt}
            onChange={e => setConfig(c => ({ ...c, voiceStudioVoicePrompt: e.target.value }))}
            onBlur={() => void persistConfig({ voiceStudioVoicePrompt: config.voiceStudioVoicePrompt })}
            placeholder="Voice Design prompt (e.g. Warm documentary narrator)"
            className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <input
                ref={refInputRef}
                type="file"
                accept=".wav,.mp3,.ogg,.m4a"
                className="hidden"
                onChange={e => void handleUploadReferenceAudio(e.target.files)}
              />
              <button
                type="button"
                onClick={() => refInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))]"
              >
                <Upload className="w-3 h-3" />
                <span>{config.referenceAudioName ? `Clone: ${config.referenceAudioName}` : 'Upload Voice Clone Sample'}</span>
              </button>
              {config.referenceAudioBase64 && (
                <button
                  type="button"
                  onClick={() => void persistConfig({ referenceAudioBase64: undefined, referenceAudioName: undefined })}
                  className="p-1 text-[rgb(var(--color-error))] hover:bg-[rgb(var(--color-error))]/10 rounded"
                  title="Remove clone sample"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (window as any).exco?.app?.openExternal?.('https://voicestudio.sh')}
                className="inline-flex items-center gap-1 text-[11px] text-[rgb(var(--color-primary))] hover:underline"
              >
                <span>voicestudio.sh</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handleSynthesizePreview('voicestudio')}
                disabled={synthesizing || !vsOnline}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-50"
              >
                <Play className="w-3 h-3" />
                <span>Test VoiceStudio</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Live Playground */}
      <div className="p-3.5 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[rgb(var(--color-foreground))] flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5 text-[rgb(var(--color-primary))]" />
            <span>Voice Playground</span>
          </span>
          {lastPlaybackInfo && (
            <span className="text-[11px] font-mono text-[rgb(var(--color-foreground-muted))]">
              {lastPlaybackInfo.source} · {lastPlaybackInfo.latencyMs}ms
            </span>
          )}
        </div>
        <textarea
          rows={2}
          value={sampleText}
          onChange={e => setSampleText(e.target.value)}
          className="w-full text-xs p-2 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleSynthesizePreview()}
            disabled={synthesizing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[rgb(var(--color-primary))] text-[rgb(var(--color-primary-foreground))] hover:bg-[rgb(var(--color-primary-hover))] disabled:opacity-60"
          >
            {synthesizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{synthesizing ? 'Synthesizing...' : `Synthesize with ${effectiveEngine === 'voicestudio' ? 'VoiceStudio' : 'Kokoro-82M'}`}</span>
          </button>
          {audioUrl && <audio src={audioUrl} controls autoPlay className="h-8 flex-1 max-w-md" />}
        </div>
      </div>
    </div>
  );
};
