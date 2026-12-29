import React, { useEffect, useId, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import {
  Box,
  Copy,
  Grid3x3,
  LayoutGrid,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { FilamentChoice, PrintProfileRecommendation } from '../types';
import {
  FILAMENT_OPTIONS,
  estimateMaterialWeightGrams,
  resolveEffectivePrintSettings,
} from '../lib/filamentProfiles';
import type {
  BuildPlateLayout,
  MultiPlatePlan,
  PlatePartInstance,
} from '../lib/platePacker';

const PART_COLORS = [0x38bdf8, 0xfb923c, 0x4ade80, 0xc084fc, 0xf472b6, 0xfacc15];

export const BED_PRESETS = [
  { id: 'bambu-256', label: '256 × 256 mm (Bambu A1 / P1S / X1C)', x: 256, y: 256 },
  { id: 'bambu-mini', label: '180 × 180 mm (Bambu A1 mini)', x: 180, y: 180 },
  { id: 'bambu-h2d', label: '350 × 320 mm (Bambu H2D)', x: 350, y: 320 },
  { id: 'large-300', label: '300 × 300 mm (Large Format)', x: 300, y: 300 },
  { id: 'large-400', label: '400 × 400 mm (Extra Large)', x: 400, y: 400 },
];

type CameraViewAngle = 'iso' | 'top' | 'front' | 'side';

interface CadViewport3DProps {
  plan: MultiPlatePlan | null;
  activePlateId: number | 'all';
  onSelectPlate: (plateId: number | 'all') => void;
  selectedInstanceId: string | null;
  onSelectInstance: (instanceId: string | null) => void;
  bedMm: { x: number; y: number };
  onChangeBed: (next: { x: number; y: number }) => void;
  filament: FilamentChoice;
  onChangeFilament: (next: FilamentChoice) => void;
  aiPrintProfile?: PrintProfileRecommendation | null;
  onAutoArrange: () => void;
  onAddEmptyPlate: () => void;
  onRotateInstance: (instanceId: string) => void;
  onDuplicatePart: (instance: PlatePartInstance) => void;
  onMoveInstanceToPlate: (instanceId: string, targetPlateId: number) => void;
  onRemoveInstance: (instanceId: string) => void;
  chatCollapsed?: boolean;
  inspectorCollapsed?: boolean;
  onToggleChatCollapsed?: () => void;
  onToggleInspectorCollapsed?: () => void;
  versionTag?: string;
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((node) => {
    const obj = node as THREE.Mesh & THREE.Line & THREE.Sprite;
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material)
      ? obj.material
      : obj.material
      ? [obj.material]
      : [];
    for (const mat of mats) {
      const m = mat as THREE.Material & { map?: THREE.Texture | null };
      if (m.map && typeof m.map.dispose === 'function') {
        m.map.dispose();
      }
      if (typeof m.dispose === 'function') {
        m.dispose();
      }
    }
  });
}

function createPlateLabelSprite(text: string, highlight: boolean, overflow: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = overflow
      ? 'rgba(127, 29, 29, 0.92)'
      : highlight
      ? 'rgba(2, 132, 199, 0.92)'
      : 'rgba(22, 30, 44, 0.88)';
    ctx.strokeStyle = overflow ? '#f87171' : highlight ? '#7dd3fc' : '#475569';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(66, 15, 1);
  return sprite;
}

function createSingleBuildPlateGroup(
  plate: BuildPlateLayout,
  widthMm: number,
  depthMm: number,
  isFocused: boolean
): THREE.Group {
  const group = new THREE.Group();
  group.position.set(plate.worldOffsetX, plate.worldOffsetY, 0);

  const halfW = widthMm / 2;
  const halfD = depthMm / 2;

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(widthMm, depthMm),
    new THREE.MeshBasicMaterial({
      color: plate.overflow ? 0x3b1d1d : isFocused ? 0x162231 : 0x131922,
      transparent: true,
      opacity: isFocused ? 0.86 : 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  plane.position.set(0, 0, -0.08);
  group.add(plane);

  const minor: number[] = [];
  const major: number[] = [];
  for (let x = -Math.floor(halfW / 10) * 10; x <= halfW; x += 10) {
    if (x === 0) continue;
    (x % 50 === 0 ? major : minor).push(x, -halfD, 0, x, halfD, 0);
  }
  for (let y = -Math.floor(halfD / 10) * 10; y <= halfD; y += 10) {
    if (y === 0) continue;
    (y % 50 === 0 ? major : minor).push(-halfW, y, 0, halfW, y, 0);
  }

  if (minor.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(minor, 3));
    group.add(
      new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ color: 0x242d3a, transparent: true, opacity: 0.6 })
      )
    );
  }
  if (major.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(major, 3));
    group.add(
      new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({
          color: isFocused ? 0x465872 : 0x344052,
          transparent: true,
          opacity: 0.9,
        })
      )
    );
  }

  const border = new THREE.BufferGeometry();
  border.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -halfW, -halfD, 0.04, halfW, -halfD, 0.04,
        halfW, -halfD, 0.04, halfW, halfD, 0.04,
        halfW, halfD, 0.04, -halfW, halfD, 0.04,
        -halfW, halfD, 0.04, -halfW, -halfD, 0.04,
      ],
      3
    )
  );
  group.add(
    new THREE.LineSegments(
      border,
      new THREE.LineBasicMaterial({
        color: plate.overflow ? 0xef4444 : isFocused ? 0x38bdf8 : 0x4b5a70,
      })
    )
  );

  // Center X/Y axes on plate
  group.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-halfW, 0, 0.05),
        new THREE.Vector3(halfW, 0, 0.05),
      ]),
      new THREE.LineBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.55 })
    )
  );
  group.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, -halfD, 0.05),
        new THREE.Vector3(0, halfD, 0.05),
      ]),
      new THREE.LineBasicMaterial({ color: 0x16a34a, transparent: true, opacity: 0.55 })
    )
  );

  const badge = createPlateLabelSprite(
    `${plate.label} · ${plate.items.length} pz`,
    isFocused,
    plate.overflow
  );
  badge.position.set(0, -halfD - 14, 3);
  group.add(badge);

  return group;
}

export const CadViewport3D: React.FC<CadViewport3DProps> = ({
  plan,
  activePlateId,
  onSelectPlate,
  selectedInstanceId,
  onSelectInstance,
  bedMm,
  onChangeBed,
  filament,
  onChangeFilament,
  aiPrintProfile,
  onAutoArrange,
  onAddEmptyPlate,
  onRotateInstance,
  onDuplicatePart,
  onMoveInstanceToPlate,
  onRemoveInstance,
  chatCollapsed = false,
  inspectorCollapsed = false,
  onToggleChatCollapsed,
  onToggleInspectorCollapsed,
  versionTag,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const platesGroupRef = useRef<THREE.Group | null>(null);
  const meshesRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const stlCacheRef = useRef<Map<string, THREE.BufferGeometry>>(new Map());
  const boxHelpersRef = useRef<THREE.Group | null>(null);

  const onSelectInstanceRef = useRef(onSelectInstance);
  onSelectInstanceRef.current = onSelectInstance;

  const [wireframe, setWireframe] = useState(false);
  const [showBounds, setShowBounds] = useState(false);
  const [loadingMeshes, setLoadingMeshes] = useState(false);
  const [activeView, setActiveView] = useState<CameraViewAngle>('iso');

  const bedSelectId = useId();
  const filamentSelectId = useId();
  const movePlateSelectId = useId();

  const plates: BuildPlateLayout[] = plan?.plates ?? [
    {
      plateId: 1,
      label: 'Piatto 1',
      worldOffsetX: 0,
      worldOffsetY: 0,
      items: [],
      overflow: false,
      utilizationPct: 0,
    },
  ];

  const allInstances = plates.flatMap((p) => p.items);
  const selectedInstance =
    allInstances.find((i) => i.instanceId === selectedInstanceId) ?? null;

  const partColorMap = new Map<string, number>();
  for (const inst of allInstances) {
    if (!partColorMap.has(inst.partName)) {
      partColorMap.set(inst.partName, PART_COLORS[partColorMap.size % PART_COLORS.length]);
    }
  }

  const totalVolumeCm3 = allInstances.reduce(
    (sum, inst) => sum + (inst.partMeta.volumeCm3 || 0),
    0
  );
  const effPrint = resolveEffectivePrintSettings({
    filamentChoice: filament,
    aiProfile: aiPrintProfile,
    bedMm,
  });
  const weightEst = estimateMaterialWeightGrams(
    totalVolumeCm3,
    effPrint.material,
    effPrint.infillPercent
  );

  const frameCameraOn = (target: number | 'all', angle: CameraViewAngle = activeView) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    const focusPlates =
      target === 'all' ? plates : plates.filter((p) => p.plateId === target);
    const list = focusPlates.length > 0 ? focusPlates : plates;

    const box = new THREE.Box3();
    for (const pl of list) {
      box.expandByPoint(
        new THREE.Vector3(
          pl.worldOffsetX - bedMm.x / 2,
          pl.worldOffsetY - bedMm.y / 2,
          0
        )
      );
      box.expandByPoint(
        new THREE.Vector3(
          pl.worldOffsetX + bedMm.x / 2,
          pl.worldOffsetY + bedMm.y / 2,
          Math.max(40, ...pl.items.map((i) => i.partMeta.heightMm))
        )
      );
    }

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const span = Math.max(size.x, size.y, 140);
    const dist = span * 1.25;
    const targetZ = Math.min(25, size.z * 0.38);

    ctrl.target.set(center.x, center.y, targetZ);

    if (angle === 'top') {
      cam.up.set(0, 1, 0);
      cam.position.set(center.x, center.y - 0.01, dist * 1.38);
    } else if (angle === 'front') {
      cam.up.set(0, 0, 1);
      cam.position.set(center.x, center.y - dist * 1.32, targetZ + 4);
    } else if (angle === 'side') {
      cam.up.set(0, 0, 1);
      cam.position.set(center.x + dist * 1.32, center.y, targetZ + 4);
    } else {
      cam.up.set(0, 0, 1);
      cam.position.set(center.x + dist * 0.42, center.y - dist * 0.92, dist * 0.78);
    }

    cam.near = Math.max(0.2, span / 800);
    cam.far = Math.max(8000, span * 25);
    cam.updateProjectionMatrix();
    ctrl.update();
  };

  // Global CAD keyboard shortcuts when not typing in form controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el?.isContentEditable ||
        document.querySelector('dialog[open]')
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        frameCameraOn(activePlateId, activeView);
      } else if (key === 'w') {
        e.preventDefault();
        setWireframe((v) => !v);
      } else if (key === 'b') {
        e.preventDefault();
        setShowBounds((v) => !v);
      } else if (key === 'r' && selectedInstance) {
        e.preventDefault();
        onRotateInstance(selectedInstance.instanceId);
      } else if (key === 'd' && selectedInstance) {
        e.preventDefault();
        onDuplicatePart(selectedInstance);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedInstance && allInstances.length > 1) {
        e.preventDefault();
        onRemoveInstance(selectedInstance.instanceId);
      } else if (e.key === 'Escape' && selectedInstance) {
        onSelectInstance(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlateId, activeView, selectedInstance, allInstances.length]);

  // Init Three.js scene once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f16);
    sceneRef.current = scene;

    const w = host.clientWidth || 720;
    const h = host.clientHeight || 520;
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.2, 12000);
    camera.up.set(0, 0, 1);
    camera.position.set(220, -310, 240);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0, 15);
    controls.update();
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.88);
    hemi.position.set(0, 0, 400);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(240, -260, 380);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fill.position.set(-280, 220, 180);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xe2e8f0, 0.3);
    rim.position.set(0, 300, -120);
    scene.add(rim);

    let animId = 0;
    const loop = () => {
      animId = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      if (!e) return;
      const nw = Math.max(100, e.contentRect.width);
      const nh = Math.max(100, e.contentRect.height);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(host);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos: { x: number; y: number } | null = null;

    const onDown = (e: PointerEvent) => {
      if (e.button === 0) downPos = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons !== 0 || meshesRef.current.size === 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(Array.from(meshesRef.current.values()), false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };
    const onUp = (e: PointerEvent) => {
      if (e.button !== 0 || !downPos) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (dist > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const meshes = Array.from(meshesRef.current.values());
      const hits = raycaster.intersectObjects(meshes, false);
      onSelectInstanceRef.current(
        hits.length > 0 ? String(hits[0].object.userData.instanceId || '') : null
      );
    };

    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      if (platesGroupRef.current) {
        disposeObject3D(platesGroupRef.current);
        platesGroupRef.current = null;
      }
      if (boxHelpersRef.current) {
        disposeObject3D(boxHelpersRef.current);
        boxHelpersRef.current = null;
      }
      for (const m of meshesRef.current.values()) {
        (m.material as THREE.Material).dispose();
      }
      meshesRef.current.clear();
      controls.dispose();
      renderer.dispose();
      for (const g of stlCacheRef.current.values()) g.dispose();
      stlCacheRef.current.clear();
    };
  }, []);

  // Render all build plates in 3D space
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (platesGroupRef.current) {
      scene.remove(platesGroupRef.current);
      disposeObject3D(platesGroupRef.current);
    }
    const group = new THREE.Group();
    for (const pl of plates) {
      const isFocused = activePlateId === 'all' || activePlateId === pl.plateId;
      group.add(createSingleBuildPlateGroup(pl, bedMm.x, bedMm.y, isFocused));
    }
    scene.add(group);
    platesGroupRef.current = group;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, bedMm.x, bedMm.y, activePlateId]);

  // Load STL geometries (cached per URL+version) and position all instances across all plates
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    let cancelled = false;

    for (const m of meshesRef.current.values()) {
      scene.remove(m);
      (m.material as THREE.Material).dispose();
    }
    meshesRef.current.clear();

    if (boxHelpersRef.current) {
      scene.remove(boxHelpersRef.current);
      disposeObject3D(boxHelpersRef.current);
      boxHelpersRef.current = null;
    }

    if (allInstances.length === 0) return;

    const loader = new STLLoader();
    const uniqueUrls = Array.from(new Set(allInstances.map((i) => i.partMeta.stlUrl)));
    const uncached = uniqueUrls.filter(
      (u) => !stlCacheRef.current.has(`${u}?v=${versionTag || '1'}`)
    );

    const loadAll = async () => {
      if (uncached.length > 0) {
        setLoadingMeshes(true);
        await Promise.all(
          uncached.map(async (url) => {
            const cacheKey = `${url}?v=${versionTag || '1'}`;
            const res = await fetch(cacheKey);
            if (!res.ok) return;
            const geom = loader.parse(await res.arrayBuffer());
            geom.computeVertexNormals();
            geom.computeBoundingBox();
            stlCacheRef.current.set(cacheKey, geom);
          })
        );
      }

      if (cancelled) return;

      const helperGroup = new THREE.Group();
      for (const pl of plates) {
        for (const inst of pl.items) {
          const cacheKey = `${inst.partMeta.stlUrl}?v=${versionTag || '1'}`;
          const geom = stlCacheRef.current.get(cacheKey);
          if (!geom) continue;

          const colorHex = partColorMap.get(inst.partName) ?? PART_COLORS[0];
          const isSelected = selectedInstanceId === inst.instanceId;
          const isDimmed = activePlateId !== 'all' && activePlateId !== pl.plateId;

          const mat = new THREE.MeshStandardMaterial({
            color: inst.overflowsPlate ? 0xf87171 : colorHex,
            roughness: 0.38,
            metalness: 0.12,
            wireframe,
            transparent: isDimmed,
            opacity: isDimmed ? 0.35 : 1.0,
            side: THREE.DoubleSide,
            emissive: new THREE.Color(isSelected ? 0x0c4a6e : 0x000000),
            emissiveIntensity: isSelected ? 0.65 : 0,
          });

          const mesh = new THREE.Mesh(geom, mat);
          mesh.position.set(pl.worldOffsetX + inst.localX, pl.worldOffsetY + inst.localY, 0);
          mesh.rotation.z = (inst.rotationZDeg * Math.PI) / 180;
          mesh.userData.instanceId = inst.instanceId;
          scene.add(mesh);
          meshesRef.current.set(inst.instanceId, mesh);

          const b3 = new THREE.Box3().setFromObject(mesh);
          helperGroup.add(
            new THREE.Box3Helper(b3, new THREE.Color(inst.overflowsPlate ? 0xef4444 : 0x38bdf8))
          );
        }
      }

      helperGroup.visible = showBounds;
      scene.add(helperGroup);
      boxHelpersRef.current = helperGroup;
      setLoadingMeshes(false);
    };

    loadAll().catch(() => setLoadingMeshes(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, versionTag]);

  useEffect(() => {
    frameCameraOn(activePlateId, activeView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlateId, versionTag, plates.length, bedMm.x, bedMm.y]);

  useEffect(() => {
    for (const pl of plates) {
      for (const inst of pl.items) {
        const mesh = meshesRef.current.get(inst.instanceId);
        if (!mesh) continue;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const isSelected = selectedInstanceId === inst.instanceId;
        const isDimmed = activePlateId !== 'all' && activePlateId !== pl.plateId;
        mat.wireframe = wireframe;
        mat.transparent = isDimmed;
        mat.opacity = isDimmed ? 0.35 : 1.0;
        mat.emissive.setHex(isSelected ? 0x0c4a6e : 0x000000);
        mat.emissiveIntensity = isSelected ? 0.65 : 0;
        mat.needsUpdate = true;
      }
    }
    if (boxHelpersRef.current) {
      boxHelpersRef.current.visible = showBounds;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstanceId, wireframe, showBounds, activePlateId]);

  const currentPreset =
    BED_PRESETS.find((b) => b.x === bedMm.x && b.y === bedMm.y)?.id || 'bambu-256';

  return (
    <section className="viewport-pane" aria-label="Viewport 3D Multi-Piatto">
      <div className="viewport-toolbar">
        <div className="toolbar-group">
          {onToggleChatCollapsed && (
            <button
              type="button"
              className="btn-tool desktop-only-btn"
              onClick={onToggleChatCollapsed}
              title={chatCollapsed ? 'Mostra pannello Chat' : 'Espandi Viewport a sinistra'}
              aria-label={chatCollapsed ? 'Mostra Chat' : 'Nascondi Chat'}
            >
              {chatCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
            </button>
          )}
          <label htmlFor={bedSelectId} className="toolbar-label">
            Stampante:
          </label>
          <select
            id={bedSelectId}
            className="toolbar-select"
            value={currentPreset}
            onChange={(e) => {
              const found = BED_PRESETS.find((p) => p.id === e.target.value);
              if (found) onChangeBed({ x: found.x, y: found.y });
            }}
          >
            {BED_PRESETS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>

          <label htmlFor={filamentSelectId} className="toolbar-label">
            Filamento:
          </label>
          <select
            id={filamentSelectId}
            className="toolbar-select"
            value={filament}
            onChange={(e) => onChangeFilament(e.target.value as FilamentChoice)}
            title="Scegli il filamento oppure lascia Auto per farlo consigliare dall’AI"
          >
            {FILAMENT_OPTIONS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.id === 'auto' && aiPrintProfile?.recommendedFilament
                  ? `Auto (AI: ${aiPrintProfile.recommendedFilament})`
                  : f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            className="btn-tool btn-tool-accent"
            onClick={onAutoArrange}
            disabled={allInstances.length === 0}
            title="Riorganizza automaticamente tutti i pezzi sul minor numero di piatti"
          >
            <LayoutGrid size={14} aria-hidden="true" />
            <span>Auto-organizza</span>
          </button>
          <button
            type="button"
            className="btn-tool"
            onClick={onAddEmptyPlate}
            disabled={allInstances.length === 0}
            title="Aggiungi un nuovo piatto vuoto"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Piatto</span>
          </button>
          <span className="toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className={`btn-tool ${wireframe ? 'active' : ''}`}
            aria-pressed={wireframe}
            onClick={() => setWireframe((v) => !v)}
            title="Wireframe (tasto W)"
          >
            <Grid3x3 size={14} aria-hidden="true" />
            <span>Wire</span>
          </button>
          <button
            type="button"
            className={`btn-tool ${showBounds ? 'active' : ''}`}
            aria-pressed={showBounds}
            onClick={() => setShowBounds((v) => !v)}
            title="Bounding Box (tasto B)"
          >
            <Box size={14} aria-hidden="true" />
            <span>Box</span>
          </button>
          <button
            type="button"
            className="btn-tool"
            onClick={() => frameCameraOn(activePlateId, activeView)}
            title="Inquadra scena (tasto F)"
          >
            <Maximize2 size={14} aria-hidden="true" />
          </button>
          {onToggleInspectorCollapsed && (
            <button
              type="button"
              className="btn-tool desktop-only-btn"
              onClick={onToggleInspectorCollapsed}
              title={inspectorCollapsed ? 'Mostra Ispettore' : 'Espandi Viewport a destra'}
              aria-label={inspectorCollapsed ? 'Mostra Ispettore' : 'Nascondi Ispettore'}
            >
              {inspectorCollapsed ? <PanelRightOpen size={14} /> : <PanelRightClose size={14} />}
            </button>
          )}
        </div>
      </div>

      {/* Bambu Studio-style Plate Tabs Strip */}
      {allInstances.length > 0 && (
        <div className="plate-tabs-strip scroller-thin" role="tablist" aria-label="Selezione piatti di stampa">
          <button
            type="button"
            role="tab"
            aria-selected={activePlateId === 'all'}
            className={`plate-tab ${activePlateId === 'all' ? 'active' : ''}`}
            onClick={() => onSelectPlate('all')}
          >
            <span>Tutti i piatti ({plates.length})</span>
          </button>
          {plates.map((pl) => (
            <button
              key={pl.plateId}
              type="button"
              role="tab"
              aria-selected={activePlateId === pl.plateId}
              className={`plate-tab ${activePlateId === pl.plateId ? 'active' : ''} ${
                pl.overflow ? 'plate-tab-overflow' : ''
              }`}
              onClick={() => onSelectPlate(pl.plateId)}
            >
              <span>{pl.label}</span>
              <span className="plate-tab-count">{pl.items.length} pz</span>
              {pl.overflow && <span className="plate-tab-warn">!</span>}
            </button>
          ))}
        </div>
      )}

      <div className="viewport-canvas-wrap">
        <div ref={hostRef} className="three-host" />

        {/* Floating Camera Angle Presets (Top-Right) */}
        <div className="camera-views-overlay" role="group" aria-label="Angolazioni telecamera">
          {(
            [
              ['iso', 'Iso'],
              ['top', 'Alto'],
              ['front', 'Fronte'],
              ['side', 'Lato'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`cam-view-btn ${activeView === id ? 'active' : ''}`}
              onClick={() => {
                setActiveView(id);
                frameCameraOn(activePlateId, id);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Live Print Mass & Volume HUD (Top-Left when model present) */}
        {allInstances.length > 0 && !loadingMeshes && (
          <div className="viewport-stats-hud">
            <span>
              {plates.length} {plates.length === 1 ? 'piatto' : 'piatti'} · {allInstances.length} pz
            </span>
            <span className="hud-sep">·</span>
            <span>{totalVolumeCm3.toFixed(0)} cm³</span>
            <span className="hud-sep">·</span>
            <span
              title={`Stima stampa FDM ~${effPrint.infillPercent}% infill in ${effPrint.material} (${weightEst.solidGrams} g se 100% pieno)`}
            >
              ~{weightEst.practicalGrams} g {effPrint.material}
            </span>
          </div>
        )}

        {allInstances.length === 0 && (
          <div className="viewport-empty">
            <Box size={32} aria-hidden="true" />
            <p>
              I piatti di stampa si organizzano automaticamente in stile Bambu Studio appena l’agente compila il
              modello B-Rep.
            </p>
          </div>
        )}

        {loadingMeshes && <div className="viewport-badge">Caricamento mesh 3D...</div>}

        {/* Selected Instance Floating Action Dock */}
        {selectedInstance && (
          <div className="selection-action-dock" role="region" aria-label="Azioni oggetto selezionato">
            <div className="sel-info">
              <span
                className="part-dot"
                style={{
                  backgroundColor: `#${(partColorMap.get(selectedInstance.partName) ?? PART_COLORS[0])
                    .toString(16)
                    .padStart(6, '0')}`,
                }}
              />
              <strong>
                {selectedInstance.partName}
                {selectedInstance.copyIndex > 1 ? ` #${selectedInstance.copyIndex}` : ''}
              </strong>
              <span className="part-pill-dims">
                {selectedInstance.effectiveWidthMm}×{selectedInstance.effectiveDepthMm}×
                {selectedInstance.partMeta.heightMm} mm
                {selectedInstance.rotationZDeg ? ` · ${selectedInstance.rotationZDeg}°` : ''}
              </span>
            </div>

            <div className="sel-controls">
              <button
                type="button"
                className="btn-tool"
                onClick={() => onRotateInstance(selectedInstance.instanceId)}
                title="Ruota di 90° sul piatto (tasto R)"
              >
                <RotateCw size={13} aria-hidden="true" />
                <span>90°</span>
              </button>
              <button
                type="button"
                className="btn-tool"
                onClick={() => onDuplicatePart(selectedInstance)}
                title="Aggiungi una copia (tasto D)"
              >
                <Copy size={13} aria-hidden="true" />
                <span>+1 copia</span>
              </button>
              <label htmlFor={movePlateSelectId} className="visually-hidden">
                Sposta su piatto
              </label>
              <select
                id={movePlateSelectId}
                className="toolbar-select sel-plate-select"
                value={selectedInstance.plateId}
                onChange={(e) => {
                  const target = Number(e.target.value);
                  onMoveInstanceToPlate(selectedInstance.instanceId, target);
                }}
              >
                {plates.map((pl) => (
                  <option key={pl.plateId} value={pl.plateId}>
                    {pl.label}
                  </option>
                ))}
                <option value={0}>+ Sposta su nuovo piatto</option>
              </select>
              {allInstances.length > 1 && (
                <button
                  type="button"
                  className="btn-tool btn-tool-danger"
                  onClick={() => onRemoveInstance(selectedInstance.instanceId)}
                  title="Rimuovi questa copia (Canc / Backspace)"
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
