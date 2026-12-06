import React, { useState, useEffect, useRef } from 'react';
import {
  Film,
  Sparkles,
  Play,
  RefreshCw,
  Download,
  FolderOpen,
  Trash2,
  Wand2,
  Volume2,
  Cpu,
  Cloud,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Edit2,
} from 'lucide-react';
import { cn } from '@shared/utils';

type AspectRatio = '16:9' | '9:16' | '1:1';
type VideoTier = 'draft' | 'standard' | 'max';

interface ShotSpec {
  id: string;
  index: number;
  title: string;
  visualPrompt: string;
  cameraMotion: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'tilt-up' | 'static';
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
}

interface VideoProject {
  id: string;
  title: string;
  prompt: string;
  style: string;
  aspectRatio: AspectRatio;
  tier: VideoTier;
  backend: string;
  comfyUrl: string;
  voiceId: string;
  includeVoiceover: boolean;
  includeCaptions: boolean;
  llmModelUsed?: string;
  bible: {
    visualTheme: string;
    colorPalette: string[];
    cameraLanguage: string;
    characters: string;
  };
  shots: ShotSpec[];
  exportedVideoPath?: string;
  exportedMime?: string;
  createdAt: number;
  updatedAt: number;
  status: string;
}

interface BackendDescriptor {
  id: string;
  name: string;
  kind: 'local-gpu' | 'cloud-byok' | 'builtin';
  available: boolean;
  supportsImage: boolean;
  supportsVideo: boolean;
  detail: string;
  models: string[];
}

interface VideoStudioSectionProps {
  showNotice: (type: 'success' | 'error', text: string) => void;
}

const STYLE_OPTIONS = [
  { id: 'cinematic', label: 'Cinematic Film' },
  { id: 'cyberpunk', label: 'Cyberpunk Neon' },
  { id: 'anime', label: 'Anime Studio' },
  { id: 'product-ad', label: 'Product Commercial' },
  { id: 'documentary', label: 'Documentary' },
  { id: 'minimal', label: 'Minimal Editorial' },
];

const QUICK_IDEAS = [
  {
    label: 'Product Ad',
    style: 'product-ad',
    prompt: 'A sleek titanium AI hardware desk companion awakening in warm studio light with floating holographic analytics.',
  },
  {
    label: 'Cyberpunk Short',
    style: 'cyberpunk',
    prompt: 'A lone courier speeding on an electric bike through neon rain toward an orbital elevator tower at midnight.',
  },
  {
    label: 'Anime Trailer',
    style: 'anime',
    prompt: 'An inventor standing on a wind-swept skyship deck watching floating brass lanterns rise above the clouds at sunrise.',
  },
];

const VOICE_OPTIONS = [
  { id: 'af_heart', label: 'Ava / Heart (Warm Female)' },
  { id: 'af_bella', label: 'Bella (Expressive Female)' },
  { id: 'am_adam', label: 'Adam (Deep Narrator Male)' },
  { id: 'am_michael', label: 'Michael (Studio Male)' },
];

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode shot frame'));
    img.src = src;
  });
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode video blob'));
    reader.readAsDataURL(blob);
  });
}

function drawRoundedCaption(ctx: CanvasRenderingContext2D, text: string, width: number, height: number): void {
  if (!text.trim()) return;
  ctx.save();
  const fontSize = Math.max(18, Math.round(width * 0.023));
  ctx.font = `600 ${fontSize}px system-ui, "Segoe UI", sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = 24;
  const boxW = Math.min(width - 64, metrics.width + padX * 2);
  const boxH = fontSize + 24;
  const x = (width - boxW) / 2;
  const y = height - boxH - Math.round(height * 0.06);

  ctx.fillStyle = 'rgba(8, 12, 24, 0.78)';
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, y + boxH / 2 + 1, boxW - padX);
  ctx.restore();
}

export const VideoStudioSection: React.FC<VideoStudioSectionProps> = ({ showNotice }) => {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('cinematic');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [tier, setTier] = useState<VideoTier>('draft');
  const [backend, setBackend] = useState<string>('auto');
  const [comfyUrl, setComfyUrl] = useState('http://127.0.0.1:8188');
  const [voiceId, setVoiceId] = useState('af_heart');
  const [includeVoiceover, setIncludeVoiceover] = useState(true);
  const [includeCaptions, setIncludeCaptions] = useState(true);

  const [backends, setBackends] = useState<BackendDescriptor[]>([]);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  const [recommendedBackend, setRecommendedBackend] = useState('builtin-cinema');
  const [scanningBackends, setScanningBackends] = useState(false);

  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [activeProject, setActiveProject] = useState<VideoProject | null>(null);
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [shotDraft, setShotDraft] = useState({ visualPrompt: '', narration: '', caption: '', durationSec: 4 });

  const [pipelineStage, setPipelineStage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renderingShotId, setRenderingShotId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const refreshBackends = async (targetUrl?: string) => {
    setScanningBackends(true);
    try {
      const res = await (window as any).exco?.video?.detectBackends?.(targetUrl || comfyUrl);
      if (res) {
        setBackends(Array.isArray(res.backends) ? res.backends : []);
        setFfmpegAvailable(Boolean(res.ffmpegAvailable));
        setRecommendedBackend(res.recommendedBackend || 'builtin-cinema');
      }
    } catch {
    } finally {
      setScanningBackends(false);
    }
  };

  const refreshProjects = async () => {
    try {
      const list = await (window as any).exco?.video?.listProjects?.();
      if (Array.isArray(list)) {
        setProjects(list);
      }
    } catch {}
  };

  useEffect(() => {
    void refreshBackends();
    void refreshProjects();
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const setPlayablePreviewBlob = (blob: Blob) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const nextUrl = URL.createObjectURL(blob);
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  };

  const assembleAndExportProject = async (project: VideoProject): Promise<VideoProject> => {
    const readyShots = project.shots.filter(s => Boolean(s.stillDataUrl));
    if (readyShots.length === 0) {
      throw new Error('Render at least one shot before assembling video.');
    }

    setPipelineStage('Loading frames and voiceover tracks...');
    const width = project.aspectRatio === '9:16' ? 720 : project.aspectRatio === '1:1' ? 1024 : 1280;
    const height = project.aspectRatio === '9:16' ? 1280 : project.aspectRatio === '1:1' ? 1024 : 720;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();

    const prepared: Array<{
      shot: ShotSpec;
      img: HTMLImageElement;
      audioBuf: AudioBuffer | null;
      durationSec: number;
    }> = [];

    for (const shot of readyShots) {
      const img = await loadImageElement(shot.stillDataUrl!);
      let audioBuf: AudioBuffer | null = null;
      if (shot.audioBase64) {
        try {
          const ab = base64ToArrayBuffer(shot.audioBase64);
          audioBuf = await audioCtx.decodeAudioData(ab);
        } catch {}
      }
      const durationSec = Math.max(shot.durationSec || 4, audioBuf ? audioBuf.duration + 0.35 : 0);
      prepared.push({ shot, img, audioBuf, durationSec });
    }

    const canvasStream = canvas.captureStream(24);
    const hasAudio = prepared.some(p => Boolean(p.audioBuf));
    const combinedStream = hasAudio
      ? new MediaStream([...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()])
      : canvasStream;

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';

    const recorder = new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 3_500_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    });

    recorder.start(200);

    try {
      for (let idx = 0; idx < prepared.length; idx++) {
        const { shot, img, audioBuf, durationSec } = prepared[idx];
        setPipelineStage(`Recording shot ${idx + 1}/${prepared.length}: ${shot.title}...`);

        if (audioBuf) {
          const src = audioCtx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(dest);
          src.start();
        }

        const fps = 24;
        const totalFrames = Math.max(24, Math.round(durationSec * fps));
        const frameInterval = 1000 / fps;

        for (let f = 0; f < totalFrames; f++) {
          const t = f / Math.max(1, totalFrames - 1);
          const frameStart = performance.now();

          ctx.fillStyle = '#050814';
          ctx.fillRect(0, 0, width, height);

          let scale = 1.06;
          let tx = 0;
          let ty = 0;
          if (shot.cameraMotion === 'zoom-in') scale = 1.0 + 0.14 * t;
          else if (shot.cameraMotion === 'zoom-out') scale = 1.14 - 0.14 * t;
          else if (shot.cameraMotion === 'pan-left') {
            scale = 1.12;
            tx = width * 0.04 * (1 - 2 * t);
          } else if (shot.cameraMotion === 'pan-right') {
            scale = 1.12;
            tx = width * 0.04 * (2 * t - 1);
          } else if (shot.cameraMotion === 'tilt-up') {
            scale = 1.12;
            ty = height * 0.04 * (1 - 2 * t);
          }

          ctx.save();
          const alpha = f < 8 ? f / 8 : f > totalFrames - 8 ? (totalFrames - f) / 8 : 1;
          ctx.globalAlpha = Math.max(0.08, Math.min(1, alpha));
          ctx.translate(width / 2 + tx, height / 2 + ty);
          ctx.scale(scale, scale);
          ctx.drawImage(img, -width / 2, -height / 2, width, height);
          ctx.restore();

          if (project.includeCaptions) {
            drawRoundedCaption(ctx, shot.caption || shot.narration, width, height);
          }

          const elapsed = performance.now() - frameStart;
          const wait = Math.max(10, frameInterval - elapsed);
          await new Promise(r => setTimeout(r, wait));
        }
      }
    } finally {
      recorder.stop();
      await audioCtx.close().catch(() => {});
    }

    const blob = await donePromise;
    setPlayablePreviewBlob(blob);

    setPipelineStage(ffmpegAvailable ? 'Encoding final MP4 via FFmpeg...' : 'Saving final WebM video...');
    const base64Data = await blobToBase64(blob);
    const saved = await (window as any).exco?.video?.saveExport?.({
      projectId: project.id,
      base64Data,
      extension: ffmpegAvailable ? 'mp4' : 'webm',
    });

    const refreshed = await (window as any).exco?.video?.getProject?.(project.id);
    const finalProj = refreshed || { ...project, exportedVideoPath: saved?.exportedPath, status: 'exported' };
    setActiveProject(finalProj);
    await refreshProjects();
    return finalProj;
  };

  const handleAutoCreateVideo = async () => {
    if (!prompt.trim()) {
      showNotice('error', 'Describe the video idea you want EXCO + OpenHiggsfield to direct.');
      return;
    }
    setBusy(true);
    setPreviewUrl(null);
    try {
      setPipelineStage('AI Director creating Story Bible & Shot Plan...');
      const planned: VideoProject = await (window as any).exco.video.createPlan({
        prompt: prompt.trim(),
        style,
        aspectRatio,
        tier,
        backend,
        comfyUrl,
        voiceId,
        includeVoiceover,
        includeCaptions,
      });
      setActiveProject(planned);
      await refreshProjects();

      let latest = planned;
      for (let i = 0; i < planned.shots.length; i++) {
        const shot = planned.shots[i];
        setRenderingShotId(shot.id);
        setPipelineStage(`Rendering shot ${i + 1}/${planned.shots.length} (${shot.title})...`);
        latest = await (window as any).exco.video.renderShot({
          projectId: latest.id,
          shotId: shot.id,
          backend,
          includeVoiceover,
          voiceId,
        });
        setActiveProject(latest);
      }
      setRenderingShotId(null);

      const finalProject = await assembleAndExportProject(latest);
      showNotice('success', `Video created & exported: "${finalProject.title}"`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Automatic video production failed.');
    } finally {
      setRenderingShotId(null);
      setPipelineStage(null);
      setBusy(false);
    }
  };

  const handleRegenerateShot = async (shotId: string) => {
    if (!activeProject || busy) return;
    setRenderingShotId(shotId);
    try {
      const updated = await (window as any).exco.video.renderShot({
        projectId: activeProject.id,
        shotId,
        backend,
        includeVoiceover,
        voiceId,
      });
      setActiveProject(updated);
      await refreshProjects();
      showNotice('success', `Re-rendered ${shotId}. Click "Assemble & Export" to update final video.`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to regenerate shot.');
    } finally {
      setRenderingShotId(null);
    }
  };

  const handleAssembleOnly = async () => {
    if (!activeProject || busy) return;
    setBusy(true);
    try {
      await assembleAndExportProject(activeProject);
      showNotice('success', `Exported updated video for "${activeProject.title}".`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Video assembly failed.');
    } finally {
      setPipelineStage(null);
      setBusy(false);
    }
  };

  const handleSaveShotEdit = async (shotId: string) => {
    if (!activeProject) return;
    try {
      const updated = await (window as any).exco.video.updateShot({
        projectId: activeProject.id,
        shotId,
        patch: shotDraft,
      });
      setActiveProject(updated);
      setEditingShotId(null);
      await refreshProjects();
      showNotice('success', 'Saved shot prompt & narration.');
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to save shot edits.');
    }
  };

  const handleDeleteProject = async (id: string) => {
    await (window as any).exco.video.deleteProject(id);
    if (activeProject?.id === id) {
      setActiveProject(null);
      setPreviewUrl(null);
    }
    await refreshProjects();
  };

  const handleDownloadPreview = () => {
    if (!previewUrl || !activeProject) return;
    const a = document.createElement('a');
    a.href = previewUrl;
    a.download = `${activeProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || activeProject.id}.webm`;
    a.click();
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-[rgb(var(--color-foreground))] flex items-center gap-1.5">
              <Film className="w-4 h-4 text-[rgb(var(--color-primary))]" />
              <span>OpenHiggsfield Video Studio</span>
            </h3>
            <span className="badge badge-success text-xs whitespace-nowrap">
              Auto Engine: {recommendedBackend}
            </span>
          </div>
          <p className="text-xs text-[rgb(var(--color-foreground-muted))]">
            One-prompt AI Director (`video-director` + 37 OpenHiggsfield skills) · Cloud BYOK, Local ComfyUI GPU, or Offline Kokoro Cinema.
          </p>
        </div>

        <button
          type="button"
          onClick={() => refreshBackends()}
          disabled={scanningBackends}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', scanningBackends && 'animate-spin')} />
          <span>Scan Engines</span>
        </button>
      </div>

      {/* Live Backends Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {backends
          .filter(b => b.available || ['comfyui', 'fal', 'higgsfield', 'builtin-cinema'].includes(b.id))
          .slice(0, 4)
          .map(b => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBackend(b.id)}
              className={cn(
                'p-2.5 rounded-lg border text-left transition-colors',
                backend === b.id
                  ? 'border-[rgb(var(--color-primary))] bg-[rgb(var(--color-primary))]/10'
                  : 'border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] hover:bg-[rgb(var(--color-surface-hover))]'
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-[rgb(var(--color-foreground))] truncate">{b.name}</span>
                {b.available ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-[rgb(var(--color-foreground-muted))] flex-shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-[rgb(var(--color-foreground-muted))] truncate mt-0.5">{b.detail}</p>
            </button>
          ))}
      </div>

      {/* Prompt Composer Bar (OpenHiggsfield Studio Style) */}
      <div className="p-3.5 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-[rgb(var(--color-foreground))]">Prompt Director</span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {QUICK_IDEAS.map(idea => (
              <button
                key={idea.label}
                type="button"
                onClick={() => {
                  setPrompt(idea.prompt);
                  setStyle(idea.style);
                }}
                className="px-2 py-0.5 rounded-full text-[11px] border border-[rgb(var(--color-border))] text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]"
              >
                + {idea.label}
              </button>
            ))}
          </div>
        </div>

        <textarea
          rows={3}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="Describe your video scene, story, or product spot in one sentence..."
          className="w-full text-xs p-2.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))] text-[rgb(var(--color-foreground))]"
        />

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          <select value={style} onChange={e => setStyle(e.target.value)} className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]">
            {STYLE_OPTIONS.map(opt => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>

          <select value={aspectRatio} onChange={e => setAspectRatio(e.target.value as AspectRatio)} className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]">
            <option value="16:9">16:9 Landscape</option>
            <option value="9:16">9:16 Vertical</option>
            <option value="1:1">1:1 Square</option>
          </select>

          <select value={tier} onChange={e => setTier(e.target.value as VideoTier)} className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]">
            <option value="draft">Draft (3 Shots)</option>
            <option value="standard">Standard (5 Shots)</option>
            <option value="max">Max (7 Shots)</option>
          </select>

          <select value={backend} onChange={e => setBackend(e.target.value)} className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]">
            <option value="auto">Auto Hybrid ({recommendedBackend})</option>
            {backends.map(b => (
              <option key={b.id} value={b.id} disabled={!b.available}>
                {b.name} {!b.available ? '(Unavailable)' : ''}
              </option>
            ))}
          </select>

          <select value={voiceId} onChange={e => setVoiceId(e.target.value)} className="text-xs px-2 py-1.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]">
            {VOICE_OPTIONS.map(v => (
              <option key={v.id} value={v.id}>{v.label}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-4 flex-wrap text-xs text-[rgb(var(--color-foreground))]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={includeVoiceover} onChange={e => setIncludeVoiceover(e.target.checked)} />
              <span>Kokoro Voiceover</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={includeCaptions} onChange={e => setIncludeCaptions(e.target.checked)} />
              <span>Burn-In Captions</span>
            </label>
            <div className="inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[rgb(var(--color-foreground-muted))]" />
              <input
                type="text"
                value={comfyUrl}
                onChange={e => setComfyUrl(e.target.value)}
                onBlur={() => refreshBackends(comfyUrl)}
                className="w-40 text-[11px] px-2 py-1 rounded border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))]"
                title="Local ComfyUI endpoint URL"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleAutoCreateVideo}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[rgb(var(--color-primary))] text-[rgb(var(--color-primary-foreground))] hover:bg-[rgb(var(--color-primary-hover))] disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{busy ? 'Producing Video...' : 'Auto-Create Video'}</span>
          </button>
        </div>

        {pipelineStage && (
          <div className="flex items-center gap-2 text-xs px-3 py-2 rounded-lg bg-[rgb(var(--color-primary))]/10 border border-[rgb(var(--color-primary))]/25 text-[rgb(var(--color-foreground))]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[rgb(var(--color-primary))]" />
            <span>{pipelineStage}</span>
          </div>
        )}
      </div>

      {/* Active Production Manifest + Inline Video Player */}
      {activeProject && (
        <div className="p-3.5 rounded-xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[rgb(var(--color-foreground))]">{activeProject.title}</h4>
              <p className="text-[11px] text-[rgb(var(--color-foreground-muted))]">
                {activeProject.bible.visualTheme} · {activeProject.shots.length} shots
                {activeProject.llmModelUsed ? ` · Directed by ${activeProject.llmModelUsed}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleAssembleOnly}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))]"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Assemble & Export {ffmpegAvailable ? 'MP4' : 'WebM'}</span>
              </button>
              {previewUrl && (
                <button
                  type="button"
                  onClick={handleDownloadPreview}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              )}
              {activeProject.exportedVideoPath && (
                <button
                  type="button"
                  onClick={() => (window as any).exco?.video?.revealExport?.(activeProject.exportedVideoPath)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))]"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open File</span>
                </button>
              )}
            </div>
          </div>

          {previewUrl && (
            <div className="rounded-lg overflow-hidden border border-[rgb(var(--color-border))] bg-black">
              <video src={previewUrl} controls className="w-full max-h-80 mx-auto" />
            </div>
          )}

          {/* Shots Timeline */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeProject.shots.map(shot => {
              const isEditing = editingShotId === shot.id;
              const isRendering = renderingShotId === shot.id;
              return (
                <div
                  key={shot.id}
                  className="p-2.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-background))] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-[rgb(var(--color-primary))]/15 text-[10px] font-semibold">
                        #{shot.index}
                      </span>
                      <span className="text-xs font-semibold truncate">{shot.title}</span>
                      <span className="text-[10px] text-[rgb(var(--color-foreground-muted))]">
                        {shot.durationSec}s · {shot.cameraMotion}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {shot.backendUsed && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-500">
                          {shot.backendUsed}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingShotId(null);
                          } else {
                            setEditingShotId(shot.id);
                            setShotDraft({
                              visualPrompt: shot.visualPrompt,
                              narration: shot.narration,
                              caption: shot.caption,
                              durationSec: shot.durationSec,
                            });
                          }
                        }}
                        className="p-1 rounded hover:bg-[rgb(var(--color-surface-hover))]"
                        title="Edit shot prompt & voiceover"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRegenerateShot(shot.id)}
                        disabled={isRendering || busy}
                        className="p-1 rounded hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-50"
                        title="Regenerate shot frame & audio"
                      >
                        <RefreshCw className={cn('w-3 h-3', isRendering && 'animate-spin')} />
                      </button>
                    </div>
                  </div>

                  {shot.stillDataUrl ? (
                    <img
                      src={shot.stillDataUrl}
                      alt={shot.title}
                      className="w-full h-36 object-cover rounded border border-[rgb(var(--color-border))]"
                    />
                  ) : (
                    <div className="w-full h-36 rounded border border-dashed border-[rgb(var(--color-border))] flex items-center justify-center text-xs text-[rgb(var(--color-foreground-muted))]">
                      {isRendering ? 'Rendering frame...' : 'Pending still render'}
                    </div>
                  )}

                  {isEditing ? (
                    <div className="space-y-1.5">
                      <textarea
                        rows={2}
                        value={shotDraft.visualPrompt}
                        onChange={e => setShotDraft(d => ({ ...d, visualPrompt: e.target.value }))}
                        className="w-full text-[11px] p-1.5 rounded border border-[rgb(var(--color-border))]"
                      />
                      <input
                        type="text"
                        value={shotDraft.narration}
                        onChange={e => setShotDraft(d => ({ ...d, narration: e.target.value }))}
                        placeholder="Voiceover narration..."
                        className="w-full text-[11px] p-1.5 rounded border border-[rgb(var(--color-border))]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveShotEdit(shot.id)}
                          className="px-2 py-1 text-[11px] rounded bg-[rgb(var(--color-primary))] text-[rgb(var(--color-primary-foreground))]"
                        >
                          Save Shot
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-[11px] text-[rgb(var(--color-foreground-muted))] line-clamp-2">
                        {shot.visualPrompt}
                      </p>
                      {shot.narration && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[rgb(var(--color-foreground))]">
                          <Volume2 className="w-3 h-3 text-[rgb(var(--color-primary))] flex-shrink-0" />
                          <span className="truncate">{shot.narration}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Video Gallery History */}
      {projects.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-[rgb(var(--color-foreground))]">Saved Productions ({projects.length})</h4>
          <div className="space-y-1.5">
            {projects.map(proj => (
              <div
                key={proj.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveProject(proj);
                    setPreviewUrl(null);
                  }}
                  className="text-left min-w-0 flex-1"
                >
                  <p className="text-xs font-semibold text-[rgb(var(--color-foreground))] truncate">{proj.title}</p>
                  <p className="text-[11px] text-[rgb(var(--color-foreground-muted))] truncate">
                    {proj.style} · {proj.aspectRatio} · {proj.shots.length} shots · {proj.status}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteProject(proj.id)}
                  className="p-1.5 rounded text-[rgb(var(--color-error))] hover:bg-[rgb(var(--color-error))]/10"
                  title="Delete project"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
