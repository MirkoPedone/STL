import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoundingBoxMm } from '../types';
import { parse3mfArrayBufferToGeometry } from './bambu3mfExporter';

/**
 * Strips extra attributes (uv, color, tangent, skinIndex...) so multiple meshes
 * from a GLB/OBJ scene can always be merged cleanly into a single manifold-ready BufferGeometry.
 */
function normalizeGeometryForMerge(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = geom.index ? geom.toNonIndexed() : geom.clone();
  const clean = new THREE.BufferGeometry();
  const pos = nonIndexed.getAttribute('position');
  if (!pos) {
    throw new Error('Mesh priva di attributo position.');
  }
  clean.setAttribute('position', pos.clone());
  clean.computeVertexNormals();
  return clean;
}

function extractMergedGeometryFromObject(root: THREE.Object3D): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];

  root.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) {
        const cloned = normalizeGeometryForMerge(mesh.geometry);
        cloned.applyMatrix4(mesh.matrixWorld);
        parts.push(cloned);
      }
    }
  });

  if (parts.length === 0) {
    throw new Error('Nessuna geometria poligonale trovata nel file 3D.');
  }

  if (parts.length === 1) {
    parts[0].computeVertexNormals();
    parts[0].computeBoundingBox();
    return parts[0];
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Impossibile unire le sotto-mesh del modello 3D.');
  }
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  return merged;
}

export interface LoadedMeshResult {
  geometry: THREE.BufferGeometry;
  autoScaledFromNormalized: boolean;
}

export async function parse3DBufferToGeometry(
  buffer: ArrayBuffer,
  formatHint: 'glb' | 'gltf' | 'stl' | 'obj' | 'ply' | '3mf',
  options?: { autoScaleTinyModelsToMm?: number }
): Promise<LoadedMeshResult> {
  let geometry: THREE.BufferGeometry;

  if (formatHint === '3mf') {
    const raw = parse3mfArrayBufferToGeometry(buffer);
    geometry = normalizeGeometryForMerge(raw);
    raw.dispose();
  } else if (formatHint === 'stl') {
    const loader = new STLLoader();
    const raw = loader.parse(buffer);
    geometry = normalizeGeometryForMerge(raw);
  } else if (formatHint === 'ply') {
    const loader = new PLYLoader();
    const raw = loader.parse(buffer);
    geometry = normalizeGeometryForMerge(raw);
  } else if (formatHint === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const loader = new OBJLoader();
    const group = loader.parse(text);
    geometry = extractMergedGeometryFromObject(group);
    // OBJ models from Image-to-3D tools are typically Y-up -> rotate to Z-up for 3D printing
    geometry.rotateX(Math.PI / 2);
  } else {
    // GLB / GLTF
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (parsed) => resolve(parsed),
        (err) => reject(err instanceof Error ? err : new Error('File GLB/GLTF non valido o corrotto.'))
      );
    });
    geometry = extractMergedGeometryFromObject(gltf.scene);
    // Standard glTF 2.0 is Y-up; rotate +90° around X so it stands upright on Z-up print bed
    geometry.rotateX(Math.PI / 2);
  }

  geometry.computeBoundingBox();
  let autoScaledFromNormalized = false;

  if (options?.autoScaleTinyModelsToMm && geometry.boundingBox) {
    const size = new THREE.Vector3();
    geometry.boundingBox.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z);
    // Image-to-3D networks output normalized meshes in [-0.5, 0.5] or [-1, 1] (~1-2 units)
    if (maxDim > 0 && maxDim < 5) {
      const factor = options.autoScaleTinyModelsToMm / maxDim;
      geometry.scale(factor, factor, factor);
      autoScaledFromNormalized = true;
    }
  }

  placeGeometryOnBedAndCenter(geometry);
  return { geometry, autoScaledFromNormalized };
}

export function placeGeometryOnBedAndCenter(geometry: THREE.BufferGeometry): void {
  geometry.computeBoundingBox();
  if (!geometry.boundingBox) return;

  const box = geometry.boundingBox;
  const centerX = (box.min.x + box.max.x) / 2;
  const centerY = (box.min.y + box.max.y) / 2;
  const minZ = box.min.z;

  geometry.translate(-centerX, -centerY, -minZ);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function scaleGeometryProportionally(
  geometry: THREE.BufferGeometry,
  axis: 'x' | 'y' | 'z' | 'max',
  targetMm: number
): void {
  if (!Number.isFinite(targetMm) || targetMm <= 0) return;
  geometry.computeBoundingBox();
  if (!geometry.boundingBox) return;

  const size = new THREE.Vector3();
  geometry.boundingBox.getSize(size);

  const currentDim =
    axis === 'max' ? Math.max(size.x, size.y, size.z) : axis === 'x' ? size.x : axis === 'y' ? size.y : size.z;

  if (currentDim <= 1e-6) return;

  const factor = targetMm / currentDim;
  const centerX = (geometry.boundingBox.min.x + geometry.boundingBox.max.x) / 2;
  const centerY = (geometry.boundingBox.min.y + geometry.boundingBox.max.y) / 2;
  const minZ = geometry.boundingBox.min.z;

  // Scale around current base center so it stays anchored on the bed
  geometry.translate(-centerX, -centerY, -minZ);
  geometry.scale(factor, factor, factor);
  geometry.translate(centerX, centerY, minZ);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function rotateGeometry90Deg(geometry: THREE.BufferGeometry, axis: 'x' | 'y' | 'z'): void {
  const rad = Math.PI / 2;
  if (axis === 'x') geometry.rotateX(rad);
  else if (axis === 'y') geometry.rotateY(rad);
  else geometry.rotateZ(rad);

  geometry.computeVertexNormals();
  placeGeometryOnBedAndCenter(geometry);
}

export function rotateGeometryEulerDeg(
  geometry: THREE.BufferGeometry,
  rotXDeg: number,
  rotYDeg: number,
  rotZDeg = 0
): void {
  if (rotXDeg) geometry.rotateX(THREE.MathUtils.degToRad(rotXDeg));
  if (rotYDeg) geometry.rotateY(THREE.MathUtils.degToRad(rotYDeg));
  if (rotZDeg) geometry.rotateZ(THREE.MathUtils.degToRad(rotZDeg));

  geometry.computeVertexNormals();
  placeGeometryOnBedAndCenter(geometry);
}

export function computeBoundingBoxMm(geometry: THREE.BufferGeometry): BoundingBoxMm {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox || new THREE.Box3();
  const size = new THREE.Vector3();
  box.getSize(size);

  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const triangles = index ? Math.floor(index.count / 3) : pos ? Math.floor(pos.count / 3) : 0;

  // Signed tetrahedron volume calculation (mm^3 -> cm^3)
  let signedVolumeMm3 = 0;
  if (pos && !index) {
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();
    const cross = new THREE.Vector3();

    for (let i = 0; i < pos.count; i += 3) {
      pA.fromBufferAttribute(pos, i);
      pB.fromBufferAttribute(pos, i + 1);
      pC.fromBufferAttribute(pos, i + 2);
      cross.crossVectors(pB, pC);
      signedVolumeMm3 += pA.dot(cross) / 6.0;
    }
  }
  const volumeCm3 = Math.abs(signedVolumeMm3) / 1000.0;

  return {
    x: Number(size.x.toFixed(2)),
    y: Number(size.y.toFixed(2)),
    z: Number(size.z.toFixed(2)),
    minZ: Number(box.min.z.toFixed(2)),
    centerX: Number(((box.min.x + box.max.x) / 2).toFixed(2)),
    centerY: Number(((box.min.y + box.max.y) / 2).toFixed(2)),
    triangles,
    volumeCm3: Number(volumeCm3.toFixed(2)),
  };
}

export function exportGeometryAsBinaryStl(geometry: THREE.BufferGeometry, baseName: string): void {
  const exportGeom = geometry.clone();
  exportGeom.computeVertexNormals();

  const tempMesh = new THREE.Mesh(exportGeom);
  tempMesh.updateMatrixWorld(true);

  const exporter = new STLExporter();
  const dataView = exporter.parse(tempMesh, { binary: true }) as DataView;

  const slice = (dataView.buffer as ArrayBuffer).slice(
    dataView.byteOffset,
    dataView.byteOffset + dataView.byteLength
  );
  const blob = new Blob([slice], { type: 'model/stl' });
  const url = URL.createObjectURL(blob);

  const sanitized =
    baseName
      .trim()
      .replace(/\.(stl|glb|gltf|obj|ply)$/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'modello_3d';

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${sanitized}.stl`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  exportGeom.dispose();
}

export type TestPrimitiveKind = 'cube' | 'cylinder' | 'sphere' | 'cone' | 'torus';

export function createTestPrimitiveGeometry(kind: TestPrimitiveKind): {
  geometry: THREE.BufferGeometry;
  defaultName: string;
  label: string;
} {
  let raw: THREE.BufferGeometry;
  let defaultName: string;
  let label: string;

  switch (kind) {
    case 'cylinder':
      raw = new THREE.CylinderGeometry(15, 15, 35, 36);
      raw.rotateX(Math.PI / 2);
      defaultName = 'cilindro_test';
      label = 'Cilindro 30×35 mm';
      break;
    case 'sphere':
      raw = new THREE.SphereGeometry(18, 36, 24);
      defaultName = 'sfera_test';
      label = 'Sfera Ø36 mm';
      break;
    case 'cone':
      raw = new THREE.ConeGeometry(18, 35, 36);
      raw.rotateX(Math.PI / 2);
      defaultName = 'cono_test';
      label = 'Cono 36×35 mm';
      break;
    case 'torus':
      raw = new THREE.TorusGeometry(16, 5, 24, 48);
      defaultName = 'anello_test';
      label = 'Anello 42×10 mm';
      break;
    case 'cube':
    default:
      raw = new THREE.BoxGeometry(30, 30, 30);
      defaultName = 'cubo_test';
      label = 'Cubo 30 mm';
      break;
  }

  const clean = normalizeGeometryForMerge(raw);
  raw.dispose();
  placeGeometryOnBedAndCenter(clean);
  return { geometry: clean, defaultName, label };
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}
