import type { SVGProps } from 'react';

export type ButterflyMarkMode = 'idle' | 'draw' | 'loop';

interface ButterflyMarkProps {
  width?: number;
  height?: number;
  mode?: ButterflyMarkMode;
  className?: string;
}

interface WingHalfProps {
  mirrored?: boolean;
}

export const BUTTERFLY_PATHS = {
  foreOuter:
    'M56 42 C46 28 28 14 9 11 C11 26 16 39 27 47 C36 53 46 54 55 53 Z',
  foreInner:
    'M54 43 C45 31 30 20 15 18 C18 29 24 38 33 44 C41 49 48 50 54 49 Z',
  foreVeinMain: 'M54 44 C42 34 29 24 14 16',
  foreVeinMid: 'M53 46 C41 40 28 33 17 29',
  foreVeinLow: 'M53 48 C43 46 33 43 24 41',
  foreVeinTop: 'M53 42 C46 31 36 21 26 15',
  hindOuter:
    'M55 55 C44 56 32 58 24 65 C28 73 36 80 46 82 C52 80 54 71 55 61 Z',
  hindInner:
    'M53 57 C44 58 35 61 29 66 C32 72 38 77 45 78 C49 76 52 69 53 62 Z',
  hindVein1: 'M53 58 C45 63 37 68 31 73',
  hindVein2: 'M53 61 C48 67 44 74 42 79',
  figureBody:
    'M60 32 C63.2 32 65.2 34.8 64.5 39.5 C63.8 45 62.6 49.5 62.8 54.5 C63.1 61 65.5 67 64.6 74 C63.8 79.5 61.6 84 60 88 C58.4 84 56.2 79.5 55.4 74 C54.5 67 56.9 61 57.2 54.5 C57.4 49.5 56.2 45 55.5 39.5 C54.8 34.8 56.8 32 60 32 Z',
  figureCollar: 'M57 35.5 Q60 39 63 35.5',
  head: { cx: 60, cy: 22.5, r: 5.3 },
  hindEye: { cx: 38, cy: 69.5, r: 2.2 },
} as const;

const FORE_OUTER_PATH = BUTTERFLY_PATHS.foreOuter;
const FORE_INNER_PATH = BUTTERFLY_PATHS.foreInner;
const FORE_VEIN_MAIN = BUTTERFLY_PATHS.foreVeinMain;
const FORE_VEIN_MID = BUTTERFLY_PATHS.foreVeinMid;
const FORE_VEIN_LOW = BUTTERFLY_PATHS.foreVeinLow;
const FORE_VEIN_TOP = BUTTERFLY_PATHS.foreVeinTop;

const HIND_OUTER_PATH = BUTTERFLY_PATHS.hindOuter;
const HIND_INNER_PATH = BUTTERFLY_PATHS.hindInner;
const HIND_VEIN_1 = BUTTERFLY_PATHS.hindVein1;
const HIND_VEIN_2 = BUTTERFLY_PATHS.hindVein2;

const FIGURE_BODY_PATH = BUTTERFLY_PATHS.figureBody;

function WingHalf({ mirrored = false }: WingHalfProps) {
  const groupProps: SVGProps<SVGGElement> = mirrored
    ? { transform: 'translate(120 0) scale(-1 1)' }
    : {};

  return (
    <g {...groupProps}>
      <g className="vyra-wing-hind">
        <path
          d={HIND_OUTER_PATH}
          className="vyra-wing-fill-soft vyra-draw-contour"
          pathLength={1}
        />
        <path
          d={HIND_INNER_PATH}
          className="vyra-wing-fill-hind"
        />
        <path
          d={HIND_VEIN_1}
          className="vyra-wing-vein vyra-draw-vein"
          pathLength={1}
        />
        <path
          d={HIND_VEIN_2}
          className="vyra-wing-vein vyra-draw-vein"
          pathLength={1}
        />
        <circle cx="38" cy="69.5" r="2.2" className="vyra-wing-eye" />
      </g>

      <g className="vyra-wing-fore">
        <path
          d={FORE_OUTER_PATH}
          className="vyra-wing-fill-base vyra-draw-contour"
          pathLength={1}
        />
        <path
          d={FORE_INNER_PATH}
          className="vyra-wing-fill-accent"
        />
        <path
          d={FORE_VEIN_TOP}
          className="vyra-wing-cut vyra-draw-vein"
          pathLength={1}
        />
        <path
          d={FORE_VEIN_MAIN}
          className="vyra-wing-cut vyra-draw-vein"
          pathLength={1}
        />
        <path
          d={FORE_VEIN_MID}
          className="vyra-wing-cut vyra-draw-vein"
          pathLength={1}
        />
        <path
          d={FORE_VEIN_LOW}
          className="vyra-wing-cut vyra-draw-vein"
          pathLength={1}
        />
        <path
          d={FORE_OUTER_PATH}
          className="vyra-wing-edge vyra-draw-contour"
          pathLength={1}
        />
      </g>
    </g>
  );
}

/**
 * Editorial engraved butterfly-person emblem using theme CSS variables
 * so dark and light modes share crisp print-inspired linework.
 */
export function ButterflyMark({
  width = 44,
  height = 37,
  mode = 'idle',
  className = '',
}: ButterflyMarkProps) {
  const modeClass =
    mode === 'draw'
      ? 'vyra-mark--draw'
      : mode === 'loop'
        ? 'vyra-mark--loop'
        : 'vyra-mark--idle';

  return (
    <svg
      className={`vyra-mark ${modeClass} ${className}`.trim()}
      width={width}
      height={height}
      viewBox="0 4 120 92"
      fill="none"
      aria-hidden="true"
    >
      <WingHalf />
      <WingHalf mirrored />
      <g className="vyra-figure">
        <path d={FIGURE_BODY_PATH} className="vyra-figure-body" />
        <path
          d="M57 35.5 Q60 39 63 35.5"
          className="vyra-figure-collar"
        />
        <circle cx="60" cy="22.5" r="5.3" className="vyra-figure-head" />
      </g>
    </svg>
  );
}

/**
 * VYRA editorial butterfly-person wordmark for the shared app header.
 */
export function ButterflyLogo() {
  return (
    <b className="logo">
      <ButterflyMark width={42} height={33} mode="idle" />
      <span className="logo-divider" aria-hidden="true" />
      <span className="logo-word">VYRA</span>
    </b>
  );
}
