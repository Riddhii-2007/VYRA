import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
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
const FLIGHT_EXIT_MS = 720;

interface FlightMetrics {
  fromLeft: number;
  fromTop: number;
  fromWidth: number;
  fromHeight: number;
  dx: number;
  dy: number;
  scaleX: number;
  scaleY: number;
}

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getVisualRect(el: HTMLElement): DOMRect {
  const svg = el.querySelector('svg');
  if (svg) {
    const svgRect = svg.getBoundingClientRect();
    if (svgRect.width > 0 && svgRect.height > 0) {
      return svgRect;
    }
  }
  return el.getBoundingClientRect();
}

function measureFlight(markEl: HTMLElement, targetEl: HTMLElement): FlightMetrics | null {
  const from = getVisualRect(markEl);
  const to = getVisualRect(targetEl);
  if (!from.width || !from.height || !to.width || !to.height) {
    return null;
  }
  const fromCenterX = from.left + from.width / 2;
  const fromCenterY = from.top + from.height / 2;
  const toCenterX = to.left + to.width / 2;
  const toCenterY = to.top + to.height / 2;
  return {
    fromLeft: from.left,
    fromTop: from.top,
    fromWidth: from.width,
    fromHeight: from.height,
    dx: toCenterX - fromCenterX,
    dy: toCenterY - fromCenterY,
    scaleX: to.width / from.width,
    scaleY: to.height / from.height,
  };
}

/**
 * Restrained architectural loader built around the engraved VYRA emblem
 * and a hairline progress rule. When exiting over the home hero, pins the
 * emblem to exact viewport coordinates and flies it via WAAPI straight onto
 * `[data-hero-logo-target]` so it lands on the exact pixel.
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
  const [fontsReady, setFontsReady] = useState(() => {
    if (variant !== 'screen' || typeof document === 'undefined' || !('fonts' in document)) {
      return true;
    }
    return document.fonts.status === 'loaded';
  });
  const [flight, setFlight] = useState<FlightMetrics | null>(null);
  const markRef = useRef<HTMLDivElement | null>(null);
  const exitedRef = useRef(false);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  useEffect(() => {
    if (variant !== 'screen' || fontsReady) {
      return;
    }
    let active = true;
    const finish = () => {
      if (active) {
        setFontsReady(true);
      }
    };
    const cap = window.setTimeout(finish, 150);
    void document.fonts.ready.then(finish, finish);
    return () => {
      active = false;
      window.clearTimeout(cap);
    };
  }, [variant, fontsReady]);

  useEffect(() => {
    if (variant !== 'screen' || minElapsed) {
      return;
    }
    const timer = window.setTimeout(() => {
      setMinElapsed(true);
    }, MIN_SCREEN_DRAW_MS);
    return () => window.clearTimeout(timer);
  }, [variant, minElapsed]);

  const exiting =
    variant === 'screen' && (dismissed || (isReady && minElapsed && fontsReady));

  const completeExit = () => {
    if (exitedRef.current) {
      return;
    }
    exitedRef.current = true;
    delete document.documentElement.dataset.vyraHeroDocking;
    onExitedRef.current?.();
  };

  // Compute exact shared-element FLIP coordinates from the live SVG rects
  useLayoutEffect(() => {
    if (!exiting || variant !== 'screen' || isReducedMotion()) {
      return;
    }
    const markEl = markRef.current;
    const targetEl = document.querySelector<HTMLElement>('[data-hero-logo-target="true"]');
    if (!markEl || !targetEl) {
      return;
    }
    const metrics = measureFlight(markEl, targetEl);
    if (!metrics) {
      return;
    }
    document.documentElement.dataset.vyraHeroDocking = 'true';
    setFlight(metrics);

    return () => {
      delete document.documentElement.dataset.vyraHeroDocking;
    };
  }, [exiting, variant]);

  // Drive exact pixel flight using WAAPI so it never cuts off short or hits calc() quirks
  useEffect(() => {
    if (!flight || !exiting || isReducedMotion()) {
      return;
    }
    const markEl = markRef.current;
    if (!markEl || typeof markEl.animate !== 'function') {
      const fallback = window.setTimeout(completeExit, FLIGHT_EXIT_MS);
      return () => window.clearTimeout(fallback);
    }

    const midScaleX = (1 + flight.scaleX) * 0.54;
    const midScaleY = (1 + flight.scaleY) * 0.54;
    const midX = flight.dx * 0.52;
    const midY = flight.dy * 0.52 - 14;

    const animation = markEl.animate(
      [
        {
          transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
        },
        {
          transform: `translate3d(${midX.toFixed(1)}px, ${midY.toFixed(1)}px, 0px) scale(${midScaleX.toFixed(4)}, ${midScaleY.toFixed(4)})`,
          offset: 0.45,
        },
        {
          transform: `translate3d(${flight.dx.toFixed(1)}px, ${flight.dy.toFixed(1)}px, 0px) scale(${flight.scaleX.toFixed(4)}, ${flight.scaleY.toFixed(4)})`,
        },
      ],
      {
        duration: FLIGHT_EXIT_MS,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    );

    const safety = window.setTimeout(completeExit, FLIGHT_EXIT_MS + 120);
    void animation.finished
      .then(() => {
        window.clearTimeout(safety);
        completeExit();
      })
      .catch(() => {
        window.clearTimeout(safety);
      });

    return () => {
      window.clearTimeout(safety);
      animation.cancel();
    };
  }, [flight, exiting]);

  // Fallback exit timer for non-flight exits (no hero target or reduced motion)
  useEffect(() => {
    if (!exiting) {
      return;
    }
    const hasHeroTarget = Boolean(
      document.querySelector('[data-hero-logo-target="true"]')
    );
    if (hasHeroTarget && !isReducedMotion()) {
      return;
    }
    const delay = isReducedMotion() ? 0 : EXIT_FADE_MS;
    const timer = window.setTimeout(completeExit, delay);
    return () => window.clearTimeout(timer);
  }, [exiting]);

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

  const fixedFlightStyle: CSSProperties | undefined = flight
    ? {
        position: 'fixed',
        left: `${flight.fromLeft.toFixed(1)}px`,
        top: `${flight.fromTop.toFixed(1)}px`,
        width: `${flight.fromWidth.toFixed(1)}px`,
        height: `${flight.fromHeight.toFixed(1)}px`,
        margin: 0,
        zIndex: 62,
      }
    : undefined;

  return (
    <div
      className={`vyra-loader-screen${exiting ? ' is-exiting' : ''}${
        flight ? ' is-flying' : ''
      }`}
      role="status"
      aria-live="polite"
      aria-label="Loading VYRA"
      onClick={() => setDismissed(true)}
    >
      <div className="vyra-loader-backdrop" aria-hidden="true" />
      <div className="vyra-loader-inner">
        {flight && (
          <div
            aria-hidden="true"
            style={{
              width: `${flight.fromWidth}px`,
              height: `${flight.fromHeight}px`,
              flexShrink: 0,
            }}
          />
        )}
        <div
          ref={markRef}
          className={`vyra-loader-mark-flight${flight ? ' is-docking' : ''}`}
          style={fixedFlightStyle}
        >
          <ButterflyMark width={96} height={74} mode="draw" />
        </div>
        <div className="vyra-loader-copy">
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
    </div>
  );
}
