import * as THREE from 'three';

export interface OrientationSuggestion {
  label: string;
  rotXDeg: number;
  rotYDeg: number;
  overhangArea60Mm2: number;
  bedContactAreaMm2: number;
  improvementPercent: number;
}

export interface GeometryPrintAnalysis {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  volumeCm3: number;
  totalAreaMm2: number;
  bedContactAreaMm2: number;
  overhangArea45Mm2: number;
  overhangArea60Mm2: number;
  overhangPercent45: number;
  overhangPercent60: number;
  stabilityRatio: number;
  needsSupport: boolean;
  recommendedSupportType: 'tree(auto)' | 'normal(auto)';
  recommendedSupportStyle: 'tree_organic' | 'tree_slim' | 'snug';
  needsBrim: boolean;
  recommendedBrimWidthMm: number;
  thinFeaturesDetected: boolean;
  triangles: number;
  orientationSuggestion: OrientationSuggestion | null;
}

interface RawMetricResult {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  volumeCm3: number;
  totalAreaMm2: number;
  bedContactAreaMm2: number;
  overhangArea45Mm2: number;
  overhangArea60Mm2: number;
  stabilityRatio: number;
  triangles: number;
}

function measureMetrics(
  geometry: THREE.BufferGeometry,
  rotationEuler?: THREE.Euler
): RawMetricResult {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!pos) {
    return {
      widthMm: 0,
      depthMm: 0,
      heightMm: 0,
      volumeCm3: 0,
      totalAreaMm2: 0,
      bedContactAreaMm2: 0,
      overhangArea45Mm2: 0,
      overhangArea60Mm2: 0,
      stabilityRatio: 0,
      triangles: 0,
    };
  }

  const rotMat = rotationEuler ? new THREE.Matrix4().makeRotationFromEuler(rotationEuler) : null;
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  // Pass 1: find bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const vCount = pos.count;
  const v = new THREE.Vector3();
  for (let i = 0; i < vCount; i++) {
    v.fromBufferAttribute(pos, i);
    if (rotMat) v.applyMatrix4(rotMat);
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }

  if (!Number.isFinite(minZ)) minZ = 0;

  // Pass 2: triangle areas, overhang & contact footprint
  let totalAreaMm2 = 0;
  let bedContactAreaMm2 = 0;
  let overhangArea45Mm2 = 0;
  let overhangArea60Mm2 = 0;
  let signedVolumeMm3 = 0;

  let contactMinX = Infinity;
  let contactMaxX = -Infinity;
  let contactMinY = Infinity;
  let contactMaxY = -Infinity;

  const sin45 = Math.SQRT1_2; // ~0.7071 (45° from vertical)
  const sin60 = Math.sqrt(3) / 2; // ~0.8660 (60° from vertical = 30° from horizontal)

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    if (rotMat) {
      a.applyMatrix4(rotMat);
      b.applyMatrix4(rotMat);
      c.applyMatrix4(rotMat);
    }

    // Shift Z so base sits at 0
    a.z -= minZ;
    b.z -= minZ;
    c.z -= minZ;

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const len = cross.length();
    if (len < 1e-9) continue;

    const area = 0.5 * len;
    totalAreaMm2 += area;

    // Signed volume
    const bcCrossX = b.y * c.z - b.z * c.y;
    const bcCrossY = b.z * c.x - b.x * c.z;
    const bcCrossZ = b.x * c.y - b.y * c.x;
    signedVolumeMm3 += (a.x * bcCrossX + a.y * bcCrossY + a.z * bcCrossZ) / 6;

    const nz = cross.z / len;
    const triMaxZ = Math.max(a.z, b.z, c.z);
    const triMinZ = Math.min(a.z, b.z, c.z);

    if (triMaxZ <= 0.45 && nz < -0.5) {
      bedContactAreaMm2 += area;
      contactMinX = Math.min(contactMinX, a.x, b.x, c.x);
      contactMaxX = Math.max(contactMaxX, a.x, b.x, c.x);
      contactMinY = Math.min(contactMinY, a.y, b.y, c.y);
      contactMaxY = Math.max(contactMaxY, a.y, b.y, c.y);
    } else if (triMinZ > 0.35 && nz < -sin45) {
      overhangArea45Mm2 += area;
      if (nz < -sin60) {
        overhangArea60Mm2 += area;
      }
    }
  }

  const widthMm = Math.max(0, maxX - minX);
  const depthMm = Math.max(0, maxY - minY);
  const heightMm = Math.max(0, maxZ - minZ);
  const contactSpanX = Number.isFinite(contactMinX) ? Math.max(1, contactMaxX - contactMinX) : Math.max(1, widthMm * 0.2);
  const contactSpanY = Number.isFinite(contactMinY) ? Math.max(1, contactMaxY - contactMinY) : Math.max(1, depthMm * 0.2);
  const minContactSpan = Math.min(contactSpanX, contactSpanY);
  const stabilityRatio = heightMm / Math.max(minContactSpan, 1);

  return {
    widthMm,
    depthMm,
    heightMm,
    volumeCm3: Math.abs(signedVolumeMm3) / 1000,
    totalAreaMm2,
    bedContactAreaMm2,
    overhangArea45Mm2,
    overhangArea60Mm2,
    stabilityRatio,
    triangles: triCount,
  };
}

export function analyzeGeometriesForPrinting(
  geometries: THREE.BufferGeometry[]
): GeometryPrintAnalysis | null {
  if (geometries.length === 0) return null;

  let totalAreaMm2 = 0;
  let bedContactAreaMm2 = 0;
  let overhangArea45Mm2 = 0;
  let overhangArea60Mm2 = 0;
  let volumeCm3 = 0;
  let triangles = 0;
  let maxStabilityRatio = 0;

  let unionBox: THREE.Box3 | null = null;

  for (const geom of geometries) {
    const m = measureMetrics(geom);
    totalAreaMm2 += m.totalAreaMm2;
    bedContactAreaMm2 += m.bedContactAreaMm2;
    overhangArea45Mm2 += m.overhangArea45Mm2;
    overhangArea60Mm2 += m.overhangArea60Mm2;
    volumeCm3 += m.volumeCm3;
    triangles += m.triangles;
    if (m.stabilityRatio > maxStabilityRatio) {
      maxStabilityRatio = m.stabilityRatio;
    }
    geom.computeBoundingBox();
    if (geom.boundingBox) {
      if (!unionBox) unionBox = geom.boundingBox.clone();
      else unionBox.union(geom.boundingBox);
    }
  }

  const size = new THREE.Vector3();
  if (unionBox) unionBox.getSize(size);

  const safeArea = Math.max(totalAreaMm2, 1);
  const overhangPercent45 = (overhangArea45Mm2 / safeArea) * 100;
  const overhangPercent60 = (overhangArea60Mm2 / safeArea) * 100;

  const needsSupport = overhangArea60Mm2 > 18 || overhangPercent60 > 1.8;

  // Heuristic: organic meshes have high triangle density per area, CAD parts have planar faces
  const triDensity = triangles / safeArea;
  const isLikelyOrganic = triDensity > 1.2 || triangles > 15000;
  const recommendedSupportType: 'tree(auto)' | 'normal(auto)' = isLikelyOrganic
    ? 'tree(auto)'
    : overhangPercent60 > 12
    ? 'normal(auto)'
    : 'tree(auto)';
  const recommendedSupportStyle: 'tree_organic' | 'tree_slim' | 'snug' =
    recommendedSupportType === 'normal(auto)'
      ? 'snug'
      : isLikelyOrganic
      ? 'tree_organic'
      : 'tree_slim';

  const footprintArea = Math.max(size.x * size.y, 1);
  const contactRatio = bedContactAreaMm2 / footprintArea;
  const needsBrim =
    bedContactAreaMm2 < 120 || maxStabilityRatio > 2.3 || (size.z > 20 && contactRatio < 0.14);
  const recommendedBrimWidthMm = maxStabilityRatio > 3.5 ? 8 : needsBrim ? 5 : 0;

  const minDim = Math.min(size.x, size.y, size.z);
  const thinFeaturesDetected = (minDim > 0 && minDim < 2.2) || triDensity > 4.0;

  // Evaluate orientation on the primary/first geometry when single object (keep fast for huge meshes)
  let orientationSuggestion: OrientationSuggestion | null = null;
  if (geometries.length === 1 && triangles <= 80000) {
    orientationSuggestion = findBetterOrientation(geometries[0], overhangArea60Mm2, bedContactAreaMm2);
  }

  return {
    widthMm: Number(size.x.toFixed(2)),
    depthMm: Number(size.y.toFixed(2)),
    heightMm: Number(size.z.toFixed(2)),
    volumeCm3: Number(volumeCm3.toFixed(2)),
    totalAreaMm2: Number(totalAreaMm2.toFixed(1)),
    bedContactAreaMm2: Number(bedContactAreaMm2.toFixed(1)),
    overhangArea45Mm2: Number(overhangArea45Mm2.toFixed(1)),
    overhangArea60Mm2: Number(overhangArea60Mm2.toFixed(1)),
    overhangPercent45: Number(overhangPercent45.toFixed(1)),
    overhangPercent60: Number(overhangPercent60.toFixed(1)),
    stabilityRatio: Number(maxStabilityRatio.toFixed(2)),
    needsSupport,
    recommendedSupportType,
    recommendedSupportStyle,
    needsBrim,
    recommendedBrimWidthMm,
    thinFeaturesDetected,
    triangles,
    orientationSuggestion,
  };
}

function findBetterOrientation(
  geometry: THREE.BufferGeometry,
  currentOverhang60: number,
  currentContact: number
): OrientationSuggestion | null {
  const score = (ov60: number, contact: number) => ov60 * 3.0 - Math.min(contact, 1200) * 0.18;
  const baseScore = score(currentOverhang60, currentContact);

  const candidates: Array<{ label: string; rx: number; ry: number }> = [
    { label: 'Ruota +90° su X', rx: 90, ry: 0 },
    { label: 'Ruota -90° su X', rx: -90, ry: 0 },
    { label: 'Ruota +90° su Y', rx: 0, ry: 90 },
    { label: 'Ruota -90° su Y', rx: 0, ry: -90 },
    { label: 'Capovolgi 180° su X', rx: 180, ry: 0 },
  ];

  let best: OrientationSuggestion | null = null;
  let bestScore = baseScore;

  for (const c of candidates) {
    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(c.rx),
      THREE.MathUtils.degToRad(c.ry),
      0,
      'XYZ'
    );
    const m = measureMetrics(geometry, euler);
    const s = score(m.overhangArea60Mm2, m.bedContactAreaMm2);
    if (s < bestScore - 25) {
      const reduction =
        currentOverhang60 > 10
          ? Math.round(((currentOverhang60 - m.overhangArea60Mm2) / currentOverhang60) * 100)
          : Math.round(((m.bedContactAreaMm2 - currentContact) / Math.max(currentContact, 20)) * 100);
      if (reduction >= 18) {
        bestScore = s;
        best = {
          label: c.label,
          rotXDeg: c.rx,
          rotYDeg: c.ry,
          overhangArea60Mm2: Number(m.overhangArea60Mm2.toFixed(1)),
          bedContactAreaMm2: Number(m.bedContactAreaMm2.toFixed(1)),
          improvementPercent: Math.min(99, Math.max(18, reduction)),
        };
      }
    }
  }

  return best;
}

/**
 * Builds a non-indexed BufferGeometry clone with vertex colors visualizing overhangs:
 * - Green: flat base touching Z=0
 * - Red: severe overhang (exceeds Bambu Studio threshold angle -> needs support)
 * - Amber: moderate overhang (45° to threshold)
 * - Slate blue: safe printable surface
 */
export function buildOverhangHeatmapGeometry(
  source: THREE.BufferGeometry,
  supportThresholdAngleFromHorizontalDeg = 30
): THREE.BufferGeometry {
  const geom = source.index ? source.toNonIndexed() : source.clone();
  const pos = geom.getAttribute('position');
  if (!pos) return geom;

  geom.computeBoundingBox();
  const minZ = geom.boundingBox?.min.z ?? 0;

  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  // Bambu threshold angle is measured from horizontal (e.g. 30° = 60° from vertical)
  const criticalFromVertDeg = Math.max(35, Math.min(75, 90 - supportThresholdAngleFromHorizontalDeg));
  const criticalSin = Math.sin(THREE.MathUtils.degToRad(criticalFromVertDeg));
  const moderateSin = Math.sin(THREE.MathUtils.degToRad(Math.max(35, criticalFromVertDeg - 15)));

  // Linear-ish RGB values for clean Three.js MeshStandardMaterial vertexColors
  const cSafe = [0.22, 0.56, 0.78];
  const cBase = [0.16, 0.76, 0.42];
  const cWarn = [0.96, 0.62, 0.08];
  const cCrit = [0.94, 0.24, 0.24];

  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const len = cross.length();
    const nz = len > 1e-9 ? cross.z / len : 0;

    const maxZ = Math.max(a.z, b.z, c.z) - minZ;
    const triMinZ = Math.min(a.z, b.z, c.z) - minZ;

    let col = cSafe;
    if (maxZ <= 0.45 && nz < -0.5) {
      col = cBase;
    } else if (triMinZ > 0.35 && nz < -criticalSin) {
      col = cCrit;
    } else if (triMinZ > 0.35 && nz < -moderateSin) {
      col = cWarn;
    }

    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = col[0];
      colors[idx + 1] = col[1];
      colors[idx + 2] = col[2];
    }
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a colored geometry preview showing Z-height color bands directly in the 3D viewer.
 */
export function buildHeightBandPreviewGeometry(
  source: THREE.BufferGeometry,
  defaultColorHex: string,
  bands: Array<{ fromMm: number; toMm: number; colorHex: string }>
): THREE.BufferGeometry {
  const geom = source.index ? source.toNonIndexed() : source.clone();
  const pos = geom.getAttribute('position');
  if (!pos) return geom;

  geom.computeBoundingBox();
  const minZ = geom.boundingBox?.min.z ?? 0;

  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();
  const defaultColor = new THREE.Color(defaultColorHex);
  const parsedBands = bands.map((b) => ({
    fromMm: b.fromMm,
    toMm: b.toMm,
    color: new THREE.Color(b.colorHex),
  }));

  for (let i = 0; i < pos.count; i += 3) {
    const zAvg = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3 - minZ;
    let chosen = defaultColor;
    for (const band of parsedBands) {
      if (zAvg >= band.fromMm && zAvg <= band.toMm) {
        chosen = band.color;
        break;
      }
    }
    tmpColor.copy(chosen);
    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = tmpColor.r;
      colors[idx + 1] = tmpColor.g;
      colors[idx + 2] = tmpColor.b;
    }
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}
