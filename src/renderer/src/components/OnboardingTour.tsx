import React, { useEffect, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';
import { cn } from '@shared/utils';

export const ONBOARDING_TOUR_STORAGE_KEY = 'exco:onboarding-tour-completed';

interface TourStep {
  id: string;
  selector?: string;
  title: string;
  description: string;
  placement?: 'right' | 'top' | 'bottom' | 'center';
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to EXCO',
    description: 'Your unified AI workspace for chat, coding, voice, and local tools. Take a quick 9-step tour.',
    placement: 'center',
  },
  {
    id: 'new-chat',
    selector: '[data-tour="new-chat"]',
    title: 'Start a New Chat',
    description: 'Create a fresh conversation anytime. Titles auto-name from your first message or folder.',
    placement: 'right',
  },
  {
    id: 'providers',
    selector: '[data-tour="nav-providers"]',
    title: 'AI Providers & Extract Models',
    description: 'Add OpenRouter, Ollama, OVH, or custom /v1 URLs. Click Extract Models to keep only working models.',
    placement: 'right',
  },
  {
    id: 'api-keys',
    selector: '[data-tour="nav-keys"]',
    title: 'API Keys & Validate All',
    description: 'Store API keys securely, edit them anytime, or click Validate All to check every key at once.',
    placement: 'right',
  },
  {
    id: 'skills',
    selector: '[data-tour="nav-skills"]',
    title: 'AI Skills (Popular & Custom)',
    description: 'Browse 800+ skills—including the Popular category—to guide how the AI designs, debugs, and builds.',
    placement: 'right',
  },
  {
    id: 'select-folder',
    selector: '[data-tour="select-folder"]',
    title: 'Attach Project Folders',
    description: 'Select any folder to view its file tree in the sidebar and let the agent edit files or run commands.',
    placement: 'top',
  },
  {
    id: 'model-selector',
    selector: '[data-tour="model-selector"]',
    title: 'Model Picker & Auto-Failover',
    description: 'Keep Auto on or pick a model. If any error occurs, EXCO automatically switches to a working model.',
    placement: 'top',
  },
  {
    id: 'live-voice',
    selector: '[data-tour="live-voice"]',
    title: 'Live Voice Chat',
    description: 'Talk hands-free in real time. Ending a voice session saves the transcript cleanly to your chat.',
    placement: 'top',
  },
  {
    id: 'composer',
    selector: '[data-tour="composer-input"]',
    title: 'Ready to Go',
    description: 'Type your prompt, attach files, or replay this tour anytime from the top bar.',
    placement: 'top',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function OnboardingTour() {
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);

  const completeTour = useCallback(() => {
    try {
      localStorage.setItem(ONBOARDING_TOUR_STORAGE_KEY, 'true');
    } catch {}
    setActive(false);
  }, []);

  useEffect(() => {
    const completed = localStorage.getItem(ONBOARDING_TOUR_STORAGE_KEY) === 'true';
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (!completed) {
      timer = setTimeout(() => {
        setStepIndex(0);
        setActive(true);
      }, 650);
    }

    const onStartTour = () => {
      setStepIndex(0);
      setActive(true);
    };
    window.addEventListener('exco:start-tour', onStartTour);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('exco:start-tour', onStartTour);
    };
  }, []);

  const currentStep = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (!active) return;
    if (!currentStep.selector) {
      setTargetRect(null);
      return;
    }
    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (!el) {
      setTargetRect(null);
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      setTargetRect(null);
      return;
    }
    const pad = 6;
    setTargetRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: r.width + pad * 2,
      height: r.height + pad * 2,
    });
  }, [active, currentStep]);

  useEffect(() => {
    if (!active) return;
    measureTarget();
    const raf = requestAnimationFrame(measureTarget);
    const timer = setTimeout(measureTarget, 180);
    window.addEventListener('resize', measureTarget);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener('resize', measureTarget);
    };
  }, [active, stepIndex, measureTarget]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        completeTour();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (stepIndex >= TOUR_STEPS.length - 1) completeTour();
        else setStepIndex(s => s + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIndex(s => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, stepIndex, completeTour]);

  if (!active) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  // Compute tooltip card coordinates safely within viewport
  const cardWidth = 330;
  const cardHeightEst = 175;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  let cardStyle: React.CSSProperties = {
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: `${cardWidth}px`,
  };

  if (targetRect && currentStep.placement !== 'center') {
    const gap = 14;
    let top = targetRect.top;
    let left = targetRect.left;

    if (currentStep.placement === 'right') {
      left = Math.min(vw - cardWidth - 16, targetRect.left + targetRect.width + gap);
      top = Math.min(vh - cardHeightEst - 16, Math.max(16, targetRect.top - 12));
    } else if (currentStep.placement === 'top') {
      top = Math.max(16, targetRect.top - cardHeightEst - gap);
      left = Math.min(vw - cardWidth - 16, Math.max(16, targetRect.left + targetRect.width / 2 - cardWidth / 2));
    } else {
      top = Math.min(vh - cardHeightEst - 16, targetRect.top + targetRect.height + gap);
      left = Math.min(vw - cardWidth - 16, Math.max(16, targetRect.left + targetRect.width / 2 - cardWidth / 2));
    }

    cardStyle = {
      top: `${top}px`,
      left: `${left}px`,
      width: `${cardWidth}px`,
    };
  }

  return (
    <div className="fixed inset-0 z-[9999] pointer-events-auto">
      {/* Dark backdrop when no element rect (center step) */}
      {!targetRect && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-[2px] transition-opacity duration-300"
          onClick={completeTour}
        />
      )}

      {/* Animated Spotlight Cutout Ring (darkens everything else via huge outer shadow) */}
      {targetRect && (
        <div
          className="fixed rounded-xl pointer-events-none border-2 border-[rgb(var(--color-primary))] ring-4 ring-[rgb(var(--color-primary))]/30"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow: '0 0 0 9999px rgba(4, 7, 15, 0.78)',
            transition: 'all 340ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      )}

      {/* Concise Step Card */}
      <div
        className="fixed z-10 rounded-2xl border border-[rgb(var(--color-border))] bg-[rgb(var(--color-surface))] text-[rgb(var(--color-foreground))] shadow-2xl p-4 space-y-3 animate-scale-in"
        style={{
          ...cardStyle,
          transition: 'top 320ms cubic-bezier(0.22, 1, 0.36, 1), left 320ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-[rgb(var(--color-primary))]/15 text-[rgb(var(--color-primary))] flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <div>
              <h4 className="text-sm font-semibold leading-tight">{currentStep.title}</h4>
              <span className="text-[10px] font-mono text-[rgb(var(--color-foreground-muted))]">
                Step {stepIndex + 1} of {TOUR_STEPS.length}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={completeTour}
            className="p-1 rounded-md text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))]"
            title="Close tour"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[rgb(var(--color-foreground-muted))]">
          {currentStep.description}
        </p>

        {/* Progress Dots */}
        <div className="flex items-center gap-1 pt-0.5">
          {TOUR_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIndex(idx)}
              aria-label={`Go to step ${idx + 1}`}
              className={cn(
                'h-1.5 rounded-full transition-all duration-300',
                idx === stepIndex
                  ? 'w-5 bg-[rgb(var(--color-primary))]'
                  : 'w-1.5 bg-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-foreground-muted))]'
              )}
            />
          ))}
        </div>

        {/* Navigation Buttons: Skip | Previous | Next */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[rgb(var(--color-border))]">
          <button
            type="button"
            onClick={completeTour}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[rgb(var(--color-foreground-muted))] hover:text-[rgb(var(--color-foreground))] hover:bg-[rgb(var(--color-surface-hover))] transition-colors"
          >
            Skip
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStepIndex(s => Math.max(0, s - 1))}
              disabled={isFirst}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[rgb(var(--color-border))] hover:bg-[rgb(var(--color-surface-hover))] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isLast) completeTour();
                else setStepIndex(s => s + 1);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[rgb(var(--color-primary))] hover:bg-[rgb(var(--color-primary-hover))] text-[rgb(var(--color-primary-foreground))] transition-colors"
            >
              <span>{isLast ? 'Finish' : 'Next'}</span>
              {!isLast && <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
