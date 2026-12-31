import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { BUTTERFLY_PATHS } from '../components/ButterflyLogo';

interface HeroLogo3DProps {
  isLight: boolean;
}

type ParticleLayer = 'wing' | 'ridge' | 'figure';

interface SamplePoint {
  x: number;
  y: number;
  layer: ParticleLayer;
}

function sampleHeroButterflyLayers(): SamplePoint[] {
  const w = 320;
  const h = 260;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx || typeof Path2D === 'undefined') {
    return [{ x: 0, y: 0, layer: 'wing' }];
  }

  // Fit 120x92 butterfly viewBox cleanly inside the 320x260 sample buffer
  const scale = Math.min((w * 0.92) / 120, (h * 0.92) / 92);
  const offsetX = (w - 120 * scale) / 2;
  const offsetY = (h - 92 * scale) / 2 - 4 * scale;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Color key channels: G=wing fill, B=bright ridge/veins, R=white figure
  for (const m of [0, 1]) {
    ctx.save();
    if (m) {
      ctx.translate(120, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = 'rgb(0, 180, 0)';
    ctx.fill(new Path2D(BUTTERFLY_PATHS.hindOuter));
    ctx.fill(new Path2D(BUTTERFLY_PATHS.foreOuter));

    // Inner facets brighter
    ctx.fillStyle = 'rgb(0, 220, 90)';
    ctx.fill(new Path2D(BUTTERFLY_PATHS.hindInner));
    ctx.fill(new Path2D(BUTTERFLY_PATHS.foreInner));

    // Engraved ridges & outer borders
    ctx.strokeStyle = 'rgb(0, 120, 255)';
    ctx.lineWidth = 2.0;
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreOuter));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindOuter));
    ctx.lineWidth = 1.4;
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinTop));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMain));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMid));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinLow));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindVein1));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindVein2));
    ctx.restore();
  }

  // Central sculpted human figure
  ctx.fillStyle = 'rgb(255, 255, 255)';
  ctx.fill(new Path2D(BUTTERFLY_PATHS.figureBody));
  ctx.beginPath();
  ctx.arc(
    BUTTERFLY_PATHS.head.cx,
    BUTTERFLY_PATHS.head.cy,
    BUTTERFLY_PATHS.head.r,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.restore();

  const data = ctx.getImageData(0, 0, w, h).data;
  const pts: SamplePoint[] = [];
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const idx = (py * w + px) * 4;
      const a = data[idx + 3]!;
      if (a < 110) continue;
      const r = data[idx]!;
      const b = data[idx + 2]!;
      const layer: ParticleLayer = r > 180 ? 'figure' : b > 170 ? 'ridge' : 'wing';
      // Normalized world coordinates centered at (0, 0), ~11.2 units wide
      const wx = ((px - w / 2) / w) * 11.4;
      const wy = ((h / 2 - py) / h) * 9.2;
      pts.push({ x: wx, y: wy, layer });
    }
  }
  return pts.length > 0 ? pts : [{ x: 0, y: 0, layer: 'wing' }];
}

/**
 * Giant interactive 3D particle butterfly-person centerpiece rendered in Three.js.
 * - Flaps organically in 3D Z-depth
 * - Responds to cursor proximity (particle repulsion + smooth 3D tilt)
 * - Blossoms radially in 3D depth on scroll down and reassembles on scroll up
 */
function drawButterflyVeil(canvas: HTMLCanvasElement, light: boolean) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof Path2D === 'undefined') {
    return;
  }
  ctx.clearRect(0, 0, w, h);

  const scale = Math.min((w * 0.92) / 120, (h * 0.92) / 92);
  const offsetX = (w - 120 * scale) / 2;
  const offsetY = (h - 92 * scale) / 2 - 4 * scale;

  const wingFill = light ? 'rgba(0, 87, 94, 0.24)' : 'rgba(0, 200, 210, 0.22)';
  const edgeCol = light ? 'rgba(0, 72, 80, 0.72)' : 'rgba(92, 255, 255, 0.78)';
  const figFill = light ? 'rgba(8, 37, 38, 0.42)' : 'rgba(240, 255, 255, 0.44)';

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const m of [0, 1]) {
    ctx.save();
    if (m) {
      ctx.translate(120, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = wingFill;
    ctx.fill(new Path2D(BUTTERFLY_PATHS.hindOuter));
    ctx.fill(new Path2D(BUTTERFLY_PATHS.foreOuter));

    ctx.strokeStyle = edgeCol;
    ctx.lineWidth = 1.25;
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindOuter));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreOuter));

    ctx.lineWidth = 0.85;
    ctx.globalAlpha = 0.65;
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinTop));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMain));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinMid));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.foreVeinLow));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindVein1));
    ctx.stroke(new Path2D(BUTTERFLY_PATHS.hindVein2));
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  ctx.fillStyle = figFill;
  ctx.fill(new Path2D(BUTTERFLY_PATHS.figureBody));
  ctx.beginPath();
  ctx.arc(
    BUTTERFLY_PATHS.head.cx,
    BUTTERFLY_PATHS.head.cy,
    BUTTERFLY_PATHS.head.r,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.restore();
}

export function HeroLogo3D({ isLight }: HeroLogo3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;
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
    renderer.domElement.className = 'hero-logo-3d-canvas';
    host.append(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
    camera.position.set(0, 0, 12.8);

    const group = new THREE.Group();
    scene.add(group);

    const samples = sampleHeroButterflyLayers();
    const ridgeSamples = samples.filter((s) => s.layer === 'ridge');
    const figureSamples = samples.filter((s) => s.layer === 'figure');
    const wingSamples = samples.filter((s) => s.layer === 'wing');

    const COUNT = 8000;
    const basePos = new Float32Array(COUNT * 3);
    const livePos = new Float32Array(COUNT * 3);
    const colors = new Float32Array(COUNT * 3);
    const layerTag = new Uint8Array(COUNT); // 0=wing, 1=ridge, 2=figure
    const seeds = new Float32Array(COUNT * 3);

    for (let i = 0; i < COUNT; i++) {
      let pick: SamplePoint;
      const roll = Math.random();
      if (roll < 0.2 && figureSamples.length > 0) {
        pick = figureSamples[(Math.random() * figureSamples.length) | 0]!;
        layerTag[i] = 2;
      } else if (roll < 0.56 && ridgeSamples.length > 0) {
        pick = ridgeSamples[(Math.random() * ridgeSamples.length) | 0]!;
        layerTag[i] = 1;
      } else if (wingSamples.length > 0) {
        pick = wingSamples[(Math.random() * wingSamples.length) | 0]!;
        layerTag[i] = 0;
      } else {
        pick = samples[(Math.random() * samples.length) | 0]!;
        layerTag[i] = pick.layer === 'figure' ? 2 : pick.layer === 'ridge' ? 1 : 0;
      }

      const jitter = layerTag[i] === 1 ? 0.028 : 0.058;
      const bx = pick.x + (Math.random() - 0.5) * jitter;
      const by = pick.y + (Math.random() - 0.5) * jitter;
      // Subtle cupped 3D curvature toward outer wingtips
      const wingDist = Math.abs(bx);
      const bz =
        (Math.random() - 0.5) * (layerTag[i] === 2 ? 0.36 : 0.28) +
        (layerTag[i] === 2 ? 0.38 : -wingDist * 0.07);

      const j = i * 3;
      basePos[j] = livePos[j] = bx;
      basePos[j + 1] = livePos[j + 1] = by;
      basePos[j + 2] = livePos[j + 2] = bz;

      seeds[j] = Math.random() - 0.5;
      seeds[j + 1] = Math.random() - 0.5;
      seeds[j + 2] = Math.random() - 0.5;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(livePos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // Crisp luminous dot sprite with a solid core so particles read boldly at hero scale
    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = dotCanvas.height = 64;
    const dotCtx = dotCanvas.getContext('2d');
    if (dotCtx) {
      const grad = dotCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.46, 'rgba(255,255,255,0.96)');
      grad.addColorStop(0.72, 'rgba(255,255,255,0.48)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      dotCtx.fillStyle = grad;
      dotCtx.fillRect(0, 0, 64, 64);
    }
    const dotTex = new THREE.CanvasTexture(dotCanvas);

    // Subtle engraved silhouette backing veil to keep wings crisp behind the larger dots
    const veilCanvas = document.createElement('canvas');
    veilCanvas.width = 640;
    veilCanvas.height = 520;
    drawButterflyVeil(veilCanvas, isLightRef.current);
    const veilTex = new THREE.CanvasTexture(veilCanvas);
    const veilMat = new THREE.MeshBasicMaterial({
      map: veilTex,
      transparent: true,
      opacity: isLightRef.current ? 0.55 : 0.62,
      depthWrite: false,
    });
    const veilMesh = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 9.2), veilMat);
    veilMesh.position.z = -0.18;
    group.add(veilMesh);

    const material = new THREE.PointsMaterial({
      size: isLightRef.current ? 0.275 : 0.255,
      map: dotTex,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: isLightRef.current ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    group.add(points);

    const applyTheme = (light: boolean) => {
      const wingCol = new THREE.Color(light ? 0x006f78 : 0x00d9e0);
      const ridgeCol = new THREE.Color(light ? 0x003c42 : 0x86ffff);
      const figCol = new THREE.Color(light ? 0x051c1d : 0xffffff);
      const cAttr = geometry.attributes.color as THREE.BufferAttribute;
      const cArr = cAttr.array as Float32Array;
      for (let i = 0; i < COUNT; i++) {
        const j = i * 3;
        const tag = layerTag[i]!;
        const c = tag === 2 ? figCol : tag === 1 ? ridgeCol : wingCol;
        const shade = tag === 0 ? 0.82 + (i % 5) * 0.045 : 1;
        cArr[j] = Math.min(1, c.r * shade);
        cArr[j + 1] = Math.min(1, c.g * shade);
        cArr[j + 2] = Math.min(1, c.b * shade);
      }
      cAttr.needsUpdate = true;
      material.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      material.size = light ? 0.275 : 0.255;
      drawButterflyVeil(veilCanvas, light);
      veilTex.needsUpdate = true;
      veilMat.opacity = light ? 0.55 : 0.62;
    };
    themeFnRef.current = applyTheme;
    applyTheme(isLightRef.current);

    let mx = 99;
    let my = 99;
    let targetYaw = 0;
    let targetPitch = 0;
    let yaw = 0;
    let pitch = 0;
    let dragX: number | null = null;
    let manualYaw = 0;

    const onDown = (e: PointerEvent) => {
      dragX = e.clientX;
    };
    const onUp = () => {
      dragX = null;
    };
    const onMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = 1 - ((e.clientY - rect.top) / rect.height) * 2;
      if (dragX !== null) {
        manualYaw += (e.clientX - dragX) * 0.008;
        dragX = e.clientX;
      }
      const halfH = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
      mx = nx * halfH * camera.aspect;
      my = ny * halfH;
      targetYaw = nx * 0.28;
      targetPitch = -ny * 0.16;
    };
    const onLeave = () => {
      mx = 99;
      my = 99;
      targetYaw = 0;
      targetPitch = 0;
    };

    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerup', onUp);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      // Frame the giant 11.4-unit wingspan boldly across desktop, tablet, and 360px phones
      camera.position.z = w < 520 ? 14.4 : w < 900 ? 12.2 : 10.2;
      camera.updateProjectionMatrix();
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(host);
    window.addEventListener('resize', resize);
    resize();

    let smoothScroll = 0;
    let rafId = 0;
    const frame = (now = 0) => {
      rafId = requestAnimationFrame(frame);
      const time = still ? 0 : now / 1000;
      const rawScroll = Math.max(
        0,
        Math.min(1, window.scrollY / Math.max(1, window.innerHeight * 0.82))
      );
      smoothScroll += (rawScroll - smoothScroll) * (still ? 1 : 0.1);

      const pAttr = geometry.attributes.position as THREE.BufferAttribute;
      const pArr = pAttr.array as Float32Array;
      const flapPhase = still ? 0 : Math.sin(time * 1.45);
      const swirl = smoothScroll * smoothScroll * (3 - 2 * smoothScroll);
      const swirlArc = Math.sin(Math.PI * Math.min(1, swirl * 1.05));

      for (let i = 0; i < COUNT; i++) {
        const j = i * 3;
        const bx = basePos[j]!;
        const by = basePos[j + 1]!;
        const bz = basePos[j + 2]!;
        const sx = seeds[j]!;
        const sy = seeds[j + 1]!;
        const sz = seeds[j + 2]!;
        const tag = layerTag[i]!;

        // 3D wingbeat flap (stronger toward wingtips, calm on the center figure)
        const wingDist = tag === 2 ? 0 : Math.abs(bx);
        let px = bx;
        let py = by;
        let pz = bz + wingDist * wingDist * flapPhase * 0.055;

        // Subtle organic shimmer
        if (!still) {
          px += Math.sin(time * 1.3 + i * 0.37) * 0.018;
          py += Math.cos(time * 1.1 + i * 0.29) * 0.018;
        }

        // Calm scroll-driven radial 3D blossom & depth drift (no anticlockwise spin)
        if (swirl > 0.002) {
          const radialLen = Math.hypot(bx, by) || 1;
          const dirX = bx / radialLen;
          const dirY = by / radialLen;
          const push = swirl * (2.6 + Math.abs(sx) * 4.8);
          px = bx + dirX * push + sx * swirl * 3.8;
          py = by + dirY * push * 0.85 + sy * swirl * 3.2 - swirl * 0.4;
          pz = bz + sz * swirlArc * 10.5 + swirl * 5.2;
        }

        // Interactive cursor repulsion when hovering the giant butterfly
        const dx = px - mx;
        const dy = py - my;
        const distSq = dx * dx + dy * dy;
        if (distSq < 2.6 && swirl < 0.45) {
          const push = (2.6 - distSq) * 0.28;
          px += dx * push;
          py += dy * push;
          pz += push * 0.6;
        }

        pArr[j] = px;
        pArr[j + 1] = py;
        pArr[j + 2] = pz;
      }
      pAttr.needsUpdate = true;

      yaw += (targetYaw + manualYaw - yaw) * 0.06;
      pitch += (targetPitch - pitch) * 0.06;
      group.rotation.y = yaw + (still ? 0 : Math.sin(time * 0.42) * 0.12);
      group.rotation.x = pitch + (still ? 0 : Math.cos(time * 0.36) * 0.04);
      group.position.y = (still ? 0 : Math.sin(time * 0.85) * 0.09) - swirl * 0.6;
      const baseSize = isLightRef.current ? 0.275 : 0.255;
      material.opacity = Math.max(0.06, 1 - swirl * 0.9);
      material.size = baseSize + swirlArc * 0.09;
      veilMat.opacity =
        (isLightRef.current ? 0.55 : 0.62) * Math.max(0, 1 - swirl * 2.1);
      veilMesh.visible = veilMat.opacity > 0.01;

      renderer.render(scene, camera);
    };
    frame();

    return () => {
      cancelAnimationFrame(rafId);
      themeFnRef.current = null;
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerup', onUp);
      host.removeEventListener('pointerdown', onDown);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      geometry.dispose();
      material.dispose();
      dotTex.dispose();
      veilMesh.geometry.dispose();
      veilMat.dispose();
      veilTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className="hero-logo-3d-host"
      aria-label="Interactive 3D particle VYRA butterfly emblem"
    >
      <span
        className="hero-logo-dock-anchor"
        data-hero-logo-target="true"
        aria-hidden="true"
      />
    </div>
  );
}
