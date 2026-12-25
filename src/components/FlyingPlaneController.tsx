import {
  useEffect,
  useImperativeHandle,
  useRef,
  forwardRef,
  type RefObject,
} from 'react';
import * as THREE from 'three';

export interface FlyingPlaneHandle {
  triggerFlight: () => void;
  cancelFlight: () => void;
}

interface FlyingPlaneControllerProps {
  isLight: boolean;
  onToggleTheme: () => void;
  switchRef: RefObject<HTMLButtonElement | null>;
  mode: 'intro' | 'app';
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Reuses the locked 3D plane, sitting/walking girl, falling stars, S-shaped
 * flight path, and animation timings verbatim from design/VYRA_3D_intro_v4.html.
 * Supports clean cancellation if Skip or a navigation tab is pressed mid-flight.
 */
export const FlyingPlaneController = forwardRef<
  FlyingPlaneHandle,
  FlyingPlaneControllerProps
>(function FlyingPlaneController({ isLight, onToggleTheme, switchRef, mode }, ref) {
  const planeRef = useRef<HTMLButtonElement | null>(null);
  const jetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const artRef = useRef<SVGSVGElement | null>(null);
  const herRef = useRef<SVGGElement | null>(null);
  const girlRef = useRef<SVGSVGElement | null>(null);

  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;

  const onToggleThemeRef = useRef(onToggleTheme);
  onToggleThemeRef.current = onToggleTheme;

  const busyRef = useRef(false);
  const flightTokenRef = useRef(0);
  const stopStarsRef = useRef<(() => void) | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const spawnedStarsRef = useRef<Set<HTMLElement>>(new Set());

  function resetVisualState() {
    if (flipTimerRef.current !== null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (stopStarsRef.current) {
      stopStarsRef.current();
      stopStarsRef.current = null;
    }
    spawnedStarsRef.current.forEach((star) => star.remove());
    spawnedStarsRef.current.clear();

    const plane = planeRef.current;
    const art = artRef.current;
    const her = herRef.current;
    const girl = girlRef.current;

    if (art) {
      if (typeof art.getAnimations === 'function') {
        art.getAnimations().forEach((a) => a.cancel());
      }
      art.style.transform = '';
    }
    if (plane && typeof plane.getAnimations === 'function') {
      plane.getAnimations().forEach((a) => a.cancel());
    }
    if (girl) {
      if (typeof girl.getAnimations === 'function') {
        girl.getAnimations().forEach((a) => a.cancel());
      }
      girl.classList.remove('walk');
      girl.style.display = 'none';
    }
    if (her) {
      her.style.display = '';
    }
    busyRef.current = false;
  }

  function cancelFlight() {
    if (!busyRef.current && flipTimerRef.current === null && !stopStarsRef.current) {
      return;
    }
    flightTokenRef.current += 1;
    resetVisualState();
  }

  function startStars(el: Element): () => void {
    let last = el.getBoundingClientRect().left;
    let side = 1;
    const timer = window.setInterval(() => {
      const r = el.getBoundingClientRect();
      const d = document.createElement('i');
      const z = 6 + Math.random() * 12;
      if (Math.abs(r.left - last) > 0.5) {
        side = r.left < last ? 1 : 0;
      }
      last = r.left;
      d.className = 'star';
      d.style.cssText = `left:${r.left + r.width * (side ? 0.8 + Math.random() * 0.35 : Math.random() * 0.35 - 0.15)}px;top:${r.top + r.height * Math.random()}px;width:${z}px;height:${z}px;background:${Math.random() < 0.6 ? 'var(--cyan)' : 'var(--text)'}`;
      document.body.append(d);
      spawnedStarsRef.current.add(d);
      if (typeof d.animate === 'function') {
        const anim = d.animate(
          [
            { opacity: 1, transform: 'none' },
            {
              opacity: 0,
              transform: `translate(${(Math.random() - 0.5) * 70}px,${20 + Math.random() * 60}px) rotate(180deg) scale(.2)`,
            },
          ],
          { duration: 1100, easing: 'ease-out' }
        );
        anim.onfinish = () => {
          spawnedStarsRef.current.delete(d);
          d.remove();
        };
      } else {
        spawnedStarsRef.current.delete(d);
        d.remove();
      }
    }, 35);

    return () => {
      window.clearInterval(timer);
    };
  }

  async function runFlight() {
    if (busyRef.current) {
      return;
    }
    const still = prefersReducedMotion();
    if (still || typeof Element.prototype.animate !== 'function') {
      onToggleThemeRef.current();
      return;
    }

    const plane = planeRef.current;
    const girl = girlRef.current;
    const art = artRef.current;
    const her = herRef.current;
    const swEl = switchRef.current;
    if (!plane || !girl || !art || !her || !swEl) {
      onToggleThemeRef.current();
      return;
    }

    busyRef.current = true;
    const token = ++flightTokenRef.current;
    const isCancelled = () => token !== flightTokenRef.current;

    const currentLight = isLightRef.current;
    const sw = swEl.getBoundingClientRect();
    const h = plane.getBoundingClientRect();
    const dockX = Math.max(4, sw.left - h.width - 44);
    const dockY = Math.max(2, sw.top + sw.height / 2 - h.height * 0.45);
    const dx = dockX - h.left;
    const dy = dockY - h.top;
    const ground = sw.bottom - 38;
    const seat: [number, number] = [dockX + h.width * 0.35, dockY - 4];
    const land: [number, number] = [dockX + h.width - 8, ground];
    const knob = (on: boolean): [number, number] => [
      sw.left + (on ? 35.5 : 15.5) - 31,
      ground,
    ];

    const move = (
      el: Element,
      frames: Array<[number, number, number?]>,
      ms: number
    ) =>
      el.animate(
        frames.map(([x, y, r = 0]) => ({
          transform: `translate(${x}px,${y}px) rotate(${r}deg)`,
        })),
        { duration: ms, easing: 'ease-in-out', fill: 'forwards' }
      ).finished.catch(() => undefined);

    const glide = (at: (t: number) => [number, number], ms: number) => {
      const body: Keyframe[] = [];
      const face: Keyframe[] = [];
      for (let i = 0; i <= 120; i++) {
        const t = i / 120;
        const [x, y] = at(t);
        const [xa, ya] = at(Math.max(0, t - 0.02));
        const [xb, yb] = at(Math.min(1, t + 0.02));
        const f = Math.max(-1, Math.min(1, (xb - xa) / 14));
        const tilt =
          Math.max(
            -18,
            Math.min(18, (Math.atan2(yb - ya, Math.abs(xb - xa) + 1) * 40) / Math.PI)
          ) * (f < 0 ? -1 : 1);
        body.push({ transform: `translate(${x}px,${y}px) rotate(${tilt}deg)` });
        face.push({
          transform: `scaleX(${Math.abs(f) < 0.15 ? (f < 0 ? -0.15 : 0.15) : f})`,
        });
      }
      art.animate(face, { duration: ms, fill: 'forwards' });
      return plane
        .animate(body, { duration: ms, fill: 'forwards' })
        .finished.catch(() => undefined);
    };

    const path = (e: number): [number, number] => [
      Math.max(
        8 - h.left,
        Math.min(
          window.innerWidth - h.right - 4,
          dx * e -
            window.innerWidth *
              (0.36 * Math.sin(Math.PI * e) + 0.3 * Math.sin(2 * Math.PI * e))
        )
      ),
      dy * e,
    ];
    const soft = (t: number) => (t + t * t * (3 - 2 * t)) / 2;

    stopStarsRef.current = startStars(plane);
    await glide((t) => path(soft(t)), 5200);
    if (stopStarsRef.current) {
      stopStarsRef.current();
      stopStarsRef.current = null;
    }
    if (isCancelled()) return;

    art.getAnimations().forEach((a) => {
      if (a.playState === 'finished') a.cancel();
    });
    art.style.transform = 'scaleX(1)';
    her.style.display = 'none';
    girl.style.display = 'block';

    await move(girl, [seat, [land[0] - 4, seat[1] - 18, 8], land], 550);
    if (isCancelled()) return;

    girl.classList.add('walk');
    await move(girl, [land, knob(currentLight)], 800);
    girl.classList.remove('walk');
    if (isCancelled()) return;

    const nextLight = !currentLight;
    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = null;
      if (!isCancelled()) {
        onToggleThemeRef.current();
      }
    }, 150);

    await move(girl, [knob(currentLight), knob(nextLight)], 550);
    if (isCancelled()) return;

    stopStarsRef.current = startStars(girl);
    girl.classList.add('walk');
    await move(girl, [knob(nextLight), land], 800);
    girl.classList.remove('walk');
    if (isCancelled()) return;

    await move(girl, [land, [seat[0] + 20, seat[1] - 24, -8], seat], 550);
    if (stopStarsRef.current) {
      stopStarsRef.current();
      stopStarsRef.current = null;
    }
    if (isCancelled()) return;

    girl.style.display = 'none';
    her.style.display = '';

    stopStarsRef.current = startStars(plane);
    await glide((t) => path(1 - soft(t)), 3200);
    if (stopStarsRef.current) {
      stopStarsRef.current();
      stopStarsRef.current = null;
    }
    if (isCancelled()) return;

    resetVisualState();
  }

  useImperativeHandle(ref, () => ({
    triggerFlight: () => {
      void runFlight();
    },
    cancelFlight,
  }));

  // 3D jet plane rendered with exact geometry and materials from reference
  useEffect(() => {
    const canvas = jetCanvasRef.current;
    const art = artRef.current;
    if (!canvas || !art) {
      return;
    }

    let jr: THREE.WebGLRenderer;
    try {
      jr = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    } catch {
      return;
    }

    const js = new THREE.Scene();
    const jc = new THREE.PerspectiveCamera(25, 140 / 92, 1, 600);
    const jet = new THREE.Group();
    const body = new THREE.Group();

    jr.setSize(354, 233, false);
    jc.position.set(70, -46, 208);
    jet.position.set(70, -62, 0);
    jet.add(body);
    js.add(jet, new THREE.HemisphereLight(0xffffff, 0x0a4a55, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 0.8);
    key.position.set(40, 80, 90);
    js.add(key);

    const skin = new THREE.MeshPhongMaterial({
      color: 0x00e5ee,
      shininess: 90,
      specular: 0xffffff,
    });
    const trim = new THREE.MeshPhongMaterial({ color: 0x00909c, shininess: 60 });
    const glass = new THREE.MeshPhongMaterial({
      color: 0x06333a,
      shininess: 120,
      specular: 0xffffff,
    });

    const add = (
      geom: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number
    ) => {
      const o = new THREE.Mesh(geom, mat);
      o.position.set(x, y, z);
      body.add(o);
      return o;
    };

    add(new THREE.CylinderGeometry(12, 12, 74, 32), skin, 0, 0, 0).rotation.z =
      Math.PI / 2;
    add(new THREE.SphereGeometry(12, 32, 20), skin, 37, 0, 0).scale.x = 1.9;
    add(new THREE.CylinderGeometry(12, 3, 34, 32), skin, -54, 0, 0).rotation.z =
      -Math.PI / 2;

    const slab = (pts: Array<[number, number]>, depth: number) => {
      const h = new THREE.Shape();
      pts.forEach((p, i) => (i ? h.lineTo(p[0], p[1]) : h.moveTo(p[0], p[1])));
      return new THREE.ExtrudeGeometry(h, {
        depth,
        bevelThickness: 0.8,
        bevelSize: 0.8,
        bevelSegments: 2,
      });
    };

    for (const z of [1, -1]) {
      const w = add(
        slab(
          [
            [14, 0],
            [-20, 44],
            [-34, 44],
            [-14, 0],
          ],
          2
        ),
        trim,
        0,
        -4,
        z * 6
      );
      w.rotation.x = (z * Math.PI) / 2;
      const t = add(
        slab(
          [
            [-48, 0],
            [-64, 20],
            [-72, 20],
            [-64, 0],
          ],
          1.5
        ),
        trim,
        0,
        1,
        z * 2
      );
      t.rotation.x = (z * Math.PI) / 2;
      add(
        new THREE.CylinderGeometry(4.5, 4, 16, 20),
        skin,
        -6,
        -11,
        z * 24
      ).rotation.z = Math.PI / 2;
      for (const x of [-14, -1, 12, 25]) {
        add(new THREE.SphereGeometry(2.6, 14, 10), glass, x, 2, z * 11.4).scale.z =
          0.4;
      }
    }
    add(
      slab(
        [
          [-44, 8],
          [-64, 36],
          [-74, 36],
          [-66, 6],
        ],
        2
      ),
      skin,
      0,
      0,
      -1
    );

    let rafId = 0;
    const renderFrame = () => {
      rafId = requestAnimationFrame(renderFrame);
      const m = getComputedStyle(art).transform;
      const a = Math.max(
        -1,
        Math.min(1, m === 'none' || !m ? 1 : parseFloat(m.slice(7)) || 1)
      );
      jet.rotation.y = Math.acos(a) - 0.4 * a;
      jet.rotation.x = 0.2;
      const light = isLightRef.current;
      skin.color.set(light ? 0x007983 : 0x00e5ee);
      trim.color.set(light ? 0x004c53 : 0x00909c);
      jr.render(js, jc);
    };
    renderFrame();

    return () => {
      cancelAnimationFrame(rafId);
      body.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
      skin.dispose();
      trim.dispose();
      glass.dispose();
      jr.dispose();
      resetVisualState();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <button
        ref={planeRef}
        id="fly"
        type="button"
        className={mode === 'app' ? 'fly-app-mode' : undefined}
        aria-label={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
        onClick={() => void runFlight()}
      >
        <canvas ref={jetCanvasRef} id="jet" width="354" height="233" />
        <svg ref={artRef} viewBox="0 0 140 92" aria-hidden="true">
          <g ref={herRef} id="her">
            <g transform="translate(48 6) scale(1.15)">
              <path
                d="M19 -1C7 -1 3 8 4 17C5 25 -1 28 1 34C7 36 12 31 12 25L27 24C28 31 33 34 39 31C34 28 35 22 34 14C33 4 28 -1 19 -1Z"
                fill="#5A2A55"
              />
              <path d="M15 25Q19 28 23 25L31 39Q19 44 7 39Z" fill="#FF7FB0" />
              <path
                d="M15 25L19 29L23 25"
                fill="none"
                stroke="#FFF"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <ellipse cx="19" cy="14" rx="11" ry="11.5" fill="#FFD9C0" />
              <path
                d="M8 14C6 3 15 0 21 1C29 2 32 8 30 16C25 13 22 10 20 6C17 11 13 13 8 14Z"
                fill="#5A2A55"
              />
              <g fill="#2A1830">
                <ellipse cx="14.8" cy="16" rx="2.3" ry="2.9" />
                <ellipse cx="24" cy="16" rx="2.3" ry="2.9" />
              </g>
              <g fill="#FFF">
                <circle cx="15.6" cy="14.9" r="1" />
                <circle cx="24.8" cy="14.9" r="1" />
                <circle cx="14.1" cy="17.4" r=".5" />
                <circle cx="23.3" cy="17.4" r=".5" />
              </g>
              <path
                d="M12.6 14L10.8 12.6M26.2 14L28 12.6M17.3 21.3Q19.4 23.6 21.6 21.3"
                fill="none"
                stroke="#2A1830"
                strokeWidth="1"
                strokeLinecap="round"
              />
              <g fill="#FF6F9C" opacity=".6">
                <ellipse cx="11.6" cy="20" rx="2.4" ry="1.5" />
                <ellipse cx="27.2" cy="20" rx="2.4" ry="1.5" />
              </g>
              <path
                d="M27 3C23 -3 20 1 24 4C21 8 26 9 27 5C29 9 34 7 30 4C34 0 29 -3 27 3Z"
                fill="#00FFFF"
              />
              <circle cx="27" cy="4" r="1.6" fill="#FFF" />
              <path
                d="M24 29Q30 28 33 22"
                fill="none"
                stroke="#FFD9C0"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M20 39H34L38 49"
                fill="none"
                stroke="#FFD9C0"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="39" cy="50" r="3" fill="#FF7FB0" />
            </g>
          </g>
        </svg>
      </button>

      <svg ref={girlRef} id="girl" viewBox="0 -3 40 55" aria-hidden="true">
        <g>
          <path className="leg" d="M15 38V49" stroke="#FFD6B8" />
          <path className="leg two" d="M23 38V49" stroke="#FFD6B8" />
        </g>
        <path
          d="M19 -1C7 -1 3 8 4 17C5 25 -1 28 1 34C7 36 12 31 12 25L27 24C28 31 33 34 39 31C34 28 35 22 34 14C33 4 28 -1 19 -1Z"
          fill="#5A2A55"
        />
        <path d="M15 25Q19 28 23 25L31 39Q19 44 7 39Z" fill="#FF7FB0" />
        <path
          d="M15 25L19 29L23 25"
          fill="none"
          stroke="#FFF"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <ellipse cx="19" cy="14" rx="11" ry="11.5" fill="#FFD9C0" />
        <path
          d="M8 14C6 3 15 0 21 1C29 2 32 8 30 16C25 13 22 10 20 6C17 11 13 13 8 14Z"
          fill="#5A2A55"
        />
        <g fill="#2A1830">
          <ellipse cx="14.8" cy="16" rx="2.3" ry="2.9" />
          <ellipse cx="24" cy="16" rx="2.3" ry="2.9" />
        </g>
        <g fill="#FFF">
          <circle cx="15.6" cy="14.9" r="1" />
          <circle cx="24.8" cy="14.9" r="1" />
          <circle cx="14.1" cy="17.4" r=".5" />
          <circle cx="23.3" cy="17.4" r=".5" />
        </g>
        <path
          d="M12.6 14L10.8 12.6M26.2 14L28 12.6M17.3 21.3Q19.4 23.6 21.6 21.3"
          fill="none"
          stroke="#2A1830"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <g fill="#FF6F9C" opacity=".6">
          <ellipse cx="11.6" cy="20" rx="2.4" ry="1.5" />
          <ellipse cx="27.2" cy="20" rx="2.4" ry="1.5" />
        </g>
        <path
          d="M27 3C23 -3 20 1 24 4C21 8 26 9 27 5C29 9 34 7 30 4C34 0 29 -3 27 3Z"
          fill="#00FFFF"
        />
        <circle cx="27" cy="4" r="1.6" fill="#FFF" />
        <path
          d="M24 29Q30 28 33 22"
          fill="none"
          stroke="#FFD9C0"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>
    </>
  );
});
