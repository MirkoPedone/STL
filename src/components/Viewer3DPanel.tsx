import React, { useEffect, useRef, useState, useId } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowDownToLine,
  Box,
  Download,
  FolderOpen,
  Grid3x3,
  Maximize2,
  RotateCw,
  Ruler,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type { BoundingBoxMm, PrintBedPreset } from '../types';
import {
  computeBoundingBoxMm,
  exportGeometryAsBinaryStl,
  parse3DBufferToGeometry,
  placeGeometryOnBedAndCenter,
  rotateGeometry90Deg,
  scaleGeometryProportionally,
} from '../lib/meshUtils';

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
  geometry: THREE.BufferGeometry | null;
  modelName: string;
  modelSourceLabel: string | null;
  autoScaledNotice: boolean;
  onGeometryChange: (nextGeom: THREE.BufferGeometry, nextName?: string, nextSource?: string, clearNotice?: boolean) => void;
}

export const Viewer3DPanel: React.FC<Viewer3DPanelProps> = ({
  geometry,
  modelName,
  modelSourceLabel,
  autoScaledNotice,
  onGeometryChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const wireOverlayRef = useRef<THREE.Mesh | null>(null);
  const boxHelperRef = useRef<THREE.Box3Helper | null>(null);
  const plateGroupRef = useRef<THREE.Group | null>(null);

  const [wireframe, setWireframe] = useState(false);
  const [showBounds, setShowBounds] = useState(true);
  const [bedPresetId, setBedPresetId] = useState<string>('bambu-256');
  const [bedWidth, setBedWidth] = useState<number>(256);
  const [bedDepth, setBedDepth] = useState<number>(256);

  const [bbox, setBbox] = useState<BoundingBoxMm | null>(null);
  const [scaleAxis, setScaleAxis] = useState<'x' | 'y' | 'z' | 'max'>('max');
  const [targetMmInput, setTargetMmInput] = useState<string>('80');
  const [exportName, setExportName] = useState<string>(modelName || 'modello_3d');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [localLoadError, setLocalLoadError] = useState<string | null>(null);

  const bedSelectId = useId();
  const scaleAxisId = useId();
  const scaleValueId = useId();
  const exportNameId = useId();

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

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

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

    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  const exceedsBed = Boolean(bbox && (bbox.x > bedWidth || bbox.y > bedDepth));

  // Update build plate grid when dimensions or overflow state change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (plateGroupRef.current) {
      scene.remove(plateGroupRef.current);
    }

    const nextPlate = createBuildPlateGroup(bedWidth, bedDepth, exceedsBed);
    scene.add(nextPlate);
    plateGroupRef.current = nextPlate;
  }, [bedWidth, bedDepth, exceedsBed]);

  // Sync active geometry into Three.js scene & recalculate bounding box
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (meshRef.current) {
      scene.remove(meshRef.current);
      (meshRef.current.material as THREE.Material).dispose();
      meshRef.current = null;
    }
    if (wireOverlayRef.current) {
      scene.remove(wireOverlayRef.current);
      (wireOverlayRef.current.material as THREE.Material).dispose();
      wireOverlayRef.current = null;
    }
    if (boxHelperRef.current) {
      scene.remove(boxHelperRef.current);
      boxHelperRef.current = null;
    }

    if (!geometry) {
      setBbox(null);
      return;
    }

    const material = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.42,
      metalness: 0.12,
      flatShading: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    meshRef.current = mesh;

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
      const fits = stats.x <= bedWidth && stats.y <= bedDepth;
      const boxHelper = new THREE.Box3Helper(
        geometry.boundingBox.clone(),
        new THREE.Color(fits ? 0x38bdf8 : 0xf59e0b)
      );
      boxHelper.visible = showBounds;
      scene.add(boxHelper);
      boxHelperRef.current = boxHelper;
    }

    fitCameraToModel(geometry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry]);

  // Toggle wireframe & bounding box visibility without resetting camera
  useEffect(() => {
    if (wireOverlayRef.current) {
      wireOverlayRef.current.visible = wireframe;
    }
    if (meshRef.current) {
      const mat = meshRef.current.material as THREE.MeshStandardMaterial;
      mat.transparent = wireframe;
      mat.opacity = wireframe ? 0.32 : 1.0;
      mat.needsUpdate = true;
    }
  }, [wireframe]);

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
    onGeometryChange(cloned, undefined, undefined, true);
  };

  const handlePlaceOnBed = () => {
    if (!geometry) return;
    const cloned = geometry.clone();
    placeGeometryOnBedAndCenter(cloned);
    onGeometryChange(cloned);
  };

  const handleRotate90 = (axis: 'x' | 'y' | 'z') => {
    if (!geometry) return;
    const cloned = geometry.clone();
    rotateGeometry90Deg(cloned, axis);
    onGeometryChange(cloned);
  };

  const handleLocal3DFile = async (file: File) => {
    setLocalLoadError(null);
    const lower = file.name.toLowerCase();
    let format: 'glb' | 'gltf' | 'stl' | 'obj' | 'ply' | null = null;
    if (lower.endsWith('.stl')) format = 'stl';
    else if (lower.endsWith('.glb')) format = 'glb';
    else if (lower.endsWith('.gltf')) format = 'gltf';
    else if (lower.endsWith('.obj')) format = 'obj';
    else if (lower.endsWith('.ply')) format = 'ply';

    if (!format) {
      setLocalLoadError('Formato non supportato. Carica un file .stl, .glb, .gltf, .obj o .ply.');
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
      onGeometryChange(
        loadedGeom,
        file.name.replace(/\.(stl|glb|gltf|obj|ply)$/i, ''),
        `File locale (${file.name})`,
        !autoScaledFromNormalized
      );
    } catch (err) {
      setLocalLoadError(err instanceof Error ? err.message : 'Impossibile leggere il file 3D selezionato.');
    }
  };

  return (
    <section className="viewer-section" aria-label="Viewer 3D e preparazione stampa">
      {/* Top Viewport Header & Controls */}
      <div className="viewer-toolbar">
        <div className="viewer-toolbar-group">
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

          <input
            ref={fileInputRef}
            type="file"
            accept=".stl,.glb,.gltf,.obj,.ply"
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
            <span>Apri .GLB / .STL</span>
          </button>
        </div>
      </div>

      {/* 3D Canvas Viewport */}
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
        {!geometry && (
          <div className="canvas-empty-overlay">
            <Box size={36} strokeWidth={1.4} aria-hidden="true" />
            <p className="empty-title">Nessun modello sul piatto ({bedWidth} × {bedDepth} mm)</p>
            <p className="empty-sub">
              Genera un modello dal pannello a sinistra oppure trascina qui un file <code>.glb</code> o <code>.stl</code> locale per verificare quote ed esportazione.
            </p>
          </div>
        )}

        {/* Source & Axis Legend HUD */}
        <div className="canvas-hud-top-left">
          {modelSourceLabel && <span className="hud-badge">{modelSourceLabel}</span>}
          <span className="hud-axes-legend">
            <span className="axis-x">X Larghezza</span> · <span className="axis-y">Y Profondità</span> ·{' '}
            <span className="axis-z">Z Altezza</span> (griglia 10/50 mm)
          </span>
        </div>

        {/* Quick 90 deg Orientation Controls */}
        {geometry && (
          <div className="canvas-hud-bottom-left" role="group" aria-label="Rotazione rapida modello di 90 gradi">
            <button type="button" className="btn-hud" onClick={() => handleRotate90('x')}>
              <RotateCw size={13} aria-hidden="true" /> Ruota X 90°
            </button>
            <button type="button" className="btn-hud" onClick={() => handleRotate90('y')}>
              <RotateCw size={13} aria-hidden="true" /> Ruota Y 90°
            </button>
            <button type="button" className="btn-hud" onClick={() => handleRotate90('z')}>
              <RotateCw size={13} aria-hidden="true" /> Ruota Z 90°
            </button>
          </div>
        )}
      </div>

      {localLoadError && (
        <div className="status-banner status-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{localLoadError}</span>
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
            Attenzione: l'ingombro XY ({bbox.x} × {bbox.y} mm) supera il piatto configurato ({bedWidth} × {bedDepth} mm). Riscala il modello o seleziona un piatto più grande.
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

        {/* Binary STL Export */}
        <div className="export-card">
          <label htmlFor={exportNameId} className="prep-card-header">
            Esportazione Slicer (.STL binario in mm)
          </label>
          <div className="export-controls-row">
            <input
              id={exportNameId}
              type="text"
              value={exportName}
              onChange={(e) => setExportName(e.target.value)}
              disabled={!geometry}
              placeholder="nome_file"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn-primary btn-export-stl"
              disabled={!geometry}
              onClick={() => {
                if (geometry) {
                  exportGeometryAsBinaryStl(geometry, exportName || 'modello_3d');
                }
              }}
            >
              <Download size={16} aria-hidden="true" />
              <span>Esporta .STL</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
