import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type {
  AttackGraphModel,
  GraphNode,
  LeadEdge,
} from '../linking/graphModel';

interface AttackGraph3DProps {
  model: AttackGraphModel;
  visibleLeadCount: number;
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

function createLabelSprite(
  text: string,
  color: string,
  bg: string,
  border: string,
  opacity: number
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const fontSize = 26;
  const padX = 14;
  const padY = 8;

  if (ctx) {
    ctx.font = `700 ${fontSize}px sans-serif`;
    const metrics = ctx.measureText(text);
    const width = Math.max(64, Math.ceil(metrics.width + padX * 2));
    const height = fontSize + padY * 2;
    canvas.width = width;
    canvas.height = height;

    ctx.font = `700 ${fontSize}px sans-serif`;
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.fillRect(1, 1, width - 2, height - 2);
    ctx.strokeRect(1, 1, width - 2, height - 2);
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, width / 2, height / 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  const aspect = canvas.height > 0 ? canvas.width / canvas.height : 2.5;
  const worldHeight = 0.34;
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function nodeShortLabel(node: GraphNode): string {
  if (node.kind === 'account') {
    return node.sublabel; // @handle
  }
  if (node.kind === 'media') {
    return 'Image';
  }
  return node.label; // "Message N, time" — never message text
}

/**
 * Computes which nodes, leads, and structural edges stay highlighted when the
 * user selects an account diamond, a simulated midpoint diamond, or a lead.
 */
function computeHighlightSets(
  model: AttackGraphModel,
  leadsToDraw: LeadEdge[],
  selectedId: string | null
): {
  nodeIds: Set<string>;
  leadIds: Set<string>;
  structuralIds: Set<string>;
} | null {
  if (!selectedId) {
    return null;
  }

  const nodeIds = new Set<string>();
  const leadIds = new Set<string>();
  const structuralIds = new Set<string>();

  const selectedLead = leadsToDraw.find((l) => l.id === selectedId);
  if (selectedLead) {
    leadIds.add(selectedLead.id);
    nodeIds.add(selectedLead.sourceId);
    nodeIds.add(selectedLead.targetId);
    for (const mid of selectedLead.messageIds) {
      nodeIds.add(`msg:${mid}`);
    }
    for (const imgId of selectedLead.mediaIds) {
      nodeIds.add(`med:${imgId}`);
    }
    for (const s of model.structuralEdges) {
      if (nodeIds.has(s.sourceId) && nodeIds.has(s.targetId)) {
        structuralIds.add(s.id);
      }
    }
    return { nodeIds, leadIds, structuralIds };
  }

  const selectedNode = model.nodes.find((n) => n.id === selectedId);
  if (!selectedNode) {
    return null;
  }

  nodeIds.add(selectedNode.id);

  if (selectedNode.kind === 'account') {
    for (const lead of leadsToDraw) {
      if (
        lead.sourceId === selectedNode.id ||
        lead.targetId === selectedNode.id
      ) {
        leadIds.add(lead.id);
        nodeIds.add(lead.sourceId);
        nodeIds.add(lead.targetId);
        for (const mid of lead.messageIds) {
          nodeIds.add(`msg:${mid}`);
        }
        for (const imgId of lead.mediaIds) {
          nodeIds.add(`med:${imgId}`);
        }
      }
    }
    for (const s of model.structuralEdges) {
      if (s.sourceId === selectedNode.id || s.targetId === selectedNode.id) {
        structuralIds.add(s.id);
        nodeIds.add(s.sourceId);
        nodeIds.add(s.targetId);
      }
    }
    for (const s of model.structuralEdges) {
      if (nodeIds.has(s.sourceId) && nodeIds.has(s.targetId)) {
        structuralIds.add(s.id);
      }
    }
    return { nodeIds, leadIds, structuralIds };
  }

  for (const s of model.structuralEdges) {
    if (s.sourceId === selectedNode.id || s.targetId === selectedNode.id) {
      structuralIds.add(s.id);
      nodeIds.add(s.sourceId);
      nodeIds.add(s.targetId);
    }
  }
  return { nodeIds, leadIds, structuralIds };
}

function buildLeadLine(
  lead: LeadEdge,
  posById: Map<string, THREE.Vector3>,
  color: string,
  simColor: string,
  isSelected: boolean,
  dimmed: boolean
): THREE.Group {
  const group = new THREE.Group();
  const start = posById.get(lead.sourceId);
  const end = posById.get(lead.targetId);
  if (!start || !end) {
    return group;
  }

  const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
  mid.y += 0.65;
  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  const baseColor = lead.isSimulated ? simColor : color;
  const lineOpacity = dimmed ? 0.14 : isSelected ? 1 : 0.9;

  if (lead.strength === 'strong') {
    const tubeGeo = new THREE.TubeGeometry(
      curve,
      24,
      isSelected ? 0.085 : 0.06,
      8,
      false
    );
    const tubeMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: lineOpacity,
    });
    const mesh = new THREE.Mesh(tubeGeo, tubeMat);
    mesh.userData = { selectId: lead.id };
    group.add(mesh);
  } else {
    const points = curve.getPoints(32);
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineDashedMaterial({
      color: baseColor,
      dashSize: lead.strength === 'moderate' ? 0.3 : 0.08,
      gapSize: 0.14,
      transparent: true,
      opacity: lineOpacity,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    line.userData = { selectId: lead.id };
    group.add(line);
  }

  // Distinct second offset dashed line + midpoint wireframe diamond for Simulated links
  if (lead.isSimulated) {
    const offsetMid = mid.clone();
    offsetMid.y += 0.2;
    const offsetCurve = new THREE.QuadraticBezierCurve3(start, offsetMid, end);
    const offsetGeo = new THREE.BufferGeometry().setFromPoints(
      offsetCurve.getPoints(32)
    );
    const offsetMat = new THREE.LineDashedMaterial({
      color: simColor,
      dashSize: 0.16,
      gapSize: 0.16,
      transparent: true,
      opacity: dimmed ? 0.12 : isSelected ? 0.95 : 0.72,
    });
    const offsetLine = new THREE.Line(offsetGeo, offsetMat);
    offsetLine.computeLineDistances();
    offsetLine.userData = { selectId: lead.id };
    group.add(offsetLine);

    const markerGeo = new THREE.OctahedronGeometry(0.16, 0);
    const markerMat = new THREE.MeshBasicMaterial({
      color: simColor,
      wireframe: true,
      transparent: true,
      opacity: dimmed ? 0.16 : 1,
    });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.copy(curve.getPoint(0.5));
    marker.userData = { selectId: lead.id };
    group.add(marker);
  }

  // Invisible wider hit tube so clicking lines is effortless
  const hitGeo = new THREE.TubeGeometry(curve, 16, 0.18, 6, false);
  const hitMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.userData = { selectId: lead.id };
  group.add(hitMesh);

  return group;
}

export default function AttackGraph3D({
  model,
  visibleLeadCount,
  selectedId,
  onSelect,
  onWebGLUnavailable,
  reducedMotion,
}: AttackGraph3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoomDistance, setZoomDistance] = useState(9.0);
  const [rotation, setRotation] = useState<{ yaw: number; pitch: number }>({
    yaw: 0.45,
    pitch: 0.42,
  });
  const rotationRef = useRef(rotation);
  const zoomRef = useRef(zoomDistance);
  rotationRef.current = rotation;
  zoomRef.current = zoomDistance;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onWebGLUnavailable();
      return;
    }

    const computeSize = () => {
      const w = Math.max(280, container.clientWidth || 840);
      const h = Math.max(380, Math.min(540, Math.round(w * 0.6)));
      return { width: w, height: h };
    };

    const { width, height } = computeSize();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = `${height}px`;
    renderer.domElement.style.touchAction = 'pan-y';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);

    const cyan = readCssColor('--cyan', '#00FFFF');
    const lineColor = readCssColor('--line', '#1C3A3A');
    const surfaceColor = readCssColor('--surface', '#071717');
    const textColor = readCssColor('--text', '#F0FFFF');
    const mutedColor = readCssColor('--muted', '#9CC4C4');
    const warningColor = readCssColor('--color-warning', '#FFC857');

    const leadsToDraw = reducedMotion
      ? model.leadEdges
      : model.leadEdges.slice(0, visibleLeadCount);

    const highlights = computeHighlightSets(model, leadsToDraw, selectedId);

    const posById = new Map<string, THREE.Vector3>();
    const pickTargets: THREE.Object3D[] = [];
    const disposables: Array<{ dispose: () => void }> = [];

    for (const node of model.nodes) {
      const pos = new THREE.Vector3(...node.position);
      posById.set(node.id, pos);
      const isSelected = selectedId === node.id;
      const dimmed = Boolean(highlights && !highlights.nodeIds.has(node.id));

      let geo: THREE.BufferGeometry;
      let color = textColor;
      let wireframe = false;

      if (node.kind === 'account') {
        geo = new THREE.OctahedronGeometry(isSelected ? 0.36 : 0.28, 0);
        color = node.hasLead ? cyan : mutedColor;
      } else if (node.kind === 'message') {
        geo = new THREE.BoxGeometry(
          isSelected ? 0.26 : 0.2,
          isSelected ? 0.26 : 0.2,
          isSelected ? 0.26 : 0.2
        );
        color = node.isHeld ? warningColor : textColor;
      } else {
        geo = new THREE.CylinderGeometry(
          isSelected ? 0.26 : 0.2,
          isSelected ? 0.26 : 0.2,
          0.1,
          6
        );
        color = node.isSimulated ? warningColor : cyan;
        wireframe = node.isSimulated;
      }

      const mat = new THREE.MeshBasicMaterial({
        color,
        wireframe,
        transparent: true,
        opacity: dimmed ? 0.14 : isSelected ? 1 : node.hasLead ? 0.94 : 0.78,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.userData = { selectId: node.id };
      scene.add(mesh);
      pickTargets.push(mesh);
      disposables.push(geo, mat);

      // Billboard sprite label always stays readable while rotating
      const labelSprite = createLabelSprite(
        nodeShortLabel(node),
        color,
        surfaceColor,
        isSelected ? cyan : lineColor,
        dimmed ? 0.16 : 0.94
      );
      labelSprite.position.set(
        pos.x,
        pos.y + (node.kind === 'account' ? 0.56 : 0.42),
        pos.z
      );
      labelSprite.userData = { selectId: node.id };
      scene.add(labelSprite);
      pickTargets.push(labelSprite);
      if (labelSprite.material.map) {
        disposables.push(labelSprite.material.map);
      }
      disposables.push(labelSprite.material);

      if (isSelected) {
        const ringGeo = new THREE.RingGeometry(0.36, 0.44, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: cyan,
          side: THREE.DoubleSide,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.copy(pos);
        ring.lookAt(camera.position);
        scene.add(ring);
        disposables.push(ringGeo, ringMat);
      }
    }

    // Structural lines: clearly visible muted straight lines (distinct from lead tubes/dashes/dots)
    for (const edge of model.structuralEdges) {
      const start = posById.get(edge.sourceId);
      const end = posById.get(edge.targetId);
      if (!start || !end) {
        continue;
      }
      const dimmed = Boolean(
        highlights && !highlights.structuralIds.has(edge.id)
      );
      const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
      const mat = new THREE.LineBasicMaterial({
        color: mutedColor,
        transparent: true,
        opacity: dimmed
          ? 0.08
          : edge.style === 'message_media'
            ? 0.72
            : 0.68,
      });
      scene.add(new THREE.Line(geo, mat));
      disposables.push(geo, mat);
    }

    // Lead lines: NO moving particles; revealed one by one in evidence order
    for (const lead of leadsToDraw) {
      const dimmed = Boolean(highlights && !highlights.leadIds.has(lead.id));
      const group = buildLeadLine(
        lead,
        posById,
        cyan,
        warningColor,
        selectedId === lead.id,
        dimmed
      );
      scene.add(group);
      group.traverse((child) => {
        if (child.userData && child.userData.selectId) {
          pickTargets.push(child);
        }
      });
    }

    const updateCamera = () => {
      const { yaw, pitch } = rotationRef.current;
      const dist = zoomRef.current;
      const clampedPitch = Math.max(-1.1, Math.min(1.2, pitch));
      camera.position.set(
        Math.sin(yaw) * Math.cos(clampedPitch) * dist,
        Math.sin(clampedPitch) * dist,
        Math.cos(yaw) * Math.cos(clampedPitch) * dist
      );
      camera.lookAt(0, 0, 0);
    };

    let rafId: number | null = null;
    let isVisible = true;
    let isPageVisible = document.visibilityState === 'visible';
    let needsRender = true;

    const renderOnce = () => {
      updateCamera();
      renderer.render(scene, camera);
      needsRender = false;
    };

    const scheduleRender = () => {
      needsRender = true;
      if (!isVisible || !isPageVisible || rafId !== null) {
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (needsRender && isVisible && isPageVisible) {
          renderOnce();
        }
      });
    };

    renderOnce();

    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      moved = false;
      lastX = event.clientX;
      lastY = event.clientY;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) {
        return;
      }
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        moved = true;
      }
      lastX = event.clientX;
      lastY = event.clientY;
      rotationRef.current = {
        yaw: rotationRef.current.yaw - dx * 0.008,
        pitch: Math.max(
          -1.1,
          Math.min(1.2, rotationRef.current.pitch + dy * 0.006)
        ),
      };
      scheduleRender();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (dragging && !moved) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(pickTargets, false);
        const firstId = hits[0]?.object.userData?.selectId as string | undefined;
        if (firstId) {
          onSelect(firstId);
        }
      }
      dragging = false;
      setRotation({ ...rotationRef.current });
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const next = Math.max(
        4.5,
        Math.min(16, zoomRef.current + event.deltaY * 0.01)
      );
      zoomRef.current = next;
      setZoomDistance(next);
      scheduleRender();
    };

    const onResize = () => {
      const next = computeSize();
      camera.aspect = next.width / next.height;
      camera.updateProjectionMatrix();
      renderer.setSize(next.width, next.height);
      renderer.domElement.style.height = `${next.height}px`;
      scheduleRender();
    };

    const onVisibility = () => {
      isPageVisible = document.visibilityState === 'visible';
      if (isPageVisible && isVisible && needsRender) {
        scheduleRender();
      } else if (!isPageVisible && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        isVisible = entries.some((e) => e.isIntersecting);
        if (isVisible && isPageVisible && needsRender) {
          scheduleRender();
        } else if (!isVisible && rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      });
      observer.observe(container);
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      observer?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
    };
  }, [
    model,
    visibleLeadCount,
    selectedId,
    onSelect,
    onWebGLUnavailable,
    reducedMotion,
  ]);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => setZoomDistance((z) => Math.max(4.5, z - 1.2))}
        >
          Zoom in
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => setZoomDistance((z) => Math.min(16, z + 1.2))}
        >
          Zoom out
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => {
            setRotation({ yaw: 0.45, pitch: 0.42 });
            setZoomDistance(9.0);
          }}
        >
          Reset view
        </button>
        <span className="message-meta-inline">
          Drag to rotate · Ctrl+scroll or buttons to zoom · No auto-spin
        </span>
      </div>
      <div
        ref={containerRef}
        className="state-panel"
        style={{
          padding: 0,
          width: '100%',
          maxWidth: '100%',
          overflow: 'hidden',
          touchAction: 'pan-y',
        }}
        aria-label="Interactive 3D attack graph"
      />
    </div>
  );
}
