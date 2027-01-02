import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { EvidenceChainBlock, EvidenceChainModel } from '../crypto/chainModel';

interface EvidenceChain3DProps {
  model: EvidenceChainModel;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onWebGLUnavailable: () => void;
  reducedMotion: boolean;
}

function readCssColor(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return val || fallback;
}

function createBlockLabelSprite(
  title: string,
  subtitle: string,
  textColor: string,
  mutedColor: string,
  bgColor: string,
  borderColor: string
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const width = 220;
  const height = 74;
  canvas.width = width;
  canvas.height = height;

  if (ctx) {
    ctx.fillStyle = bgColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 3;
    ctx.fillRect(2, 2, width - 4, height - 4);
    ctx.strokeRect(2, 2, width - 4, height - 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textColor;
    ctx.font = '700 22px sans-serif';
    ctx.fillText(title, width / 2, 26);
    ctx.fillStyle = mutedColor;
    ctx.font = '400 17px sans-serif';
    ctx.fillText(subtitle, width / 2, 52);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.9, 0.64, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * Second approved VYRA 3D scene (`three@0.128.0`): solid sequential evidence
 * blocks linked chronologically, visibly breaking at the first altered record.
 * Disposes every geometry, material, texture, and renderer on unmount.
 */
export default function EvidenceChain3D({
  model,
  selectedId,
  onSelect,
  onWebGLUnavailable,
  reducedMotion,
}: EvidenceChain3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panXRef = useRef(0);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onUnavailableRef = useRef(onWebGLUnavailable);
  onUnavailableRef.current = onWebGLUnavailable;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onUnavailableRef.current();
      return;
    }

    const width = Math.max(260, container.clientWidth || 640);
    const height = 280;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 200);
    const span = Math.max(6, model.blocks.length * 2.6);
    const maxPan = model.blocks.length > 3 ? span / 2 : 0;
    panXRef.current = Math.max(-maxPan, Math.min(maxPan, panXRef.current));
    camera.position.set(
      panXRef.current,
      2.8,
      Math.min(18, Math.max(7.5, span * 0.72))
    );
    camera.lookAt(panXRef.current, -0.25, 0);

    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    keyLight.position.set(5, 9, 8);
    scene.add(ambient, keyLight);

    const bgColor = readCssColor('--surface', '#071717');
    const textColor = readCssColor('--text', '#F0FFFF');
    const mutedColor = readCssColor('--muted', '#9CC4C4');
    const cyanColor = readCssColor('--cyan', '#00FFFF');
    const lineColor = readCssColor('--line', '#1C3A3A');
    const successColor = readCssColor('--color-success', '#5CE08A');
    const dangerColor = readCssColor('--color-danger', '#FF8272');
    const warningColor = readCssColor('--color-warning', '#FFC857');

    const disposables: Array<{ dispose: () => void }> = [];
    const pickTargets: THREE.Object3D[] = [];

    const blockGeo = new THREE.BoxGeometry(1.75, 1.05, 1.1);
    const edgeGeo = new THREE.EdgesGeometry(blockGeo);
    const linkGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.85, 8);
    linkGeo.rotateZ(Math.PI / 2);
    disposables.push(blockGeo, edgeGeo, linkGeo);

    const colorForBlock = (block: EvidenceChainBlock): string => {
      if (block.status === 'broken') return dangerColor;
      if (block.status === 'after_break') return warningColor;
      if (block.status === 'verified') return successColor;
      return lineColor;
    };

    model.blocks.forEach((block, idx) => {
      const isSelected = block.id === selectedId;
      const accent = colorForBlock(block);
      const [bx, by, bz] = block.position;

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(bgColor),
        emissive: new THREE.Color(isSelected ? cyanColor : accent),
        emissiveIntensity: isSelected ? 0.42 : block.status === 'broken' ? 0.35 : 0.14,
        roughness: 0.48,
        metalness: 0.18,
      });
      const mesh = new THREE.Mesh(blockGeo, mat);
      mesh.position.set(bx, by, bz);
      if (block.status === 'broken') {
        mesh.rotation.z = -0.14;
      }
      mesh.userData = { blockId: block.id };
      scene.add(mesh);
      pickTargets.push(mesh);
      disposables.push(mat);

      const edgeMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(isSelected ? cyanColor : accent),
      });
      const edges = new THREE.LineSegments(edgeGeo, edgeMat);
      mesh.add(edges);
      disposables.push(edgeMat);

      const sprite = createBlockLabelSprite(
        block.id,
        block.status === 'broken'
          ? 'BROKEN'
          : block.isProtected
            ? 'Protected'
            : block.typeLabel.slice(0, 16),
        textColor,
        block.status === 'broken' ? dangerColor : mutedColor,
        bgColor,
        isSelected ? cyanColor : accent
      );
      sprite.position.set(bx, by + 1.05, bz);
      sprite.userData = { blockId: block.id };
      scene.add(sprite);
      pickTargets.push(sprite);
      if (sprite.material.map) {
        disposables.push(sprite.material.map);
      }
      disposables.push(sprite.material);

      // Draw sequential chain link between block[idx-1] and block[idx]
      if (idx > 0) {
        const prev = model.blocks[idx - 1]!;
        if (block.linkedToPrevious) {
          const linkMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(block.status === 'verified' ? successColor : mutedColor),
          });
          const link = new THREE.Mesh(linkGeo, linkMat);
          link.position.set(
            (prev.position[0] + bx) / 2,
            (prev.position[1] + by) / 2,
            0
          );
          scene.add(link);
          disposables.push(linkMat);
        } else if (block.status === 'broken') {
          // Draw visibly snapped gap marker in danger color
          const stubGeo = new THREE.BoxGeometry(0.28, 0.08, 0.08);
          const stubMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(dangerColor),
          });
          const stubLeft = new THREE.Mesh(stubGeo, stubMat);
          stubLeft.position.set(prev.position[0] + 1.08, prev.position[1], 0);
          const stubRight = new THREE.Mesh(stubGeo, stubMat);
          stubRight.position.set(bx - 1.12, by, 0);
          stubRight.rotation.z = -0.35;
          scene.add(stubLeft, stubRight);
          disposables.push(stubGeo, stubMat);
        }
      }
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false;
    let moved = false;
    let lastX = 0;

    const handlePointerDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      lastX = e.clientX;
    };
    let rafId = 0;
    const renderFrame = () => {
      renderer.render(scene, camera);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      if (Math.abs(dx) > 3) moved = true;
      lastX = e.clientX;
      if (model.blocks.length > 3) {
        const nextPan = Math.max(
          -maxPan,
          Math.min(maxPan, panXRef.current - dx * 0.025)
        );
        if (nextPan !== panXRef.current) {
          panXRef.current = nextPan;
          camera.position.x = nextPan;
          camera.lookAt(nextPan, -0.25, 0);
          renderFrame();
        }
      }
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (moved) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickTargets, false);
      const hitId = hits[0]?.object?.userData?.blockId;
      if (typeof hitId === 'string') {
        onSelectRef.current(hitId);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);

    renderFrame();

    if (!reducedMotion && model.blocks.some((b) => b.status === 'broken')) {
      const started = performance.now();
      const tick = () => {
        const t = (performance.now() - started) / 1000;
        const pulse = 0.25 + 0.18 * Math.sin(t * 3.0);
        scene.traverse((obj) => {
          if (
            obj instanceof THREE.Mesh &&
            obj.material instanceof THREE.MeshStandardMaterial &&
            obj.userData?.blockId === model.brokenAtId
          ) {
            obj.material.emissiveIntensity = pulse;
          }
        });
        renderFrame();
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    const handleResize = () => {
      const nextW = Math.max(260, container.clientWidth || 640);
      camera.aspect = nextW / height;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, height);
      renderFrame();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [model, selectedId, reducedMotion]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="Interactive 3D evidence hash chain"
      style={{
        width: '100%',
        height: '280px',
        borderRadius: '8px',
        border: '1px solid var(--line)',
        background: 'var(--bg)',
        overflow: 'hidden',
        cursor: model.blocks.length > 3 ? 'grab' : 'pointer',
      }}
    />
  );
}
