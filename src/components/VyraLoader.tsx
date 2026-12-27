import { useEffect, useState } from 'react';
import { ButterflyMark } from './ButterflyLogo';

interface VyraLoaderProps {
  /** 'screen' shows the opening engraved preloader; 'inline' fits inside state panels. */
  variant?: 'screen' | 'inline';
  /** Screen mode: signals that the underlying scene/view has painted its first frame. */
  isReady?: boolean;
  /** Accessible status text shown calmly beneath the emblem. */
  label?: string;
  /** Optional skeleton line widths (in %) for inline panel loading states. */
  lines?: string[];
  /** Screen mode: fires once the fade-out finishes and the overlay can unmount. */
  onExited?: () => void;
}

const MIN_SCREEN_DRAW_MS = 950;
const EXIT_FADE_MS = 420;

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Restrained architectural loader built around the engraved VYRA emblem
 * and a hairline progress rule. Respects prefers-reduced-motion.
 */
export function VyraLoader({
  variant = 'inline',
  isReady = false,
  label,
  lines = ['65%', '90%', '50%'],
  onExited,
}: VyraLoaderProps) {
  const [minElapsed, setMinElapsed] = useState(
    () => variant !== 'screen' || isReducedMotion()
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (variant !== 'screen' || minElapsed) {
      return;
    }
    const timer = window.setTimeout(() => {
      setMinElapsed(true);
    }, MIN_SCREEN_DRAW_MS);
    return () => window.clearTimeout(timer);
  }, [variant, minElapsed]);

  const exiting = variant === 'screen' && (dismissed || (isReady && minElapsed));

  useEffect(() => {
    if (!exiting) {
      return;
    }
    const delay = isReducedMotion() ? 0 : EXIT_FADE_MS;
    const timer = window.setTimeout(() => {
      onExited?.();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [exiting, onExited]);

  useEffect(() => {
    if (variant !== 'screen') {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        setDismissed(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant]);

  if (variant === 'inline') {
    return (
      <div className="state-panel vyra-inline-loader mt-6" role="status" aria-live="polite">
        <div className="vyra-inline-loader-head">
          <ButterflyMark width={36} height={28} mode="loop" />
          <div className="vyra-inline-loader-meta">
            <p>{label ?? 'Loading local records.'}</p>
            <div className="vyra-hairline-track" aria-hidden="true">
              <div className="vyra-hairline-sweep" />
            </div>
          </div>
        </div>
        <div className="vyra-inline-loader-lines" aria-hidden="true">
          {lines.map((width, index) => (
            <div
              key={`${width}-${index}`}
              className="loading-line"
              style={{ width }}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`vyra-loader-screen${exiting ? ' is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Loading VYRA"
      onClick={() => setDismissed(true)}
    >
      <div className="vyra-loader-inner">
        <ButterflyMark width={96} height={74} mode="draw" />
        <span className="vyra-loader-wordmark">VYRA</span>
        <div className="vyra-loader-rule" aria-hidden="true">
          <div
            className={`vyra-loader-rule-fill${exiting ? ' is-complete' : ''}`}
          />
        </div>
        <p className="vyra-loader-label">
          {label ?? 'Preparing your private space on this device'}
        </p>
      </div>
    </div>
  );
}
