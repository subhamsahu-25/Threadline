import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Server, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { wakeNoticeEnabled } from '../lib/wake.js';

const IDLE_MS = 2 * 60 * 1000;

function useHealth(health) {
  const [ownHealth, setOwnHealth] = useState(null);

  useEffect(() => {
    if (health !== undefined) return undefined;
    let active = true;
    let timer;
    const check = async () => {
      try {
        const data = await api.get('/api/health');
        if (!active) return;
        setOwnHealth(data);
        if (data.status !== 'ok') timer = setTimeout(check, 5000);
      } catch {
        if (!active) return;
        setOwnHealth({ status: 'offline' });
        timer = setTimeout(check, 5000);
      }
    };
    check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [health]);

  return health !== undefined ? health : ownHealth;
}

export function ColdStartNotice({
  health,
  onDismiss,
  footnote,
  eyebrow = 'Before you continue',
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dismissRef = useRef(null);
  const liveHealth = useHealth(health);

  useEffect(() => {
    dismissRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onDismiss();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onDismiss]);

  const ready = liveHealth?.status === 'ok';
  const offline = liveHealth?.status === 'offline';

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-[#071c17]/70"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onDismiss();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="relative z-10 w-full max-w-[440px] animate-fade-up overflow-hidden border border-brand-700 border-t-4 border-t-brand-300 bg-brand-950"
      >
        <div className="relative p-6">
          <div className="flex items-start justify-between gap-4">
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[2px] border border-brand-600 text-brand-200">
              <Server className="h-5 w-5" aria-hidden="true" />
              <span className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping bg-brand-300 opacity-70" />
                <span className="relative inline-flex h-2.5 w-2.5 bg-brand-300" />
              </span>
            </span>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss wake-up notice"
              className="rounded-[2px] p-1.5 text-brand-300 transition hover:bg-brand-900 hover:text-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-300"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-5 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-brand-300">
            {eyebrow}
          </p>
          <h2
            id={titleId}
            className="mt-1.5 font-display text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-surface"
          >
            The server is waking up.
          </h2>
          <p id={descriptionId} className="mt-2.5 text-[13px] leading-6 text-brand-100">
            Threadline&apos;s API runs on Render&apos;s free tier. After a quiet spell the instance
            sleeps, so the first request can take{' '}
            <span className="font-semibold text-surface">30–60 seconds</span> to load and connect.
            The workspace responds normally once it does.
          </p>

          <div className="mt-5 flex items-center gap-2.5 rounded-[2px] border border-brand-800 bg-brand-900 px-3 py-2.5 text-[12px]">
            {ready ? (
              <>
                <Check className="h-4 w-4 shrink-0 text-brand-300" aria-hidden="true" />
                <span className="text-brand-100">API connected — you&apos;re ready to continue.</span>
              </>
            ) : (
              <>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-300" aria-hidden="true" />
                <span className="text-brand-100">
                  {offline
                    ? 'Still starting up — give it a few more seconds.'
                    : 'Contacting the API…'}
                </span>
              </>
            )}
          </div>

          <button
            ref={dismissRef}
            type="button"
            onClick={onDismiss}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-[2px] bg-surface px-4 py-2.5 text-[13px] font-semibold text-brand-950 transition hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-300"
          >
            {ready ? 'Continue' : "Got it — I'll wait"}
          </button>
          <p className="mt-3 text-center text-[10px] text-brand-300">
            {footnote || 'Shown when the server has been idle.'}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function IdleWakeNotice() {
  const enabled = wakeNoticeEnabled();
  const [open, setOpen] = useState(false);
  const timer = useRef(null);
  const lastActivity = useRef(0);
  const paused = useRef(false);

  const clear = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const schedule = useCallback(() => {
    clear();
    if (!enabled || paused.current) return;
    timer.current = setTimeout(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        schedule();
        return;
      }
      paused.current = true;
      setOpen(true);
    }, IDLE_MS);
  }, [clear, enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastActivity.current < 1000) return;
      lastActivity.current = now;
      schedule();
    };
    const onVisible = () => {
      if (!document.hidden) onActivity();
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];
    for (const event of events) window.addEventListener(event, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    schedule();
    return () => {
      for (const event of events) window.removeEventListener(event, onActivity);
      document.removeEventListener('visibilitychange', onVisible);
      clear();
    };
  }, [clear, enabled, schedule]);

  const dismiss = useCallback(() => {
    paused.current = false;
    setOpen(false);
    lastActivity.current = Date.now();
    schedule();
  }, [schedule]);

  if (!open) return null;
  return <ColdStartNotice onDismiss={dismiss} />;
}
