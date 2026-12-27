import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { User } from 'firebase/auth';
import * as THREE from 'three';
import {
  BUTTERFLY_PATHS,
  ButterflyLogo,
  ButterflyMark,
} from '../components/ButterflyLogo';
import { getIntroMessages } from '../data/introMessages';
import { ProfileMenu } from '../auth/ProfileMenu';

interface IntroScreenProps {
  isLight: boolean;
  isAuthenticated: boolean;
  switchRef: RefObject<HTMLButtonElement | null>;
  onToggleClick: () => void;
  onSkipToInbox: () => void;
  onOpenAuth: (mode: 'sign-in' | 'sign-up') => void;
  user: User | null;
  onSignOut: () => Promise<void>;
  onReady?: () => void;
}

const SH: Array<Array<[string, number]>> = [
  [['M25 55H175V150H25ZM25 55L100 112L175 55', 0]],
  [
    ['M35 30H165V170H35ZM65 152C65 108 135 108 135 152', 0],
    ['M78 82a22 22 0 1 0 44 0a22 22 0 1 0 -44 0Z', 1],
  ],
  [
    [
      'M70 125V55a10 10 0 0 1 20 0V98V40a10 10 0 0 1 20 0V98V48a10 10 0 0 1 20 0V102V70a10 10 0 0 1 20 0V130C150 162 130 180 105 180C80 180 65 162 42 122C36 108 54 102 70 125',
      0,
    ],
  ],
  [
    [
      'M62 18H138V182H62ZM90 165H110M85 72C85 50 118 50 118 74C118 92 100 92 100 110',
      0,
    ],
    ['M93 133a7 7 0 1 0 14 0a7 7 0 1 0 -14 0Z', 1],
  ],
  [['M25 40H95L78 85L108 108L85 160H25ZM120 40H175V160H110L132 105L103 83Z', 0]],
  [
    [
      'M55 92H145V175H55ZM72 92V58a28 28 0 0 1 56 -6M102 108L90 132L112 142L98 165',
      0,
    ],
  ],
  [
    ['M80 80H120V120H80ZM80 80L45 45M120 80L155 45M80 120L45 155M120 120L155 155', 0],
    [
      'M23 38a15 15 0 1 0 30 0a15 15 0 1 0 -30 0ZM147 38a15 15 0 1 0 30 0a15 15 0 1 0 -30 0ZM23 162a15 15 0 1 0 30 0a15 15 0 1 0 -30 0ZM147 162a15 15 0 1 0 30 0a15 15 0 1 0 -30 0Z',
      1,
    ],
  ],
  [
    [
      'M25 95L100 30L175 95M45 82V178H155V82M100 162C72 128 72 120 72 114a28 28 0 0 1 56 0C128 120 128 128 100 162Z',
      0,
    ],
    ['M91 113a9 9 0 1 0 18 0a9 9 0 1 0 -18 0Z', 1],
  ],
  [
    [
      'M42 40a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM42 85a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM42 130a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM87 40a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM87 85a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM87 130a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM132 40a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM132 85a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM132 130a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM87 175a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z',
      1,
    ],
  ],
  [
    ['M12 100C55 42 145 42 188 100C145 158 55 158 12 100Z', 0],
    ['M75 100a25 25 0 1 0 50 0a25 25 0 1 0 -50 0Z', 1],
  ],
  [
    ['M35 35H165V155H35ZM35 98H165M100 35V98', 0],
    [
      'M50 170a15 15 0 1 0 30 0a15 15 0 1 0 -30 0ZM120 170a15 15 0 1 0 30 0a15 15 0 1 0 -30 0Z',
      1,
    ],
  ],
  [
    ['M100 105V38M100 105L40 162M100 105L160 162', 0],
    [
      'M80 34a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM18 164a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM142 164a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM89 105a11 11 0 1 0 22 0a11 11 0 1 0 -22 0Z',
      1,
    ],
  ],
  [['M12 78H58V124H12ZM77 78H123V124H77ZM142 78H188V124H142Z', 0]],
];

function drawButterflyTexture(canvas: HTMLCanvasElement, light: boolean) {
  const x = canvas.getContext('2d');
  if (!x || typeof Path2D === 'undefined') {
    return;
  }
  const size = canvas.width;
  x.clearRect(0, 0, size, size);

  const cyan = light ? '#00575E' : '#00FFFF';
  const wingBase = light
    ? 'rgba(0, 87, 94, 0.14)'
    : 'rgba(7, 46, 48, 0.88)';
  const wingAccent = light
    ? 'rgba(0, 87, 94, 0.78)'
    : 'rgba(0, 232, 232, 0.82)';
  const wingSoft = light
    ? 'rgba(0, 87, 94, 0.1)'
    : 'rgba(7, 42, 44, 0.82)';
  const wingHind = light
    ? 'rgba(0, 87, 94, 0.34)'
    : 'rgba(0, 210, 210, 0.38)';
  const cut = light ? '#BFD3D3' : '#020A0A';
  const figure = light ? '#082526' : '#F0FFFF';

  // Map 120x100 logo viewBox cleanly into the 1024x1024 texture
  const scale = (size / 120) * 0.94;
  const offsetX = (size - 120 * scale) / 2;
  const offsetY = (size - 100 * scale) / 2;

  x.save();
  x.translate(offsetX, offsetY);
  x.scale(scale, scale);
  x.lineJoin = 'round';
  x.lineCap = 'round';

  for (const m of [0, 1]) {
    x.save();
    if (m) {
      x.translate(120, 0);
      x.scale(-1, 1);
    }

    // Hindwing
    x.save();
    x.shadowColor = light ? 'transparent' : cyan;
    x.shadowBlur = light ? 0 : 22;
    x.fillStyle = wingSoft;
    x.fill(new Path2D(BUTTERFLY_PATHS.hindOuter));
    x.restore();

    x.strokeStyle = cyan;
    x.lineWidth = 1.25;
    x.stroke(new Path2D(BUTTERFLY_PATHS.hindOuter));

    x.fillStyle = wingHind;
    x.fill(new Path2D(BUTTERFLY_PATHS.hindInner));

    x.strokeStyle = cyan;
    x.lineWidth = 0.95;
    x.globalAlpha = 0.78;
    x.stroke(new Path2D(BUTTERFLY_PATHS.hindVein1));
    x.stroke(new Path2D(BUTTERFLY_PATHS.hindVein2));
    x.globalAlpha = 1;

    x.beginPath();
    x.arc(
      BUTTERFLY_PATHS.hindEye.cx,
      BUTTERFLY_PATHS.hindEye.cy,
      BUTTERFLY_PATHS.hindEye.r,
      0,
      Math.PI * 2
    );
    x.fillStyle = cut;
    x.fill();
    x.strokeStyle = cyan;
    x.lineWidth = 0.85;
    x.stroke();

    // Forewing
    x.save();
    x.shadowColor = light ? 'transparent' : cyan;
    x.shadowBlur = light ? 0 : 28;
    x.fillStyle = wingBase;
    x.fill(new Path2D(BUTTERFLY_PATHS.foreOuter));
    x.restore();

    x.fillStyle = wingAccent;
    x.fill(new Path2D(BUTTERFLY_PATHS.foreInner));

    x.strokeStyle = cut;
    x.lineWidth = 1.15;
    x.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinTop));
    x.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMain));
    x.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMid));
    x.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinLow));

    x.strokeStyle = cyan;
    x.lineWidth = 1.35;
    x.stroke(new Path2D(BUTTERFLY_PATHS.foreOuter));

    x.restore();
  }

  // Central sculpted human figure
  x.save();
  x.shadowColor = light ? 'transparent' : '#F0FFFF';
  x.shadowBlur = light ? 0 : 20;
  x.fillStyle = figure;
  x.fill(new Path2D(BUTTERFLY_PATHS.figureBody));
  x.beginPath();
  x.arc(
    BUTTERFLY_PATHS.head.cx,
    BUTTERFLY_PATHS.head.cy,
    BUTTERFLY_PATHS.head.r,
    0,
    Math.PI * 2
  );
  x.fill();
  x.restore();

  x.strokeStyle = cut;
  x.lineWidth = 1.2;
  x.stroke(new Path2D(BUTTERFLY_PATHS.figureCollar));

  x.restore();
}

function sampleButterflyParticles(): Array<[number, number, boolean]> {
  const c = document.createElement('canvas');
  c.width = c.height = 200;
  const x = c.getContext('2d');
  if (!x || typeof Path2D === 'undefined') {
    return [[100, 100, false]];
  }
  const scale = (200 / 120) * 0.94;
  const offsetX = (200 - 120 * scale) / 2;
  const offsetY = (200 - 100 * scale) / 2;

  x.save();
  x.translate(offsetX, offsetY);
  x.scale(scale, scale);
  x.fillStyle = '#00ffff';
  for (const m of [0, 1]) {
    x.save();
    if (m) {
      x.translate(120, 0);
      x.scale(-1, 1);
    }
    x.fill(new Path2D(BUTTERFLY_PATHS.foreOuter));
    x.fill(new Path2D(BUTTERFLY_PATHS.hindOuter));
    x.restore();
  }
  x.fillStyle = '#ffffff';
  x.fill(new Path2D(BUTTERFLY_PATHS.figureBody));
  x.beginPath();
  x.arc(
    BUTTERFLY_PATHS.head.cx,
    BUTTERFLY_PATHS.head.cy,
    BUTTERFLY_PATHS.head.r,
    0,
    Math.PI * 2
  );
  x.fill();
  x.restore();

  const data = x.getImageData(0, 0, 200, 200).data;
  const out: Array<[number, number, boolean]> = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! > 128) {
      const q = i / 4;
      // Red channel distinguishes pure white figure (#ffffff) from cyan wings (#00ffff)
      out.push([q % 200, (q / 200) | 0, data[i]! > 200]);
    }
  }
  return out.length > 0 ? out : [[100, 100, false]];
}

const ALL_SH: Array<Array<[string, number]>> = [...SH, []];

const TY: Array<[string, string]> = [
  ['Threat or blackmail', '#FF8272'],
  ['Asks for personal details', '#FFC857'],
  ['No concern found', '#5CE08A'],
  ['Your reply', '#F0FFFF'],
];
const KIND = [2, 3, 1, 0, 1, 0, 1, 1, 0, 0];
const NAME = [
  'A stranger notices you',
  'You say stop',
  'He wants your number',
  'A photo becomes a threat',
  'A second account pushes',
  'The same photo returns',
  'Now your address',
  'A third account joins',
  'Everyone will see',
  'Your daily route',
];

const N = 7000;
const END = 13;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Opening 3D scroll intro reusing the exact code, shapes, cubes, labels,
 * message box, and animation timing from design/VYRA_3D_intro_v4.html.
 *
 * Only permitted changes:
 * 1. Load Three.js (0.128.0) and fonts from npm packages.
 * 2. Read messages from our demo data file (`getIntroMessages()`).
 * 3. Include a "Skip to inbox" button in the exact same nav tab style.
 */
export function IntroScreen({
  isLight,
  isAuthenticated,
  switchRef,
  onToggleClick,
  onSkipToInbox,
  onOpenAuth,
  user,
  onSignOut,
  onReady,
}: IntroScreenProps) {
  const D = useMemo(() => getIntroMessages(), []);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const capRef = useRef<HTMLElement | null>(null);
  const capSectionRef = useRef<HTMLSpanElement | null>(null);
  const capStepRef = useRef<HTMLSpanElement | null>(null);
  const capWatermarkRef = useRef<HTMLSpanElement | null>(null);
  const capPrevRef = useRef<HTMLButtonElement | null>(null);
  const capNextRef = useRef<HTMLButtonElement | null>(null);
  const scrollHintRef = useRef<HTMLDivElement | null>(null);
  const hRef = useRef<HTMLHeadingElement | null>(null);
  const sRef = useRef<HTMLParagraphElement | null>(null);
  const tagRef = useRef<HTMLParagraphElement | null>(null);
  const keyRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const labelsHostRef = useRef<HTMLDivElement | null>(null);

  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;

  const rendererThemeRef = useRef<((light: boolean) => void) | null>(null);

  useEffect(() => {
    if (rendererThemeRef.current) {
      rendererThemeRef.current(isLight);
    }
  }, [isLight]);

  useEffect(() => {
    const canvasHost = canvasHostRef.current;
    const header = headerRef.current;
    const nav = navRef.current;
    const track = trackRef.current;
    const bar = barRef.current;
    const cap = capRef.current;
    const hEl = hRef.current;
    const sEl = sRef.current;
    const tagEl = tagRef.current;
    const keyEl = keyRef.current;
    const ring = ringRef.current;
    const labelsHost = labelsHostRef.current;

    if (
      !canvasHost ||
      !header ||
      !nav ||
      !track ||
      !bar ||
      !cap ||
      !hEl ||
      !sEl ||
      !tagEl ||
      !keyEl ||
      !ring ||
      !labelsHost
    ) {
      return;
    }

    const still = prefersReducedMotion();
    const clamp = (x: number) => Math.max(0, Math.min(1, x));

    let u = 0;
    let su = 0;
    let yaw = 0;
    let drag: number | null = null;
    let mx = 99;
    let my = 99;
    let shown = -1;
    let picked = -1;

    const getMax = () => Math.max(1, track.offsetHeight - window.innerHeight);

    const getNavButtons = () =>
      Array.from(nav.querySelectorAll<HTMLButtonElement>('button[data-u]'));

    const updateActiveTab = (k: number) => {
      const on = cap.hidden ? 4 : k < 1 ? 0 : k < 11 ? 1 : k === 11 ? 2 : 3;
      getNavButtons().forEach((b, j) => {
        b.setAttribute('aria-current', String(j === on));
      });
    };

    const read = () => {
      u = Math.max(0, Math.min(END, (window.scrollY / getMax()) * END));
      bar.style.width = `${(u / END) * 100}%`;
      cap.hidden = window.scrollY > getMax() + window.innerHeight * 0.4;
      if (scrollHintRef.current) {
        scrollHintRef.current.dataset.hidden =
          window.scrollY > 40 || cap.hidden ? 'true' : 'false';
      }
      updateActiveTab(shown < 0 ? 0 : shown);
    };

    const goToStep = (step: number) => {
      const clamped = Math.max(0, Math.min(END, step));
      window.scrollTo({
        top: (clamped / END) * getMax(),
        behavior: still ? 'auto' : 'smooth',
      });
    };

    const animateCaptionText = () => {
      if (still || typeof cap.animate !== 'function') {
        return;
      }
      [hEl, sEl, tagEl].forEach((el) => {
        el.getAnimations().forEach((anim) => anim.cancel());
      });
      hEl.animate(
        [
          { opacity: 0.35, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      sEl.animate(
        [
          { opacity: 0.4, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 300, delay: 30, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
      );
      if (tagEl.textContent) {
        tagEl.animate(
          [
            { opacity: 0.25, transform: 'translateY(4px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 260, delay: 50, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
        );
      }
    };

    const caption = (k: number) => {
      if (k === shown) return;
      const isInitial = shown < 0;
      shown = k;
      keyEl.hidden = k !== 12;
      const i = k - 1;
      const d = D[i];
      const m = k >= 1 && k <= 10 && Boolean(d);
      hEl.textContent = m
        ? NAME[i] ?? ''
        : [
            'Messages keep arriving',
            'Three accounts, one pattern',
            'Each record kept apart',
            'You decide what happens next',
          ][k ? k - 10 : 0] ?? '';
      sEl.textContent = m
        ? d!.text
        : [
            'Scroll to see what they add up to.',
            'Similar demands arrived close together. This is a lead, not proof of who sent them.',
            'Tap a number to read it. Not sealed or verified yet.',
            'Your records stay with you.',
          ][k ? k - 10 : 0] ?? '';
      const accent = m ? TY[KIND[i]!]![1] : '';
      tagEl.textContent = m
        ? `${TY[KIND[i]!]![0]} · ${d!.who}`
        : '';
      tagEl.style.color = accent;
      cap.style.setProperty('--cap-accent', accent || 'var(--cyan)');
      cap.dataset.beat =
        k < 1 ? 'overview' : k <= 10 ? 'message' : k === 11 ? 'pattern' : k === 12 ? 'evidence' : 'choice';
      if (capSectionRef.current) {
        capSectionRef.current.textContent =
          k < 1
            ? 'Overview'
            : k <= 10
              ? `Message ${k} of 10`
              : k === 11
                ? 'Pattern view'
                : k === 12
                  ? 'Evidence records'
                  : 'Your choice';
      }
      if (capStepRef.current) {
        capStepRef.current.textContent = `${String(k + 1).padStart(2, '0')} / ${String(END + 1).padStart(2, '0')}`;
      }
      if (capWatermarkRef.current) {
        capWatermarkRef.current.textContent = String(k + 1).padStart(2, '0');
      }
      if (capPrevRef.current) {
        capPrevRef.current.disabled = k <= 0;
      }
      if (capNextRef.current) {
        capNextRef.current.disabled = k >= END;
      }
      updateActiveTab(k);
      if (!isInitial) {
        animateCaptionText();
      }
    };

    const onPrevClick = () => goToStep(Math.max(0, (shown < 0 ? 0 : shown) - 1));
    const onNextClick = () => goToStep(Math.min(END, (shown < 0 ? 0 : shown) + 1));
    const prevBtn = capPrevRef.current;
    const nextBtn = capNextRef.current;
    prevBtn?.addEventListener('click', onPrevClick);
    nextBtn?.addEventListener('click', onNextClick);

    const onCapPointerMove = (e: PointerEvent) => {
      if (still || e.pointerType !== 'mouse') {
        return;
      }
      const rect = cap.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        return;
      }
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      cap.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      cap.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
      cap.style.setProperty('--tilt-x', `${((0.5 - py) * 4.5).toFixed(2)}deg`);
      cap.style.setProperty('--tilt-y', `${((px - 0.5) * 4.5).toFixed(2)}deg`);
      cap.dataset.hovered = 'true';
    };
    const onCapPointerLeave = () => {
      cap.style.setProperty('--tilt-x', '0deg');
      cap.style.setProperty('--tilt-y', '0deg');
      cap.dataset.hovered = 'false';
    };
    cap.addEventListener('pointermove', onCapPointerMove);
    cap.addEventListener('pointerleave', onCapPointerLeave);

    window.scrollTo({ top: 0, behavior: 'auto' });
    caption(0);
    read();

    const onScroll = () => read();
    window.addEventListener('scroll', onScroll, { passive: true });

    const navButtons = getNavButtons();
    const navHandlers = navButtons.map((b) => {
      const handler = () => {
        const target = b.dataset.u;
        window.scrollTo({
          top:
            target === 'list'
              ? track.offsetHeight
              : (Number(target) / END) * getMax(),
          behavior: still ? 'auto' : 'smooth',
        });
      };
      b.addEventListener('click', handler);
      return [b, handler] as const;
    });

    // Populate legend key once
    keyEl.textContent = '';
    TY.forEach(([n, c]) => {
      const x = document.createElement('span');
      x.textContent = `■ ${n}`;
      x.style.color = c;
      keyEl.append(x);
    });

    let R: THREE.WebGLRenderer;
    try {
      R = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return () => {
        window.removeEventListener('scroll', onScroll);
        navHandlers.forEach(([b, fn]) => b.removeEventListener('click', fn));
      };
    }

    R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    R.setClearColor(0x000000, 0);
    R.domElement.className = 'vyra-intro-canvas';
    canvasHost.append(R.domElement);

    const S = new THREE.Scene();
    const sceneFog = new THREE.FogExp2(
      isLightRef.current ? 0xbfd3d3 : 0x020a0a,
      0.032
    );
    S.fog = sceneFog;
    const C = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    const G = new THREE.Group();
    S.add(G);
    C.position.z = 16;

    // Real 3D atmospheric wave terrain + upper canopy + depth starfield
    const bgGroup = new THREE.Group();
    bgGroup.position.set(-3.2, 0, -11);
    S.add(bgGroup);

    const floorGeo = new THREE.PlaneGeometry(92, 54, 64, 36);
    const floorBase = Float32Array.from(
      (floorGeo.attributes.position as THREE.BufferAttribute).array as Float32Array
    );
    const floorWireMat = new THREE.MeshBasicMaterial({
      color: isLightRef.current ? 0x00575e : 0x00e5e5,
      wireframe: true,
      transparent: true,
      opacity: isLightRef.current ? 0.2 : 0.26,
      depthWrite: false,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorWireMat);
    floorMesh.rotation.x = -1.24;
    floorMesh.position.set(0, -6.2, -3);
    bgGroup.add(floorMesh);

    const floorNodesMat = new THREE.PointsMaterial({
      color: isLightRef.current ? 0x00575e : 0x62ffff,
      size: 0.14,
      transparent: true,
      opacity: isLightRef.current ? 0.28 : 0.42,
      depthWrite: false,
    });
    const floorNodes = new THREE.Points(floorGeo, floorNodesMat);
    floorNodes.rotation.copy(floorMesh.rotation);
    floorNodes.position.copy(floorMesh.position);
    bgGroup.add(floorNodes);

    const ceilingGeo = new THREE.PlaneGeometry(88, 42, 42, 22);
    const ceilingBase = Float32Array.from(
      (ceilingGeo.attributes.position as THREE.BufferAttribute).array as Float32Array
    );
    const ceilingMat = new THREE.MeshBasicMaterial({
      color: isLightRef.current ? 0x00575e : 0x00b8b8,
      wireframe: true,
      transparent: true,
      opacity: isLightRef.current ? 0.09 : 0.11,
      depthWrite: false,
    });
    const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceilingMesh.rotation.x = 1.28;
    ceilingMesh.position.set(0, 10.6, -7);
    bgGroup.add(ceilingMesh);

    const BG_STAR_COUNT = 420;
    const bgStarPos = new Float32Array(BG_STAR_COUNT * 3);
    const bgStarSpeed = new Float32Array(BG_STAR_COUNT);
    for (let i = 0; i < BG_STAR_COUNT; i++) {
      bgStarPos[i * 3] = (Math.random() - 0.5) * 62;
      bgStarPos[i * 3 + 1] = (Math.random() - 0.5) * 28;
      bgStarPos[i * 3 + 2] = -Math.random() * 24 + 4;
      bgStarSpeed[i] = 0.25 + Math.random() * 0.7;
    }
    const bgStarGeo = new THREE.BufferGeometry();
    bgStarGeo.setAttribute('position', new THREE.BufferAttribute(bgStarPos, 3));
    const bgStarMat = new THREE.PointsMaterial({
      color: isLightRef.current ? 0x082526 : 0xbefefe,
      size: 0.13,
      transparent: true,
      opacity: isLightRef.current ? 0.28 : 0.45,
      depthWrite: false,
    });
    const bgStars = new THREE.Points(bgStarGeo, bgStarMat);
    bgGroup.add(bgStars);

    const animateWave = (
      geo: THREE.PlaneGeometry,
      base: Float32Array,
      timeSec: number,
      amp: number,
      freq: number,
      speed: number
    ) => {
      const attr = geo.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = base[i]!;
        const by = base[i + 1]!;
        const wave1 = Math.sin(bx * freq + timeSec * speed) * amp;
        const wave2 = Math.cos(by * (freq * 1.15) - timeSec * (speed * 0.78)) * (amp * 0.65);
        const ridge = Math.sin((bx * 0.5 + by) * (freq * 0.65) + timeSec * (speed * 0.55)) * (amp * 0.45);
        arr[i + 2] = wave1 + wave2 + ridge;
      }
      attr.needsUpdate = true;
    };
    animateWave(floorGeo, floorBase, 0, 1.55, 0.15, 0.75);
    animateWave(ceilingGeo, ceilingBase, 0, 1.25, 0.12, -0.5);

    const sample = (parts: Array<[string, number]>) => {
      const c = document.createElement('canvas');
      c.width = c.height = 200;
      const x = c.getContext('2d');
      if (!x) {
        return [[100, 100]] as Array<[number, number]>;
      }
      x.fillStyle = x.strokeStyle = '#fff';
      x.lineWidth = 9;
      x.lineCap = x.lineJoin = 'round';
      parts.forEach(([d, f]) => {
        if (typeof Path2D !== 'undefined') {
          const p = new Path2D(d);
          if (f) x.fill(p);
          else x.stroke(p);
        }
      });
      const a = x.getImageData(0, 0, 200, 200).data;
      const o: Array<[number, number]> = [];
      for (let i = 3; i < a.length; i += 4) {
        if (a[i]! > 128) {
          const q = (i - 3) / 4;
          o.push([q % 200, (q / 200) | 0]);
        }
      }
      return o.length > 0 ? o : ([[100, 100]] as Array<[number, number]>);
    };

    const scenes = ALL_SH.map((parts, k) => {
      const pos = new Float32Array(N * 3);
      const col = new Float32Array(N * 3);
      if (k === 13) {
        const pts = sampleButterflyParticles();
        for (let i = 0; i < N; i++) {
          const p = pts[(Math.random() * pts.length) | 0]!;
          pos.set(
            [
              (p[0] - 100 + Math.random()) / 22,
              (100 - p[1] + Math.random()) / 22,
              (Math.random() - 0.5) * (i % 6 ? 0.5 : 1.6),
            ],
            i * 3
          );
          col.set(p[2] ? [1, 1, 1] : [0.22, 0.96, 0.96], i * 3);
        }
        return { pos, col };
      }
      const pts = sample(parts);
      const main = new THREE.Color(
        k >= 1 && k <= 10 ? TY[KIND[k - 1]!]![1] : '#00FFFF'
      );
      const soft = main.clone().multiplyScalar(0.65);
      for (let i = 0; i < N; i++) {
        const p = pts[(Math.random() * pts.length) | 0]!;
        pos.set(
          [
            (p[0] - 100 + Math.random()) / 22,
            (100 - p[1] + Math.random()) / 22,
            (Math.random() - 0.5) * (i % 6 ? 0.6 : 2),
          ],
          i * 3
        );
        const q = i % 4 ? main : soft;
        col.set([q.r, q.g, q.b], i * 3);
      }
      return { pos, col };
    });

    const lc = document.createElement('canvas');
    lc.width = lc.height = 1024;
    drawButterflyTexture(lc, isLightRef.current);

    const lcTex = new THREE.CanvasTexture(lc);
    const solid = new THREE.Mesh(
      new THREE.PlaneGeometry(200 / 22, 200 / 22),
      new THREE.MeshBasicMaterial({
        map: lcTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    G.add(solid);

    const boxes = D.map((_, i) => {
      const hue = new THREE.Color(TY[KIND[i]!]![1]);
      const at: [number, number, number] = [((i % 5) - 2) * 2.5, i < 5 ? 1.4 : -1.4, 0];
      for (let k = i; k < N; k += D.length) {
        const n = (k / D.length) | 0;
        const q = [
          (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 1.6,
        ];
        q[n % 3] = n % 2 ? 0.8 : -0.8;
        scenes[12]!.pos.set(
          q.map((v, a) => v + at[a]!),
          k * 3
        );
        scenes[12]!.col.set([hue.r, hue.g, hue.b], k * 3);
      }
      const e = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1.6, 1.6, 1.6)),
        new THREE.LineBasicMaterial({
          color: hue,
          transparent: true,
          opacity: 0,
        })
      );
      e.position.set(at[0], at[1], at[2]);
      G.add(e);
      return e;
    });

    const seed = Float32Array.from({ length: N * 3 }, () => Math.random() - 0.5);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(scenes[0]!.pos.slice(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(scenes[0]!.col.slice(), 3));

    const dc = document.createElement('canvas');
    dc.width = dc.height = 32;
    const x2 = dc.getContext('2d');
    if (x2) {
      x2.fillStyle = '#fff';
      x2.beginPath();
      x2.arc(16, 16, 14, 0, 7);
      x2.fill();
    }
    const dcTex = new THREE.CanvasTexture(dc);
    const cloudMat = new THREE.PointsMaterial({
      size: 0.065,
      vertexColors: true,
      map: dcTex,
      transparent: true,
      depthWrite: false,
    });
    const cloud = new THREE.Points(g, cloudMat);
    cloud.frustumCulled = false;
    G.add(cloud);

    const cv = R.domElement;
    const onPointerDown = (e: PointerEvent) => {
      drag = e.clientX;
    };
    const onPointerEnd = () => {
      drag = null;
      mx = my = 99;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (drag !== null) {
        yaw += (e.clientX - drag) * 0.005;
        drag = e.clientX;
      }
      const h = Math.tan((C.fov * Math.PI) / 360) * C.position.z;
      const v = C.view;
      const offsetX = v ? v.offsetX : 0;
      const offsetY = v ? v.offsetY : 0;
      mx = ((e.clientX + offsetX) / window.innerWidth * 2 - 1) * h * C.aspect;
      my = (1 - (e.clientY + offsetY) / window.innerHeight * 2) * h;
      if (e.pointerType === 'mouse' && !still) {
        ring.style.display = 'block';
        ring.style.left = `${e.clientX}px`;
        ring.style.top = `${e.clientY}px`;
      }
    };
    const onPointerLeave = () => {
      ring.style.display = 'none';
      mx = my = 99;
    };

    cv.addEventListener('pointerdown', onPointerDown);
    cv.addEventListener('pointermove', onPointerMove);
    cv.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);

    const size = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = w <= 700;
      R.setSize(w, h);
      C.aspect = w / h;
      const top = header.offsetHeight;
      const free = Math.max(120, m ? h - top - 274 : h - top);
      const half = Math.tan((C.fov * Math.PI) / 360) * 2;
      C.position.z = m
        ? Math.max((9.6 * h) / (half * free), 12 / (half * C.aspect))
        : 16 * Math.max(1, 0.95 / C.aspect);
      C.setViewOffset(w, h, m ? 0 : -w * 0.17, m ? h / 2 - (top + free / 2) : 0, w, h);
      C.updateProjectionMatrix();
      read();
    };
    window.addEventListener('resize', size);
    size();

    const applyThemeToScene = (light: boolean) => {
      R.setClearColor(0x000000, 0);
      sceneFog.color.set(light ? 0xbfd3d3 : 0x020a0a);
      floorWireMat.color.set(light ? 0x00575e : 0x00e5e5);
      floorWireMat.opacity = light ? 0.2 : 0.26;
      floorNodesMat.color.set(light ? 0x00575e : 0x62ffff);
      floorNodesMat.opacity = light ? 0.28 : 0.42;
      ceilingMat.color.set(light ? 0x00575e : 0x00b8b8);
      ceilingMat.opacity = light ? 0.09 : 0.11;
      bgStarMat.color.set(light ? 0x082526 : 0xbefefe);
      bgStarMat.opacity = light ? 0.28 : 0.45;
      cloudMat.color.set(light ? 0x707070 : 0xffffff);
      boxes.forEach((e, i) => {
        (e.material as THREE.LineBasicMaterial).color
          .set(TY[KIND[i]!]![1])
          .multiplyScalar(light ? 0.45 : 1);
      });
      drawButterflyTexture(lc, light);
      lcTex.needsUpdate = true;
    };
    rendererThemeRef.current = applyThemeToScene;
    applyThemeToScene(isLightRef.current);

    const at = (px: number, py: number) =>
      new THREE.Vector3((px - 100) / 22, (100 - py) / 22, 0);

    const labels: Array<{ e: HTMLElement; v: THREE.Vector3; k: number }> = [
      ['Rohan V', at(100, 8), 11] as const,
      ['Night Owl', at(38, 196), 11] as const,
      ['Kiran 88', at(162, 196), 11] as const,
      ['You', at(126, 105), 11] as const,
    ].map(([t, v, k]) => {
      const e = document.createElement('span');
      e.className = 'tagl';
      e.textContent = t;
      labelsHost.append(e);
      return { e, v, k };
    });

    const numTextures: THREE.CanvasTexture[] = [];
    const faces = boxes.map((box, i) => {
      const hue = (box.material as THREE.LineBasicMaterial).color;
      box.rotation.set(0.22, -0.42, 0);
      const bodyMats = [0.7, 0.35, 1, 0.25, 0.55, 0.3].map(
        (v) =>
          new THREE.MeshBasicMaterial({
            color: hue.clone().multiplyScalar(v),
            transparent: true,
            opacity: 0,
            depthWrite: false,
          })
      );
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.56, 1.56, 1.56),
        bodyMats
      );
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const x = c.getContext('2d');
      if (x) {
        x.font = 'bold 76px sans-serif';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillStyle = '#fff';
        x.shadowColor = '#000';
        x.shadowBlur = 10;
        x.fillText(String(i + 1), 64, 68);
      }
      const numTex = new THREE.CanvasTexture(c);
      numTextures.push(numTex);
      const numMat = new THREE.MeshBasicMaterial({
        map: numTex,
        transparent: true,
        opacity: 0,
        depthTest: false,
      });
      const num = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), numMat);
      num.position.z = 0.82;
      num.renderOrder = 3;
      box.add(body, num);

      const e = document.createElement('button');
      e.type = 'button';
      e.className = 'tagl';
      e.setAttribute('aria-label', `Show record ${i + 1}`);
      e.onclick = () => {
        picked = i;
        if (!still && typeof cap.animate === 'function') {
          cap.getAnimations().forEach((anim) => anim.cancel());
          cap.animate(
            [
              { opacity: 0.65, translate: '0 8px' },
              { opacity: 1, translate: '0 0' },
            ],
            { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        hEl.textContent = `Record ${i + 1}`;
        sEl.textContent = D[i]!.text;
        tagEl.textContent = `${TY[KIND[i]!]![0]} · ${D[i]!.who}`;
        tagEl.style.color = TY[KIND[i]!]![1];
      };
      labelsHost.append(e);
      labels.push({ e, v: box.position, k: 12 });

      return { box, body, num, bodyMats, numMat };
    });

    const place = (pos: { e: HTMLElement; v: THREE.Vector3; k: number }) => {
      const show = shown === pos.k && !cap.hidden;
      pos.e.style.display = show ? 'block' : 'none';
      if (!show) return;
      const q = pos.v.clone().applyMatrix4(G.matrixWorld).project(C);
      pos.e.style.left = `${((q.x + 1) / 2) * window.innerWidth}px`;
      pos.e.style.top = `${((1 - q.y) / 2) * window.innerHeight}px`;
      if (pos.k === 12) {
        const z = `${
          (1.9 / (2 * Math.tan((C.fov * Math.PI) / 360) * C.position.z)) *
          window.innerHeight
        }px`;
        pos.e.style.width = pos.e.style.height = z;
      }
    };

    let rafId = 0;
    let signalledReady = false;
    const frame = (now = 0) => {
      rafId = requestAnimationFrame(frame);
      su += (u - su) * (still ? 1 : 0.1);
      const k = Math.min(END - 1, su | 0);
      const f = su - k;
      const t = still ? Math.round(f) : clamp((f - 0.3) / 0.7);
      const A = scenes[k]!;
      const B = scenes[k + 1]!;
      caption(t < 0.5 ? k : k + 1);

      const p = (g.attributes.position as THREE.BufferAttribute)
        .array as Float32Array;
      const c = (g.attributes.color as THREE.BufferAttribute)
        .array as Float32Array;
      const time = still ? 0 : now / 1000;

      for (let i = 0; i < N; i++) {
        const j = i * 3;
        const l = clamp(t * 1.35 - (seed[j]! + 0.5) * 0.35);
        const e = l * l * (3 - 2 * l);
        const burst = Math.sin(Math.PI * e);
        const a = burst * 2.5;
        const x = seed[j]! * 16;
        const y = seed[j + 1]! * 12;
        let px =
          A.pos[j]! +
          (B.pos[j]! - A.pos[j]!) * e +
          (x * Math.cos(a) - y * Math.sin(a)) * burst * 0.8;
        let py =
          A.pos[j + 1]! +
          (B.pos[j + 1]! - A.pos[j + 1]!) * e +
          (x * Math.sin(a) + y * Math.cos(a)) * burst * 0.8;
        const dx = px - mx;
        const dy = py - my;
        const q = dx * dx + dy * dy;
        if (q < 2) {
          const push = (2 - q) * 0.35;
          px += dx * push;
          py += dy * push;
        }
        p[j] = px + Math.sin(time + i) * 0.02;
        p[j + 1] = py + Math.cos(time * 1.3 + i) * 0.02;
        p[j + 2] =
          A.pos[j + 2]! +
          (B.pos[j + 2]! - A.pos[j + 2]!) * e +
          seed[j + 2]! * burst * 10;
        for (let n = 0; n < 3; n++) {
          c[j + n] = A.col[j + n]! + (B.col[j + n]! - A.col[j + n]!) * e;
        }
      }
      g.attributes.position!.needsUpdate = true;
      g.attributes.color!.needsUpdate = true;

      const glow = clamp(k + t - 12);
      const real = clamp((glow - 0.5) / 0.3);
      const light = isLightRef.current;
      (solid.material as THREE.MeshBasicMaterial).opacity = real;
      if (!still && real > 0.02) {
        const breathe = 1 + Math.sin(time * 1.15) * 0.018;
        solid.scale.set(breathe, breathe, 1);
      } else {
        solid.scale.set(1, 1, 1);
      }
      cloudMat.opacity = 1 - real;
      cloud.visible = real < 0.99;
      cloudMat.color.set(light && glow < 0.5 ? 0x707070 : 0xffffff);
      cloudMat.size = 0.065 + 0.04 * glow;
      cloudMat.blending =
        glow > 0.5 && !light ? THREE.AdditiveBlending : THREE.NormalBlending;

      const near = clamp(1 - Math.abs(k + t - 12) * 2.5);
      boxes.forEach((e) => {
        (e.material as THREE.LineBasicMaterial).opacity = near * 0.9;
        e.visible = near > 0.02;
      });
      if (!still) {
        animateWave(floorGeo, floorBase, time, 1.55, 0.15, 0.75);
        animateWave(ceilingGeo, ceilingBase, time, 1.25, 0.12, -0.5);
        const sArr = (bgStarGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
        for (let i = 0; i < BG_STAR_COUNT; i++) {
          const idx = i * 3;
          sArr[idx + 1] = sArr[idx + 1]! + bgStarSpeed[i]! * 0.014;
          if (sArr[idx + 1]! > 14) {
            sArr[idx + 1] = -14;
          }
          sArr[idx] = sArr[idx]! + Math.sin(time * 0.35 + i) * 0.004;
        }
        bgStarGeo.attributes.position!.needsUpdate = true;
        const targetBgX = -3.2 + (mx === 99 ? 0 : -mx * 0.12);
        const targetBgY = (my === 99 ? 0 : -my * 0.08) + (su / END - 0.5) * 1.4;
        bgGroup.position.x += (targetBgX - bgGroup.position.x) * 0.04;
        bgGroup.position.y += (targetBgY - bgGroup.position.y) * 0.04;
        bgGroup.rotation.y = yaw * 0.25 + Math.sin(time * 0.18) * 0.05;
      }

      G.rotation.x = 0.22 * clamp(1 - Math.abs(k + t - 12));
      G.rotation.y = yaw + (still ? 0 : Math.sin(time * 0.5) * 0.18 * (1 - near));
      R.render(S, C);
      if (!signalledReady) {
        signalledReady = true;
        onReadyRef.current?.();
      }
      G.position.y = window.innerWidth > 700 ? near * 1.8 : 0;
      faces.forEach((o, i) => {
        const v = (o.box.material as THREE.LineBasicMaterial).opacity;
        o.bodyMats.forEach((m) => (m.opacity = v * 0.5));
        o.numMat.opacity = v;
        o.box.scale.setScalar(i === picked ? 1.22 : 1);
      });
      labels.forEach(place);
    };
    frame();

    return () => {
      cancelAnimationFrame(rafId);
      rendererThemeRef.current = null;
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', size);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      prevBtn?.removeEventListener('click', onPrevClick);
      nextBtn?.removeEventListener('click', onNextClick);
      cap.removeEventListener('pointermove', onCapPointerMove);
      cap.removeEventListener('pointerleave', onCapPointerLeave);
      cv.removeEventListener('pointerdown', onPointerDown);
      cv.removeEventListener('pointermove', onPointerMove);
      cv.removeEventListener('pointerleave', onPointerLeave);
      navHandlers.forEach(([b, fn]) => b.removeEventListener('click', fn));
      labelsHost.textContent = '';
      ring.style.display = 'none';
      g.dispose();
      cloudMat.dispose();
      dcTex.dispose();
      solid.geometry.dispose();
      (solid.material as THREE.Material).dispose();
      lcTex.dispose();
      boxes.forEach((box) => {
        box.geometry.dispose();
        (box.material as THREE.Material).dispose();
      });
      faces.forEach((o) => {
        o.body.geometry.dispose();
        o.bodyMats.forEach((m) => m.dispose());
        o.num.geometry.dispose();
        o.numMat.dispose();
      });
      numTextures.forEach((tex) => tex.dispose());
      floorGeo.dispose();
      floorWireMat.dispose();
      floorNodesMat.dispose();
      ceilingGeo.dispose();
      ceilingMat.dispose();
      bgStarGeo.dispose();
      bgStarMat.dispose();
      R.dispose();
      R.domElement.remove();
    };
  }, [D]);

  return (
    <div ref={rootRef} className="vyra-intro-root">
      <div className="vyra-ambient-bg" aria-hidden="true" />
      <div ref={canvasHostRef} />
      <div ref={barRef} id="bar" />

      <header ref={headerRef} className="vyra-header">
        <ButterflyLogo />
        <div className="vyra-header-actions">
          <nav ref={navRef} aria-label="Intro sections">
            {!isAuthenticated && (
              <>
                <button type="button" onClick={() => onOpenAuth('sign-in')}>
                  Log in
                </button>
                <button type="button" onClick={() => onOpenAuth('sign-up')}>
                  Sign up
                </button>
              </>
            )}
            <button type="button" aria-label="Skip to inbox" onClick={onSkipToInbox}>
              Go to inbox
            </button>
          </nav>
          <ProfileMenu user={user} onOpenInbox={onSkipToInbox} onSignOut={onSignOut} />
          <button
            ref={switchRef}
            id="sw"
            type="button"
            role="switch"
            aria-checked={isLight}
            aria-label="Light mode"
            onClick={onToggleClick}
          />
        </div>
      </header>

      <div ref={labelsHostRef} />
      <div ref={trackRef} id="track" />

      <section ref={capRef} id="cap" aria-live="polite">
        <span ref={capWatermarkRef} className="cap-watermark" aria-hidden="true">
          01
        </span>
        <div className="cap-head">
          <div className="cap-meta">
            <span ref={capSectionRef} className="cap-section">
              Overview
            </span>
            <span ref={capStepRef} className="cap-step" aria-hidden="true">
              01 / 14
            </span>
          </div>
          <span className="cap-badge" aria-hidden="true">
            <ButterflyMark width={20} height={16} mode="idle" />
          </span>
        </div>
        <h1 ref={hRef} id="h" />
        <p ref={sRef} id="s" />
        <p ref={tagRef} id="tag" />
        <div ref={keyRef} id="key" hidden />
        <div className="cap-controls">
          <div className="cap-steppers" role="group" aria-label="Story steps">
            <button
              ref={capPrevRef}
              type="button"
              className="cap-btn"
              aria-label="Previous step"
            >
              Prev
            </button>
            <button
              ref={capNextRef}
              type="button"
              className="cap-btn"
              aria-label="Next step"
            >
              Next
            </button>
          </div>
          <button
            type="button"
            className="cap-btn cap-btn-primary"
            onClick={onSkipToInbox}
          >
            Open inbox
          </button>
        </div>
        <small>Concept preview. Message labels are simulated, not analysed.</small>
      </section>

      <div
        ref={scrollHintRef}
        className="vyra-scroll-hint"
        data-hidden="false"
        aria-hidden="true"
      >
        <span>Scroll to explore</span>
        <span className="vyra-scroll-tick" />
      </div>

      <section id="list-wrap" aria-label="All preview messages">
        <div className="list-header">
          <div>
            <h2>All messages in this preview</h2>
            <p className="list-subtitle">
              Ten fictional messages across three accounts, shown in order. Labels are simulated.
            </p>
          </div>
          <div className="list-actions">
            <button
              type="button"
              className="cap-btn"
              onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })}
            >
              Back to top
            </button>
            <button
              type="button"
              className="cap-btn cap-btn-primary"
              onClick={onSkipToInbox}
            >
              Open inbox
            </button>
          </div>
        </div>
        <ol id="list">
          {D.map((d, i) => (
            <li
              key={i}
              style={{
                borderLeftColor: TY[KIND[i]!]![1],
                ['--list-accent' as string]: TY[KIND[i]!]![1],
              }}
            >
              <small style={{ color: TY[KIND[i]!]![1] }}>
                <span className="list-index" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {TY[KIND[i]!]![0]} · {d.who}
              </small>
              <span className="list-body">
                {d.text}
                {d.img ? ' (image attached)' : ''}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div ref={ringRef} id="ring" />
    </div>
  );
}
