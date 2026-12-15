import React, { useEffect, useRef, useState, useId } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowDownToLine,
  Box,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Grid3x3,
  History,
  Maximize2,
  Plus,
  RotateCw,
  Ruler,
  Trash2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type { BoundingBoxMm, PlateObject, PrintBedPreset } from '../types';
import { loadViewerPrefs, saveViewerPrefs } from '../lib/storage';
import {
  computeBoundingBoxMm,
  createTestPrimitiveGeometry,
  exportGeometryAsBinaryStl,
  parse3DBufferToGeometry,
  placeGeometryOnBedAndCenter,
  rotateGeometry90Deg,
  scaleGeometryProportionally,
  type TestPrimitiveKind,
} from '../lib/meshUtils';
import {
  buildHeightBandPreviewGeometry,
  buildOverhangHeatmapGeometry,
} from '../lib/geometryAnalysis';
import type { AmsSlotConfig, HeightColorBand } from '../lib/bambuLibrary';
import type { ViewerVisualMode } from './PrintPrepPanel';

const PRINT_BED_PRESETS: PrintBedPreset[] = [
  { id: 'bambu-256', label: '256 × 256 mm (Bambu X1/P1/A1)', widthMm: 256, depthMm: 256 },
  { id: 'ender-220', label: '220 × 220 mm (Ender / K1)', widthMm: 220, depthMm: 220 },
  { id: 'prusa-mk4', label: '250 × 210 mm (Prusa MK4)', widthMm: 250, depthMm: 210 },
  { id: 'mini-180', label: '180 × 180 mm (A1 Mini / Prusa Mini)', widthMm: 180, depthMm: 180 },
  { id: 'xl-300', label: '300 × 300 mm (Formato Grande)', widthMm: 300, depthMm: 300 },
  { id: 'custom', label: 'Misure piatto personalizzate...', widthMm: 220, depthMm: 220 },
];

function createBuildPlateGroup(widthMm: number, depthMm: number, exceedsBed: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'build-plate-group';

  const halfW = widthMm / 2;
  const halfD = depthMm / 2;

  // Base plate subtle translucent surface slightly below Z=0 to prevent z-fighting
  const planeGeom = new THREE.PlaneGeometry(widthMm, depthMm);
  const planeMat = new THREE.MeshBasicMaterial({
    color: exceedsBed ? 0x3b1d1d : 0x161b22,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const plane = new THREE.Mesh(planeGeom, planeMat);
  plane.position.set(0, 0, -0.08);
  group.add(plane);

  // Minor (10 mm) and Major (50 mm) grid lines on XY plane at Z=0
  const minorPositions: number[] = [];
  const majorPositions: number[] = [];

  const maxHalfX = Math.floor(halfW / 10) * 10;
  for (let x = -maxHalfX; x <= maxHalfX; x += 10) {
    if (x === 0) continue;
    const target = x % 50 === 0 ? majorPositions : minorPositions;
    target.push(x, -halfD, 0, x, halfD, 0);
  }

  const maxHalfY = Math.floor(halfD / 10) * 10;
  for (let y = -maxHalfY; y <= maxHalfY; y += 10) {
    if (y === 0) continue;
    const target = y % 50 === 0 ? majorPositions : minorPositions;
    target.push(-halfW, y, 0, halfW, y, 0);
  }

  if (minorPositions.length > 0) {
    const minorGeom = new THREE.BufferGeometry();
    minorGeom.setAttribute('position', new THREE.Float32BufferAttribute(minorPositions, 3));
    const minorMat = new THREE.LineBasicMaterial({ color: 0x262d37, transparent: true, opacity: 0.65 });
    group.add(new THREE.LineSegments(minorGeom, minorMat));
  }

  if (majorPositions.length > 0) {
    const majorGeom = new THREE.BufferGeometry();
    majorGeom.setAttribute('position', new THREE.Float32BufferAttribute(majorPositions, 3));
    const majorMat = new THREE.LineBasicMaterial({ color: 0x3b4654, transparent: true, opacity: 0.9 });
    group.add(new THREE.LineSegments(majorGeom, majorMat));
  }

  // Outer perimeter border
  const borderPts = new Float32Array([
    -halfW, -halfD, 0.02,
    halfW, -halfD, 0.02,
    halfW, -halfD, 0.02,
    halfW, halfD, 0.02,
    halfW, halfD, 0.02,
    -halfW, halfD, 0.02,
    -halfW, halfD, 0.02,
    -halfW, -halfD, 0.02,
  ]);
  const borderGeom = new THREE.BufferGeometry();
  borderGeom.setAttribute('position', new THREE.BufferAttribute(borderPts, 3));
  const borderMat = new THREE.LineBasicMaterial({
    color: exceedsBed ? 0xef4444 : 0x526071,
  });
  group.add(new THREE.LineSegments(borderGeom, borderMat));

  // Center X (red), Y (green), Z (blue) reference axes
  const xAxisGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-halfW, 0, 0.05),
    new THREE.Vector3(halfW, 0, 0.05),
  ]);
  group.add(new THREE.Line(xAxisGeom, new THREE.LineBasicMaterial({ color: 0xdc2626 })));

  const yAxisGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -halfD, 0.05),
    new THREE.Vector3(0, halfD, 0.05),
  ]);
  group.add(new THREE.Line(yAxisGeom, new THREE.LineBasicMaterial({ color: 0x16a34a })));

  const zAxisGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 60),
  ]);
  group.add(
    new THREE.Line(
      zAxisGeom,
      new THREE.LineBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.65 })
    )
  );

  return group;
}

export interface Viewer3DPanelProps {
  objects: PlateObject[];
  selectedObjectId: string | null;
  storageWarning?: boolean;
  visualMode?: ViewerVisualMode;
  overhangThresholdDeg?: number;
  amsSlots?: AmsSlotConfig[];
  objectSlotMap?: Record<string, number>;
  heightBands?: HeightColorBand[];
  syncedPrinterBed?: { widthMm: number; depthMm: number; label: string } | null;
  onRegisterSnapshotGetter?: (getter: () => string | null) => void;
  onQuickExport3mf?: (fileName: string) => void;
  onAddObject: (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    showAutoScaled?: boolean
  ) => void;
  onUpdateSelectedGeometry: (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    clearNotice?: boolean
  ) => void;
  onSelectObject: (id: string | null) => void;
  onToggleObjectOnPlate: (id: string) => void;
  onDeleteObject: (id: string) => void;
  onClearHistory: () => void;
}

export const Viewer3DPanel: React.FC<Viewer3DPanelProps> = ({
  objects,
  selectedObjectId,
  storageWarning = false,
  visualMode = 'standard',
  overhangThresholdDeg = 30,
  amsSlots = [],
  objectSlotMap = {},
  heightBands = [],
  syncedPrinterBed = null,
  onRegisterSnapshotGetter,
  onQuickExport3mf,
  onAddObject,
  onUpdateSelectedGeometry,
  onSelectObject,
  onToggleObjectOnPlate,
  onDeleteObject,
  onClearHistory,
}) => {
  const [initialPrefs] = useState(() => loadViewerPrefs());
  const selectedObject = objects.find((obj) => obj.id === selectedObjectId) ?? null;
  const onPlateObjects = objects.filter((obj) => obj.onPlate);
  const geometry = selectedObject?.onPlate ? selectedObject.geometry : null;
  const modelName = selectedObject?.name ?? 'modello_3d';
  const modelSourceLabel = selectedObject?.sourceLabel ?? null;
  const autoScaledNotice = selectedObject?.autoScaledNotice ?? false;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshesRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const wireOverlayRef = useRef<THREE.Mesh | null>(null);
  const boxHelperRef = useRef<THREE.Box3Helper | null>(null);
  const plateGroupRef = useRef<THREE.Group | null>(null);
  const onSelectObjectRef = useRef(onSelectObject);
  onSelectObjectRef.current = onSelectObject;
  const prevSelectedIdRef = useRef<string | null>(null);

  const [wireframe, setWireframe] = useState(initialPrefs.wireframe);
  const [showBounds, setShowBounds] = useState(initialPrefs.showBounds);
  const [historyOpen, setHistoryOpen] = useState(initialPrefs.historyOpen);
  const [bedPresetId, setBedPresetId] = useState<string>(initialPrefs.bedPresetId);
  const [bedWidth, setBedWidth] = useState<number>(initialPrefs.bedWidth);
  const [bedDepth, setBedDepth] = useState<number>(initialPrefs.bedDepth);

  const [bbox, setBbox] = useState<BoundingBoxMm | null>(null);
  const [scaleAxis, setScaleAxis] = useState<'x' | 'y' | 'z' | 'max'>(initialPrefs.scaleAxis);

  useEffect(() => {
    saveViewerPrefs({
      bedPresetId,
      bedWidth,
      bedDepth,
      wireframe,
      showBounds,
      historyOpen,
      scaleAxis,
    });
  }, [bedPresetId, bedWidth, bedDepth, wireframe, showBounds, historyOpen, scaleAxis]);
  const [targetMmInput, setTargetMmInput] = useState<string>('80');
  const [exportName, setExportName] = useState<string>(modelName || 'modello_3d');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [localLoadError, setLocalLoadError] = useState<string | null>(null);
  const [primitiveKind, setPrimitiveKind] = useState<TestPrimitiveKind>('cube');

  const bedSelectId = useId();
  const primitiveSelectId = useId();
  const scaleAxisId = useId();
  const scaleValueId = useId();
  const exportNameId = useId();
  const historyPanelId = useId();

  useEffect(() => {
    if (modelName) {
      setExportName(modelName.replace(/\.(stl|glb|gltf|obj|ply)$/i, ''));
    }
  }, [modelName]);

  // Fit camera nicely around current model or print bed
  const fitCameraToModel = (geom?: THREE.BufferGeometry | null) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const targetGeom = geom !== undefined ? geom : geometry;
    if (targetGeom) {
      targetGeom.computeBoundingBox();
      const box = targetGeom.boundingBox;
      if (box && !box.isEmpty()) {
        const center = new THREE.Vector3();
        const size = new THREE.Vector3();
        box.getCenter(center);
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 30);
        const dist = maxDim * 1.85;

        controls.target.copy(center);
        camera.position.set(center.x + dist * 0.85, center.y - dist * 0.95, center.z + dist * 0.72);
        camera.near = Math.max(0.1, maxDim / 500);
        camera.far = Math.max(5000, maxDim * 30);
        camera.updateProjectionMatrix();
        controls.update();
        return;
      }
    }

    controls.target.set(0, 0, 15);
    camera.position.set(190, -220, 165);
    camera.updateProjectionMatrix();
    controls.update();
  };

  // Initialize Three.js Z-up scene
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1117);
    sceneRef.current = scene;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 560;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 8000);
    // Z-up convention matching 3D slicers (Bambu Studio, OrcaSlicer, PrusaSlicer)
    camera.up.set(0, 0, 1);
    camera.position.set(190, -220, 165);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    onRegisterSnapshotGetter?.(() => {
      const r = rendererRef.current;
      const s = sceneRef.current;
      const c = cameraRef.current;
      if (!r || !s || !c) return null;
      try {
        r.render(s, c);
        return r.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    });

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0, 15);
    controls.update();
    controlsRef.current = controls;

    // Technical studio lighting for clear surface/chamfer inspection
    const hemiLight = new THREE.HemisphereLight(0xf1f5f9, 0x1e293b, 0.85);
    hemiLight.position.set(0, 0, 300);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(180, -200, 280);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-200, 180, 140);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.35);
    rimLight.position.set(0, 240, -100);
    scene.add(rimLight);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(100, entry.contentRect.width);
      const h = Math.max(100, entry.contentRect.height);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    observer.observe(container);

    // Click-to-select object on the print bed (distinguishing click from orbit drag)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos: { x: number; y: number } | null = null;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button === 0) {
        pointerDownPos = { x: e.clientX, y: e.clientY };
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || !pointerDownPos) return;
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      pointerDownPos = null;
      if (dist > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const meshes = Array.from(meshesRef.current.values());
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.objectId;
        if (typeof hitId === 'string') {
          onSelectObjectRef.current(hitId);
        }
      } else {
        onSelectObjectRef.current(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  const activeBedWidth = syncedPrinterBed ? syncedPrinterBed.widthMm : bedWidth;
  const activeBedDepth = syncedPrinterBed ? syncedPrinterBed.depthMm : bedDepth;
  const exceedsBed = Boolean(bbox && (bbox.x > activeBedWidth || bbox.y > activeBedDepth));

  // Update build plate grid when dimensions or overflow state change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (plateGroupRef.current) {
      scene.remove(plateGroupRef.current);
    }

    const nextPlate = createBuildPlateGroup(activeBedWidth, activeBedDepth, exceedsBed);
    scene.add(nextPlate);
    plateGroupRef.current = nextPlate;
  }, [activeBedWidth, activeBedDepth, exceedsBed]);

  // Sync all on-plate objects into Three.js scene & recalculate bounding box for selected object
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    for (const mesh of meshesRef.current.values()) {
      scene.remove(mesh);
      if (mesh.userData.ownsClonedGeometry) {
        mesh.geometry.dispose();
      }
      (mesh.material as THREE.Material).dispose();
    }
    meshesRef.current.clear();

    if (wireOverlayRef.current) {
      scene.remove(wireOverlayRef.current);
      (wireOverlayRef.current.material as THREE.Material).dispose();
      wireOverlayRef.current = null;
    }
    if (boxHelperRef.current) {
      scene.remove(boxHelperRef.current);
      boxHelperRef.current = null;
    }

    for (const obj of onPlateObjects) {
      const isSelected = obj.id === selectedObjectId;

      let renderGeom: THREE.BufferGeometry = obj.geometry;
      let ownsClonedGeometry = false;
      let useVertexColors = false;
      let baseColor = isSelected ? 0x38bdf8 : 0x64748b;

      if (visualMode === 'overhang') {
        renderGeom = buildOverhangHeatmapGeometry(obj.geometry, overhangThresholdDeg);
        ownsClonedGeometry = true;
        useVertexColors = true;
        baseColor = 0xffffff;
      } else if (visualMode === 'multicolor' && amsSlots.length > 0) {
        const slotIdx = objectSlotMap[obj.id] ?? 1;
        const slot = amsSlots.find((s) => s.slotIndex === slotIdx) ?? amsSlots[0];
        const defaultHex = slot?.colorHex ?? '#38bdf8';

        if (heightBands.length > 0) {
          const coloredBands = heightBands.map((b) => {
            const bandSlot = amsSlots.find((s) => s.slotIndex === b.slotIndex) ?? amsSlots[0];
            return {
              fromMm: b.fromMm,
              toMm: b.toMm,
              colorHex: bandSlot?.colorHex ?? defaultHex,
            };
          });
          renderGeom = buildHeightBandPreviewGeometry(obj.geometry, defaultHex, coloredBands);
          ownsClonedGeometry = true;
          useVertexColors = true;
          baseColor = 0xffffff;
        } else {
          baseColor = new THREE.Color(defaultHex).getHex();
        }
      }

      const material = new THREE.MeshStandardMaterial({
        color: baseColor,
        vertexColors: useVertexColors,
        roughness: isSelected ? 0.42 : 0.55,
        metalness: 0.1,
        flatShading: false,
        side: THREE.DoubleSide,
        transparent: isSelected ? wireframe : false,
        opacity: isSelected && wireframe ? 0.32 : 1.0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });

      const mesh = new THREE.Mesh(renderGeom, material);
      mesh.userData.objectId = obj.id;
      mesh.userData.ownsClonedGeometry = ownsClonedGeometry;
      scene.add(mesh);
      meshesRef.current.set(obj.id, mesh);
    }

    if (!geometry) {
      setBbox(null);
      prevSelectedIdRef.current = selectedObjectId;
      return;
    }

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x082f49,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      visible: wireframe,
    });
    const wireMesh = new THREE.Mesh(geometry, wireMat);
    scene.add(wireMesh);
    wireOverlayRef.current = wireMesh;

    const stats = computeBoundingBoxMm(geometry);
    setBbox(stats);

    const currentAxisVal =
      scaleAxis === 'max'
        ? Math.max(stats.x, stats.y, stats.z)
        : scaleAxis === 'x'
        ? stats.x
        : scaleAxis === 'y'
        ? stats.y
        : stats.z;
    setTargetMmInput(String(Number(currentAxisVal.toFixed(2))));

    if (geometry.boundingBox) {
      const fits = stats.x <= activeBedWidth && stats.y <= activeBedDepth;
      const boxHelper = new THREE.Box3Helper(
        geometry.boundingBox.clone(),
        new THREE.Color(fits ? 0x38bdf8 : 0xf59e0b)
      );
      boxHelper.visible = showBounds;
      scene.add(boxHelper);
      boxHelperRef.current = boxHelper;
    }

    if (prevSelectedIdRef.current !== selectedObjectId) {
      fitCameraToModel(geometry);
      prevSelectedIdRef.current = selectedObjectId;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objects, selectedObjectId, visualMode, overhangThresholdDeg, amsSlots, objectSlotMap, heightBands, activeBedWidth, activeBedDepth]);

  // Toggle wireframe & bounding box visibility without resetting camera
  useEffect(() => {
    if (wireOverlayRef.current) {
      wireOverlayRef.current.visible = wireframe;
    }
    if (selectedObjectId) {
      const selectedMesh = meshesRef.current.get(selectedObjectId);
      if (selectedMesh) {
        const mat = selectedMesh.material as THREE.MeshStandardMaterial;
        mat.transparent = wireframe;
        mat.opacity = wireframe ? 0.32 : 1.0;
        mat.needsUpdate = true;
      }
    }
  }, [wireframe, selectedObjectId]);

  useEffect(() => {
    if (boxHelperRef.current) {
      boxHelperRef.current.visible = showBounds;
    }
  }, [showBounds]);

  // Update target input value when user changes selected axis
  useEffect(() => {
    if (!bbox) return;
    const val =
      scaleAxis === 'max'
        ? Math.max(bbox.x, bbox.y, bbox.z)
        : scaleAxis === 'x'
        ? bbox.x
        : scaleAxis === 'y'
        ? bbox.y
        : bbox.z;
    setTargetMmInput(String(Number(val.toFixed(2))));
  }, [scaleAxis, bbox]);

  const handlePresetChange = (presetId: string) => {
    setBedPresetId(presetId);
    const found = PRINT_BED_PRESETS.find((p) => p.id === presetId);
    if (found && presetId !== 'custom') {
      setBedWidth(found.widthMm);
      setBedDepth(found.depthMm);
    }
  };

  const handleApplyScale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!geometry) return;
    const parsed = Number(targetMmInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    const cloned = geometry.clone();
    scaleGeometryProportionally(cloned, scaleAxis, parsed);
    onUpdateSelectedGeometry(cloned, undefined, undefined, true);
  };

  const handlePlaceOnBed = () => {
    if (!geometry) return;
    const cloned = geometry.clone();
    placeGeometryOnBedAndCenter(cloned);
    onUpdateSelectedGeometry(cloned);
  };

  const handleRotate90 = (axis: 'x' | 'y' | 'z') => {
    if (!geometry) return;
    const cloned = geometry.clone();
    rotateGeometry90Deg(cloned, axis);
    onUpdateSelectedGeometry(cloned);
  };

  const handleLocal3DFile = async (file: File) => {
    setLocalLoadError(null);
    const lower = file.name.toLowerCase();
    let format: 'glb' | 'gltf' | 'stl' | 'obj' | 'ply' | '3mf' | null = null;
    if (lower.endsWith('.stl')) format = 'stl';
    else if (lower.endsWith('.3mf')) format = '3mf';
    else if (lower.endsWith('.glb')) format = 'glb';
    else if (lower.endsWith('.gltf')) format = 'gltf';
    else if (lower.endsWith('.obj')) format = 'obj';
    else if (lower.endsWith('.ply')) format = 'ply';

    if (!format) {
      setLocalLoadError('Formato non supportato. Carica un file .3mf, .stl, .glb, .gltf, .obj o .ply.');
      return;
    }

    try {
      const arrayBuf = await file.arrayBuffer();
      const { geometry: loadedGeom, autoScaledFromNormalized } = await parse3DBufferToGeometry(
        arrayBuf,
        format,
        format === 'glb' || format === 'gltf' || format === 'obj'
          ? { autoScaleTinyModelsToMm: 80 }
          : undefined
      );
      onAddObject(
        loadedGeom,
        file.name.replace(/\.(3mf|stl|glb|gltf|obj|ply)$/i, ''),
        `File locale (${file.name})`,
        autoScaledFromNormalized
      );
    } catch (err) {
      setLocalLoadError(err instanceof Error ? err.message : 'Impossibile leggere il file 3D selezionato.');
    }
  };

  const handleAddTestPrimitive = () => {
    const { geometry: primGeom, defaultName, label } = createTestPrimitiveGeometry(primitiveKind);
    onAddObject(primGeom, defaultName, `Forma test (${label})`, false);
  };

  const handleViewerKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedObject) {
      e.preventDefault();
      onDeleteObject(selectedObject.id);
    }
  };

  return (
    <section
      className="viewer-section"
      aria-label="Viewer 3D e preparazione stampa"
      onKeyDown={handleViewerKeyDown}
    >
      {/* Top Viewport Header & Controls */}
      <div className="viewer-toolbar">
        <div className="viewer-toolbar-group">
          {syncedPrinterBed ? (
            <span className="hud-badge hud-badge-printer">
              Piatto sincronizzato: {syncedPrinterBed.label} ({activeBedWidth} × {activeBedDepth} mm)
            </span>
          ) : (
            <>
              <label htmlFor={bedSelectId} className="toolbar-label">
                Piatto:
              </label>
              <select
                id={bedSelectId}
                className="toolbar-select"
                value={bedPresetId}
                onChange={(e) => handlePresetChange(e.target.value)}
              >
                {PRINT_BED_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>

              {bedPresetId === 'custom' && (
                <div className="custom-bed-inputs">
                  <input
                    type="number"
                    min={50}
                    max={1000}
                    value={bedWidth}
                    onChange={(e) => setBedWidth(Math.max(50, Number(e.target.value) || 220))}
                    aria-label="Larghezza piatto X in mm"
                    className="toolbar-num-input"
                  />
                  <span>×</span>
                  <input
                    type="number"
                    min={50}
                    max={1000}
                    value={bedDepth}
                    onChange={(e) => setBedDepth(Math.max(50, Number(e.target.value) || 220))}
                    aria-label="Profondità piatto Y in mm"
                    className="toolbar-num-input"
                  />
                  <span className="unit-tag">mm</span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="viewer-toolbar-group">
          <button
            type="button"
            className={`btn-tool ${wireframe ? 'active' : ''}`}
            aria-pressed={wireframe}
            onClick={() => setWireframe((v) => !v)}
          >
            <Grid3x3 size={15} aria-hidden="true" />
            <span>Wireframe</span>
          </button>

          <button
            type="button"
            className={`btn-tool ${showBounds ? 'active' : ''}`}
            aria-pressed={showBounds}
            onClick={() => setShowBounds((v) => !v)}
          >
            <Box size={15} aria-hidden="true" />
            <span>Box</span>
          </button>

          <button
            type="button"
            className="btn-tool"
            onClick={() => fitCameraToModel()}
            disabled={!geometry}
          >
            <Maximize2 size={15} aria-hidden="true" />
            <span>Inquadra</span>
          </button>

          <button
            type="button"
            className="btn-tool btn-tool-danger"
            onClick={() => selectedObject && onDeleteObject(selectedObject.id)}
            disabled={!selectedObject}
            aria-label={selectedObject ? `Elimina ${selectedObject.name}` : 'Elimina oggetto selezionato'}
          >
            <Trash2 size={15} aria-hidden="true" />
            <span>Elimina</span>
          </button>

          <button
            type="button"
            className={`btn-tool ${historyOpen ? 'active' : ''}`}
            aria-expanded={historyOpen}
            aria-controls={historyPanelId}
            onClick={() => setHistoryOpen((v) => !v)}
          >
            <History size={15} aria-hidden="true" />
            <span>Storico ({objects.length})</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".3mf,.stl,.glb,.gltf,.obj,.ply"
            className="visually-hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLocal3DFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn-tool btn-tool-import"
            onClick={() => fileInputRef.current?.click()}
          >
            <FolderOpen size={15} aria-hidden="true" />
            <span>Apri .3MF / .STL</span>
          </button>

          <div className="primitive-quick-add">
            <label htmlFor={primitiveSelectId} className="visually-hidden">
              Forma semplice di test
            </label>
            <select
              id={primitiveSelectId}
              className="toolbar-select"
              value={primitiveKind}
              onChange={(e) => setPrimitiveKind(e.target.value as TestPrimitiveKind)}
            >
              <option value="cube">Cubo 30 mm</option>
              <option value="cylinder">Cilindro 30×35 mm</option>
              <option value="sphere">Sfera Ø36 mm</option>
              <option value="cone">Cono 36×35 mm</option>
              <option value="torus">Anello 42×10 mm</option>
            </select>
            <button
              type="button"
              className="btn-tool btn-tool-import"
              onClick={handleAddTestPrimitive}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Aggiungi forma</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3D Canvas Viewport + History Drawer */}
      <div className="viewer-stage">
        <div
          className={`canvas-wrapper ${isDraggingFile ? 'dragging-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleLocal3DFile(f);
          }}
        >
          <div ref={containerRef} className="three-canvas-host" />

          {/* Empty state overlay */}
          {onPlateObjects.length === 0 && (
            <div className="canvas-empty-overlay">
              <Box size={36} strokeWidth={1.4} aria-hidden="true" />
              <p className="empty-title">Nessun modello sul piatto ({activeBedWidth} × {activeBedDepth} mm)</p>
              <p className="empty-sub">
                Genera un modello dal pannello a sinistra, ripristina un oggetto dallo storico oppure trascina qui un file <code>.3mf</code>, <code>.glb</code> o <code>.stl</code> locale.
              </p>
            </div>
          )}

          {/* Source & Axis Legend HUD */}
          <div className="canvas-hud-top-left">
            {modelSourceLabel && <span className="hud-badge">{modelSourceLabel}</span>}
            {!selectedObject && onPlateObjects.length > 0 && (
              <span className="hud-badge hud-badge-hint">
                Clicca un oggetto sul piatto o dallo storico per selezionarlo
              </span>
            )}
            <span className="hud-axes-legend">
              <span className="axis-x">X Larghezza</span> · <span className="axis-y">Y Profondità</span> ·{' '}
              <span className="axis-z">Z Altezza</span> (griglia 10/50 mm)
            </span>
          </div>

          {/* Quick 90 deg Orientation & Delete Controls */}
          {geometry && selectedObject && (
            <div className="canvas-hud-bottom-left" role="group" aria-label="Azioni rapide oggetto selezionato">
              <button type="button" className="btn-hud" onClick={() => handleRotate90('x')}>
                <RotateCw size={13} aria-hidden="true" /> Ruota X 90°
              </button>
              <button type="button" className="btn-hud" onClick={() => handleRotate90('y')}>
                <RotateCw size={13} aria-hidden="true" /> Ruota Y 90°
              </button>
              <button type="button" className="btn-hud" onClick={() => handleRotate90('z')}>
                <RotateCw size={13} aria-hidden="true" /> Ruota Z 90°
              </button>
              <button
                type="button"
                className="btn-hud btn-hud-danger"
                onClick={() => onDeleteObject(selectedObject.id)}
              >
                <Trash2 size={13} aria-hidden="true" /> Elimina
              </button>
            </div>
          )}
        </div>

        {historyOpen && (
          <aside id={historyPanelId} className="history-drawer" aria-label="Storico modelli 3D">
            <div className="history-drawer-header">
              <h3>Storico ({objects.length})</h3>
              {objects.length > 0 && (
                <button
                  type="button"
                  className="btn-history-clear"
                  onClick={onClearHistory}
                >
                  Svuota
                </button>
              )}
            </div>

            {objects.length === 0 ? (
              <p className="history-empty">
                Nessun modello in storico. Gli oggetti generati o caricati appariranno qui.
              </p>
            ) : (
              <ul className="history-list">
                {objects.map((obj) => {
                  const isSelected = obj.id === selectedObjectId;
                  const dims = computeBoundingBoxMm(obj.geometry);
                  const timeStr = new Date(obj.createdAt).toLocaleTimeString('it-IT', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <li
                      key={obj.id}
                      className={`history-item ${isSelected ? 'selected' : ''} ${!obj.onPlate ? 'off-plate' : ''}`}
                    >
                      <button
                        type="button"
                        className="history-item-select"
                        aria-pressed={isSelected}
                        onClick={() => onSelectObject(obj.id)}
                      >
                        <span className="history-item-title-row">
                          <span className="history-item-name">{obj.name}</span>
                          <span className="history-item-time">{timeStr}</span>
                        </span>
                        {obj.sourceLabel && (
                          <span className="history-item-source">{obj.sourceLabel}</span>
                        )}
                        <span className="history-item-meta">
                          <span>
                            {dims.x.toFixed(1)} × {dims.y.toFixed(1)} × {dims.z.toFixed(1)} mm
                          </span>
                          <span className={`history-plate-tag ${obj.onPlate ? 'on' : 'off'}`}>
                            {obj.onPlate ? 'Sul piatto' : 'Nascosto'}
                          </span>
                        </span>
                      </button>

                      <div className="history-item-actions">
                        <button
                          type="button"
                          className="btn-history-icon"
                          onClick={() => onToggleObjectOnPlate(obj.id)}
                          aria-label={
                            obj.onPlate
                              ? `Rimuovi ${obj.name} dal piatto`
                              : `Rimetti ${obj.name} sul piatto`
                          }
                          title={obj.onPlate ? 'Nascondi dal piatto' : 'Mostra sul piatto'}
                        >
                          {obj.onPlate ? (
                            <Eye size={14} aria-hidden="true" />
                          ) : (
                            <EyeOff size={14} aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn-history-icon btn-history-delete"
                          onClick={() => onDeleteObject(obj.id)}
                          aria-label={`Elimina ${obj.name}`}
                          title="Elimina dallo storico"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>
        )}
      </div>

      {localLoadError && (
        <div className="status-banner status-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{localLoadError}</span>
        </div>
      )}

      {storageWarning && (
        <div className="status-banner status-warning" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Spazio <code>localStorage</code> insufficiente per salvare tutti i modelli 3D tra una sessione e l'altra: i modelli più vecchi potrebbero non essere ripristinati al ricaricamento.
          </span>
        </div>
      )}

      {autoScaledNotice && geometry && (
        <div className="status-banner status-info" role="status">
          <Info size={16} aria-hidden="true" />
          <span>
            Il modello AI era in coordinate normalizzate ed è stato scalato automaticamente a <strong>80 mm</strong>. Imposta qui sotto la misura reale desiderata prima di esportare lo <code>.STL</code>.
          </span>
        </div>
      )}

      {exceedsBed && bbox && (
        <div className="status-banner status-warning" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Attenzione: l'ingombro XY ({bbox.x} × {bbox.y} mm) supera il piatto configurato ({activeBedWidth} × {activeBedDepth} mm). Riscala il modello o seleziona un piatto più grande.
          </span>
        </div>
      )}

      {/* Bottom Slicer Preparation & Binary STL Export Bar */}
      <div className="print-prep-bar">
        {/* Real-time Bounding Box Readout */}
        <div className="bbox-card">
          <div className="prep-card-header">
            <Ruler size={15} aria-hidden="true" />
            <span>Ingombro reale (Bounding Box)</span>
          </div>
          {bbox ? (
            <>
              <div className="bbox-dimensions">
                <div className="dim-pill">
                  <span className="dim-axis axis-x">X</span>
                  <strong>{bbox.x.toFixed(2)}</strong>
                  <span className="dim-unit">mm</span>
                </div>
                <span className="dim-sep">×</span>
                <div className="dim-pill">
                  <span className="dim-axis axis-y">Y</span>
                  <strong>{bbox.y.toFixed(2)}</strong>
                  <span className="dim-unit">mm</span>
                </div>
                <span className="dim-sep">×</span>
                <div className="dim-pill">
                  <span className="dim-axis axis-z">Z</span>
                  <strong>{bbox.z.toFixed(2)}</strong>
                  <span className="dim-unit">mm</span>
                </div>
              </div>
              <div className="bbox-meta">
                <span>Base Z: {bbox.minZ.toFixed(2)} mm</span>
                <span>·</span>
                <span>{bbox.triangles.toLocaleString('it-IT')} triangoli</span>
                <span>·</span>
                <span>~{bbox.volumeCm3.toFixed(1)} cm³</span>
              </div>
            </>
          ) : (
            <p className="prep-placeholder">In attesa di un modello 3D...</p>
          )}
        </div>

        {/* Proportional Scale & Bed Alignment */}
        <form className="scale-card" onSubmit={handleApplyScale}>
          <div className="prep-card-header">
            <span>Scala proporzionale e allineamento piatto</span>
          </div>
          <div className="scale-controls-row">
            <div className="field-inline">
              <label htmlFor={scaleAxisId} className="visually-hidden">
                Asse di riferimento per la scala
              </label>
              <select
                id={scaleAxisId}
                value={scaleAxis}
                onChange={(e) => setScaleAxis(e.target.value as 'x' | 'y' | 'z' | 'max')}
                disabled={!geometry}
              >
                <option value="max">Lato max</option>
                <option value="x">Asse X (Larghezza)</option>
                <option value="y">Asse Y (Profondità)</option>
                <option value="z">Asse Z (Altezza)</option>
              </select>
            </div>

            <div className="field-inline input-with-unit">
              <label htmlFor={scaleValueId} className="visually-hidden">
                Misura target in millimetri
              </label>
              <input
                id={scaleValueId}
                type="number"
                step="0.1"
                min="0.5"
                max="2000"
                value={targetMmInput}
                onChange={(e) => setTargetMmInput(e.target.value)}
                disabled={!geometry}
                required
              />
              <span className="unit-suffix">mm</span>
            </div>

            <button type="submit" className="btn-secondary" disabled={!geometry}>
              Riscala
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={handlePlaceOnBed}
              disabled={!geometry}
            >
              <ArrowDownToLine size={15} aria-hidden="true" />
              <span>Z = 0 &amp; Centra</span>
            </button>
          </div>
        </form>

        {/* Binary STL & Bambu .3MF Export */}
        <div className="export-card">
          <label htmlFor={exportNameId} className="prep-card-header">
            Esportazione Slicer (.3MF Bambu / .STL)
          </label>
          <div className="export-controls-row">
            <input
              id={exportNameId}
              type="text"
              value={exportName}
              onChange={(e) => setExportName(e.target.value)}
              disabled={!geometry && onPlateObjects.length === 0}
              placeholder="nome_file"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            {onQuickExport3mf && (
              <button
                type="button"
                className="btn-primary btn-export-3mf-mini"
                disabled={onPlateObjects.length === 0}
                onClick={() => onQuickExport3mf(exportName || 'progetto_bambu')}
                title="Esporta progetto .3MF completo di profilo Bambu Studio e colori AMS"
              >
                <Download size={15} aria-hidden="true" />
                <span>.3MF</span>
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-export-stl-mini"
              disabled={!geometry}
              onClick={() => {
                if (geometry) {
                  exportGeometryAsBinaryStl(geometry, exportName || 'modello_3d');
                }
              }}
            >
              <Download size={15} aria-hidden="true" />
              <span>.STL</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
