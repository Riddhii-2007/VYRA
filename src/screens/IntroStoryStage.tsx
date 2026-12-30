import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { BUTTERFLY_PATHS } from '../components/ButterflyLogo';
import type { IntroMessageItem } from '../data/introMessages';

export const STORY_SHAPES: Array<Array<[string, number]>> = [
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

export const STORY_TYPES: Array<[string, string]> = [
  ['Threat or blackmail', '#FF8272'],
  ['Asks for personal details', '#FFC857'],
  ['No concern found', '#5CE08A'],
  ['Your reply', '#F0FFFF'],
];

export const STORY_KIND = [2, 3, 1, 0, 1, 0, 1, 1, 0, 0];
export const STORY_END = 13;

function drawButterflyTexture(canvas: HTMLCanvasElement, light: boolean) {
  const x = canvas.getContext('2d');
  if (!x || typeof Path2D === 'undefined') {
    return;
  }
  const size = canvas.width;
  x.clearRect(0, 0, size, size);

  const cyan = light ? '#00575E' : '#00FFFF';
  const wingBase = light ? 'rgba(0, 87, 94, 0.14)' : 'rgba(7, 46, 48, 0.9)';
  const wingAccent = light ? 'rgba(0, 87, 94, 0.78)' : 'rgba(0, 232, 232, 0.84)';
  const wingSoft = light ? 'rgba(0, 87, 94, 0.1)' : 'rgba(7, 42, 44, 0.84)';
  const wingHind = light ? 'rgba(0, 87, 94, 0.34)' : 'rgba(0, 210, 210, 0.38)';
  const cut = light ? '#BFD3D3' : '#020A0A';
  const figure = light ? '#082526' : '#F0FFFF';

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

    x.save();
    x.shadowColor = light ? 'transparent' : cyan;
    x.shadowBlur = light ? 0 : 20;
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

    x.save();
    x.shadowColor = light ? 'transparent' : cyan;
    x.shadowBlur = light ? 0 : 26;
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

  x.save();
  x.shadowColor = light ? 'transparent' : '#F0FFFF';
  x.shadowBlur = light ? 0 : 18;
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
      out.push([q % 200, (q / 200) | 0, data[i]! > 200]);
    }
  }
  return out.length > 0 ? out : [[100, 100, false]];
}

interface HomeAmbientCanvasProps {
  isLight: boolean;
  onReady?: () => void;
}

/**
 * Persistent full-viewport 3D backdrop:
 * - Sculpted undulating wave terrain & upper horizon canopy
 * - Celestial geodesic-inspired dotted dome behind the hero (OpenAI-inspired calm focus)
 * - Depth starfield with smooth scroll-coupled camera choreography & mouse parallax
 */
export function HomeAmbientCanvas({ isLight, onReady }: HomeAmbientCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const themeFnRef = useRef<((light: boolean) => void) | null>(null);

  useEffect(() => {
    themeFnRef.current?.(isLight);
  }, [isLight]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const still =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onReadyRef.current?.();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'vyra-home-webgl';
    host.append(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(isLightRef.current ? 0xbfd3d3 : 0x020a0a, 0.026);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 120);
    camera.position.set(0, 1.2, 22);

    const world = new THREE.Group();
    scene.add(world);

    // 1. Lower undulating wave terrain + ridge node sparkles
    const floorGeo = new THREE.PlaneGeometry(108, 62, 72, 38);
    const floorBase = Float32Array.from(
      (floorGeo.attributes.position as THREE.BufferAttribute).array as Float32Array
    );
    const floorWireMat = new THREE.MeshBasicMaterial({
      color: isLightRef.current ? 0x00575e : 0x00d9d9,
      wireframe: true,
      transparent: true,
      opacity: isLightRef.current ? 0.16 : 0.22,
      depthWrite: false,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorWireMat);
    floorMesh.rotation.x = -1.24;
    floorMesh.position.set(0, -8.5, -14);
    world.add(floorMesh);

    const floorNodesMat = new THREE.PointsMaterial({
      color: isLightRef.current ? 0x00575e : 0x62ffff,
      size: 0.12,
      transparent: true,
      opacity: isLightRef.current ? 0.22 : 0.36,
      depthWrite: false,
    });
    const floorNodes = new THREE.Points(floorGeo, floorNodesMat);
    floorNodes.rotation.copy(floorMesh.rotation);
    floorNodes.position.copy(floorMesh.position);
    world.add(floorNodes);

    // 2. Astra-inspired curved celestial particle horizon dome behind the hero title
    const DOME_COUNT = 2200;
    const domePos = new Float32Array(DOME_COUNT * 3);
    const domeCol = new Float32Array(DOME_COUNT * 3);
    const golden = Math.PI * (3 - Math.sqrt(5));
    const domeCore = new THREE.Color(isLightRef.current ? 0x00575e : 0xdffefe);
    const domeMid = new THREE.Color(isLightRef.current ? 0x00707a : 0x00e8e8);
    const domeEdge = new THREE.Color(isLightRef.current ? 0x244647 : 0x0e6e72);
    for (let i = 0; i < DOME_COUNT; i++) {
      const y = 1 - (i / (DOME_COUNT - 1)) * 2;
      const radius = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const R = 14.5 + (i % 9) * 0.08;
      domePos[i * 3] = Math.cos(theta) * radius * R;
      domePos[i * 3 + 1] = y * R;
      domePos[i * 3 + 2] = Math.sin(theta) * radius * R;
      // Bright crest along the upper horizon rim, fading smoothly downward
      const band = Math.max(0, Math.min(1, (y + 0.25) / 1.15));
      const c = band > 0.72 ? domeCore : band > 0.32 ? domeMid : domeEdge;
      domeCol[i * 3] = c.r;
      domeCol[i * 3 + 1] = c.g;
      domeCol[i * 3 + 2] = c.b;
    }
    const domeGeo = new THREE.BufferGeometry();
    domeGeo.setAttribute('position', new THREE.BufferAttribute(domePos, 3));
    domeGeo.setAttribute('color', new THREE.BufferAttribute(domeCol, 3));
    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = dotCanvas.height = 32;
    const dotCtx = dotCanvas.getContext('2d');
    if (dotCtx) {
      const grad = dotCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.65)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      dotCtx.fillStyle = grad;
      dotCtx.fillRect(0, 0, 32, 32);
    }
    const dotTex = new THREE.CanvasTexture(dotCanvas);
    const domeMat = new THREE.PointsMaterial({
      size: 0.28,
      map: dotTex,
      vertexColors: true,
      transparent: true,
      opacity: isLightRef.current ? 0.56 : 0.94,
      blending: isLightRef.current ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    const domePoints = new THREE.Points(domeGeo, domeMat);
    domePoints.position.set(0, -4.8, -12);
    world.add(domePoints);

    // Subtle crisp wireframe inner arc sphere inside the dome
    const latticeGeo = new THREE.IcosahedronGeometry(11.8, 1);
    const latticeEdges = new THREE.EdgesGeometry(latticeGeo);
    const latticeMat = new THREE.LineBasicMaterial({
      color: isLightRef.current ? 0x00575e : 0x00d8d8,
      transparent: true,
      opacity: isLightRef.current ? 0.1 : 0.11,
      depthWrite: false,
    });
    const lattice = new THREE.LineSegments(latticeEdges, latticeMat);
    lattice.position.copy(domePoints.position);
    world.add(lattice);

    // 3. Drifting depth starfield
    const STAR_COUNT = 520;
    const starPos = new Float32Array(STAR_COUNT * 3);
    const starVel = new Float32Array(STAR_COUNT);
    for (let i = 0; i < STAR_COUNT; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 68;
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 38;
      starPos[i * 3 + 2] = -Math.random() * 34 + 6;
      starVel[i] = 0.16 + Math.random() * 0.45;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: isLightRef.current ? 0x082526 : 0xd6ffff,
      size: 0.11,
      transparent: true,
      opacity: isLightRef.current ? 0.25 : 0.46,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    world.add(stars);

    const updateWave = (t: number) => {
      const attr = floorGeo.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = floorBase[i]!;
        const by = floorBase[i + 1]!;
        arr[i + 2] =
          Math.sin(bx * 0.14 + t * 0.65) * 1.45 +
          Math.cos(by * 0.17 - t * 0.5) * 0.95 +
          Math.sin((bx * 0.08 + by * 0.11) + t * 0.35) * 0.6;
      }
      attr.needsUpdate = true;
    };
    updateWave(0);

    const applyTheme = (light: boolean) => {
      fog.color.set(light ? 0xbfd3d3 : 0x020a0a);
      floorWireMat.color.set(light ? 0x00575e : 0x00d9d9);
      floorWireMat.opacity = light ? 0.16 : 0.22;
      floorNodesMat.color.set(light ? 0x00575e : 0x62ffff);
      floorNodesMat.opacity = light ? 0.22 : 0.36;
      domeMat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      domeMat.opacity = light ? 0.56 : 0.94;
      latticeMat.color.set(light ? 0x00575e : 0x00d8d8);
      latticeMat.opacity = light ? 0.1 : 0.11;
      starMat.color.set(light ? 0x082526 : 0xd6ffff);
      starMat.opacity = light ? 0.25 : 0.46;
      const core = new THREE.Color(light ? 0x00575e : 0xdffefe);
      const mid = new THREE.Color(light ? 0x00707a : 0x00e8e8);
      const edge = new THREE.Color(light ? 0x244647 : 0x0e6e72);
      const cAttr = domeGeo.attributes.color as THREE.BufferAttribute;
      const cArr = cAttr.array as Float32Array;
      for (let i = 0; i < DOME_COUNT; i++) {
        const y = 1 - (i / (DOME_COUNT - 1)) * 2;
        const band = Math.max(0, Math.min(1, (y + 0.25) / 1.15));
        const c = band > 0.72 ? core : band > 0.32 ? mid : edge;
        cArr[i * 3] = c.r;
        cArr[i * 3 + 1] = c.g;
        cArr[i * 3 + 2] = c.b;
      }
      cAttr.needsUpdate = true;
    };
    themeFnRef.current = applyTheme;

    let pointerX = 0;
    let pointerY = 0;
    let smoothScroll = 0;
    const onPointer = (e: PointerEvent) => {
      pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointerY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    };
    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('resize', resize);
    resize();

    let rafId = 0;
    let signalled = false;
    const frame = (now = 0) => {
      rafId = requestAnimationFrame(frame);
      const time = still ? 0 : now / 1000;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const scrollRatio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      smoothScroll += (scrollRatio - smoothScroll) * (still ? 1 : 0.08);

      // Smoothly fade the hero horizon dome back as the reader enters the article column
      const heroFade = Math.max(0, 1 - smoothScroll * 3.1);
      const targetZ = 22 - smoothScroll * 4.5;
      const targetY = 1.2 - smoothScroll * 2.0 - pointerY * (still ? 0 : 0.55);
      const targetX = pointerX * (still ? 0 : 0.85);
      camera.position.x += (targetX - camera.position.x) * 0.05;
      camera.position.y += (targetY - camera.position.y) * 0.05;
      camera.position.z += (targetZ - camera.position.z) * 0.05;
      camera.lookAt(0, -0.8 - smoothScroll * 1.1, -12);

      domePoints.rotation.y = time * 0.055 + smoothScroll * 1.2;
      domePoints.rotation.x = Math.sin(time * 0.12) * 0.05;
      domePoints.position.y = -4.8 - smoothScroll * 3.2;
      domeMat.opacity = (isLightRef.current ? 0.56 : 0.94) * (0.08 + 0.92 * heroFade);

      lattice.rotation.y = -time * 0.04 - smoothScroll * 0.9;
      lattice.rotation.z = time * 0.025;
      lattice.position.copy(domePoints.position);
      latticeMat.opacity = (isLightRef.current ? 0.1 : 0.11) * (0.08 + 0.92 * heroFade);

      floorWireMat.opacity = (isLightRef.current ? 0.16 : 0.22) * (0.35 + 0.65 * heroFade);
      floorNodesMat.opacity = (isLightRef.current ? 0.22 : 0.36) * (0.32 + 0.68 * heroFade);

      if (!still) {
        updateWave(time);
        const sArr = (starGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
        for (let i = 0; i < STAR_COUNT; i++) {
          const idx = i * 3;
          sArr[idx + 1] = sArr[idx + 1]! + starVel[i]! * 0.012;
          if (sArr[idx + 1]! > 19) {
            sArr[idx + 1] = -19;
          }
        }
        starGeo.attributes.position!.needsUpdate = true;
      }

      renderer.render(scene, camera);
      if (!signalled) {
        signalled = true;
        onReadyRef.current?.();
      }
    };
    frame();

    return () => {
      cancelAnimationFrame(rafId);
      themeFnRef.current = null;
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('resize', resize);
      floorGeo.dispose();
      floorWireMat.dispose();
      floorNodesMat.dispose();
      domeGeo.dispose();
      domeMat.dispose();
      dotTex.dispose();
      latticeGeo.dispose();
      latticeEdges.dispose();
      latticeMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className="vyra-home-webgl-host" aria-hidden="true" />;
}

interface StoryParticleCanvasProps {
  messages: IntroMessageItem[];
  stepProgress: number; // 0..STORY_END continuous float
  isLight: boolean;
  pickedIndex: number;
}

/**
 * Dedicated 3D particle morph stage inside the pinned interactive story section.
 * Morphs cleanly across 13 geometric shapes, 10 interactive numbered record cubes,
 * and the engraved VYRA butterfly-person emblem.
 */
export function StoryParticleCanvas({
  messages,
  stepProgress,
  isLight,
  pickedIndex,
}: StoryParticleCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef(stepProgress);
  progressRef.current = stepProgress;
  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;
  const pickedRef = useRef(pickedIndex);
  pickedRef.current = pickedIndex;
  const themeFnRef = useRef<((light: boolean) => void) | null>(null);

  useEffect(() => {
    themeFnRef.current?.(isLight);
  }, [isLight]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const still =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'story-canvas-el';
    host.append(renderer.domElement);

    const N = 5600;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 80);
    camera.position.set(0, 0, 15.5);
    const group = new THREE.Group();
    scene.add(group);

    const sample = (parts: Array<[string, number]>) => {
      const c = document.createElement('canvas');
      c.width = c.height = 200;
      const x = c.getContext('2d');
      if (!x) return [[100, 100]] as Array<[number, number]>;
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
      const data = x.getImageData(0, 0, 200, 200).data;
      const out: Array<[number, number]> = [];
      for (let i = 3; i < data.length; i += 4) {
        if (data[i]! > 128) {
          const q = (i - 3) / 4;
          out.push([q % 200, (q / 200) | 0]);
        }
      }
      return out.length > 0 ? out : ([[100, 100]] as Array<[number, number]>);
    };

    const allShapes: Array<Array<[string, number]>> = [...STORY_SHAPES, []];
    const scenes = allShapes.map((parts, k) => {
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
              (Math.random() - 0.5) * (i % 6 ? 0.5 : 1.5),
            ],
            i * 3
          );
          col.set(p[2] ? [1, 1, 1] : [0.22, 0.96, 0.96], i * 3);
        }
        return { pos, col };
      }
      const pts = sample(parts);
      const main = new THREE.Color(
        k >= 1 && k <= 10 ? STORY_TYPES[STORY_KIND[k - 1]!]![1] : '#00FFFF'
      );
      const soft = main.clone().multiplyScalar(0.65);
      for (let i = 0; i < N; i++) {
        const p = pts[(Math.random() * pts.length) | 0]!;
        pos.set(
          [
            (p[0] - 100 + Math.random()) / 22,
            (100 - p[1] + Math.random()) / 22,
            (Math.random() - 0.5) * (i % 6 ? 0.6 : 1.8),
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
    const solidMat = new THREE.MeshBasicMaterial({
      map: lcTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const solid = new THREE.Mesh(new THREE.PlaneGeometry(200 / 22, 200 / 22), solidMat);
    group.add(solid);

    const numTextures: THREE.CanvasTexture[] = [];
    const faces: Array<{
      box: THREE.LineSegments;
      body: THREE.Mesh;
      bodyMats: THREE.MeshBasicMaterial[];
      num: THREE.Mesh;
      numMat: THREE.MeshBasicMaterial;
    }> = [];

    const boxes = messages.map((_, i) => {
      const hue = new THREE.Color(STORY_TYPES[STORY_KIND[i]!]![1]);
      const at: [number, number, number] = [((i % 5) - 2) * 2.35, i < 5 ? 1.35 : -1.35, 0];
      for (let k = i; k < N; k += Math.max(1, messages.length)) {
        const n = (k / Math.max(1, messages.length)) | 0;
        const q = [
          (Math.random() - 0.5) * 1.5,
          (Math.random() - 0.5) * 1.5,
          (Math.random() - 0.5) * 1.5,
        ];
        q[n % 3] = n % 2 ? 0.75 : -0.75;
        scenes[12]!.pos.set(
          q.map((v, a) => v + at[a]!),
          k * 3
        );
        scenes[12]!.col.set([hue.r, hue.g, hue.b], k * 3);
      }
      const lineMat = new THREE.LineBasicMaterial({
        color: hue,
        transparent: true,
        opacity: 0,
      });
      const box = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1.5, 1.5, 1.5)),
        lineMat
      );
      box.position.set(at[0], at[1], at[2]);
      box.rotation.set(0.22, -0.4, 0);

      const bodyMats = [0.7, 0.35, 1, 0.25, 0.55, 0.3].map(
        (v) =>
          new THREE.MeshBasicMaterial({
            color: hue.clone().multiplyScalar(v),
            transparent: true,
            opacity: 0,
            depthWrite: false,
          })
      );
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.46, 1.46, 1.46), bodyMats);
      const numC = document.createElement('canvas');
      numC.width = numC.height = 128;
      const nx = numC.getContext('2d');
      if (nx) {
        nx.font = 'bold 72px sans-serif';
        nx.textAlign = 'center';
        nx.textBaseline = 'middle';
        nx.fillStyle = '#fff';
        nx.shadowColor = '#000';
        nx.shadowBlur = 10;
        nx.fillText(String(i + 1), 64, 68);
      }
      const numTex = new THREE.CanvasTexture(numC);
      numTextures.push(numTex);
      const numMat = new THREE.MeshBasicMaterial({
        map: numTex,
        transparent: true,
        opacity: 0,
        depthTest: false,
      });
      const num = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), numMat);
      num.position.z = 0.78;
      num.renderOrder = 3;
      box.add(body, num);
      group.add(box);
      faces.push({ box, body, bodyMats, num, numMat });
      return box;
    });

    const seed = Float32Array.from({ length: N * 3 }, () => Math.random() - 0.5);
    const cloudGeo = new THREE.BufferGeometry();
    cloudGeo.setAttribute('position', new THREE.BufferAttribute(scenes[0]!.pos.slice(), 3));
    cloudGeo.setAttribute('color', new THREE.BufferAttribute(scenes[0]!.col.slice(), 3));
    const dc = document.createElement('canvas');
    dc.width = dc.height = 32;
    const dx = dc.getContext('2d');
    if (dx) {
      dx.fillStyle = '#fff';
      dx.beginPath();
      dx.arc(16, 16, 14, 0, Math.PI * 2);
      dx.fill();
    }
    const dcTex = new THREE.CanvasTexture(dc);
    const cloudMat = new THREE.PointsMaterial({
      size: 0.08,
      vertexColors: true,
      map: dcTex,
      transparent: true,
      depthWrite: false,
    });
    const cloud = new THREE.Points(cloudGeo, cloudMat);
    cloud.frustumCulled = false;
    group.add(cloud);

    const applyTheme = (light: boolean) => {
      drawButterflyTexture(lc, light);
      lcTex.needsUpdate = true;
      boxes.forEach((box, i) => {
        (box.material as THREE.LineBasicMaterial).color
          .set(STORY_TYPES[STORY_KIND[i]!]![1])
          .multiplyScalar(light ? 0.5 : 1);
      });
    };
    themeFnRef.current = applyTheme;

    let yaw = 0;
    let drag: number | null = null;
    let mx = 99;
    let my = 99;
    const onDown = (e: PointerEvent) => {
      drag = e.clientX;
    };
    const onUp = () => {
      drag = null;
      mx = my = 99;
    };
    const onMove = (e: PointerEvent) => {
      if (drag !== null) {
        yaw += (e.clientX - drag) * 0.006;
        drag = e.clientX;
      }
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const halfH = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
      mx = (((e.clientX - rect.left) / rect.width) * 2 - 1) * halfH * camera.aspect;
      my = (1 - ((e.clientY - rect.top) / rect.height) * 2) * halfH;
    };
    const onLeave = () => {
      mx = my = 99;
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerup', onUp);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = w < 520 ? 18.5 : 15.2;
      camera.updateProjectionMatrix();
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(host);
    window.addEventListener('resize', resize);
    resize();

    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    let su = progressRef.current;
    let rafId = 0;

    const frame = (now = 0) => {
      rafId = requestAnimationFrame(frame);
      su += (progressRef.current - su) * (still ? 1 : 0.11);
      const k = Math.min(STORY_END - 1, Math.max(0, su | 0));
      const f = su - k;
      const t = still ? Math.round(f) : clamp01((f - 0.15) / 0.72);
      const A = scenes[k]!;
      const B = scenes[k + 1]!;
      const time = still ? 0 : now / 1000;

      const p = (cloudGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
      const c = (cloudGeo.attributes.color as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        const l = clamp01(t * 1.35 - (seed[j]! + 0.5) * 0.35);
        const e = l * l * (3 - 2 * l);
        const burst = Math.sin(Math.PI * e);
        const a = burst * 2.2;
        const x = seed[j]! * 14;
        const y = seed[j + 1]! * 10;
        let px =
          A.pos[j]! +
          (B.pos[j]! - A.pos[j]!) * e +
          (x * Math.cos(a) - y * Math.sin(a)) * burst * 0.72;
        let py =
          A.pos[j + 1]! +
          (B.pos[j + 1]! - A.pos[j + 1]!) * e +
          (x * Math.sin(a) + y * Math.cos(a)) * burst * 0.72;
        const ddx = px - mx;
        const ddy = py - my;
        const q = ddx * ddx + ddy * ddy;
        if (q < 2.2) {
          const push = (2.2 - q) * 0.32;
          px += ddx * push;
          py += ddy * push;
        }
        p[j] = px + Math.sin(time + i) * 0.018;
        p[j + 1] = py + Math.cos(time * 1.2 + i) * 0.018;
        p[j + 2] =
          A.pos[j + 2]! +
          (B.pos[j + 2]! - A.pos[j + 2]!) * e +
          seed[j + 2]! * burst * 9;
        for (let n = 0; n < 3; n++) {
          c[j + n] = A.col[j + n]! + (B.col[j + n]! - A.col[j + n]!) * e;
        }
      }
      cloudGeo.attributes.position!.needsUpdate = true;
      cloudGeo.attributes.color!.needsUpdate = true;

      const glow = clamp01(k + t - 12);
      const real = clamp01((glow - 0.42) / 0.35);
      const light = isLightRef.current;
      solidMat.opacity = real;
      if (!still && real > 0.02) {
        const breathe = 1 + Math.sin(time * 1.15) * 0.02;
        solid.scale.set(breathe, breathe, 1);
      } else {
        solid.scale.set(1, 1, 1);
      }
      cloudMat.opacity = 1 - real;
      cloud.visible = real < 0.99;
      cloudMat.color.set(light && glow < 0.5 ? 0x525252 : 0xffffff);
      cloudMat.size = 0.08 + 0.045 * glow;
      cloudMat.blending =
        glow > 0.5 && !light ? THREE.AdditiveBlending : THREE.NormalBlending;

      const near = clamp01(1 - Math.abs(k + t - 12) * 2.4);
      boxes.forEach((box, i) => {
        (box.material as THREE.LineBasicMaterial).opacity = near * 0.92;
        box.visible = near > 0.02;
        box.scale.setScalar(i === pickedRef.current ? 1.18 : 1);
      });
      faces.forEach((o) => {
        const v = (o.box.material as THREE.LineBasicMaterial).opacity;
        o.bodyMats.forEach((m) => (m.opacity = v * 0.48));
        o.numMat.opacity = v;
      });
      group.rotation.x = 0.2 * clamp01(1 - Math.abs(k + t - 12));
      group.rotation.y = yaw + (still ? 0 : Math.sin(time * 0.45) * 0.16 * (1 - near));
      renderer.render(scene, camera);
    };
    frame();

    return () => {
      cancelAnimationFrame(rafId);
      themeFnRef.current = null;
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      cloudGeo.dispose();
      cloudMat.dispose();
      dcTex.dispose();
      solid.geometry.dispose();
      solidMat.dispose();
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
      numTextures.forEach((t) => t.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [messages]);

  return <div ref={hostRef} className="story-canvas-host" aria-label="Interactive 3D story visualization" />;
}
