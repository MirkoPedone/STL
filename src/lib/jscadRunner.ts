import * as THREE from 'three';
import * as jscadNamespace from '@jscad/modeling';

const rawJscad =
  (jscadNamespace as unknown as { default?: typeof jscadNamespace }).default ?? jscadNamespace;

/**
 * Wraps @jscad/modeling with defensive parameter guards (e.g. clamping roundRadius
 * slightly below half of the smallest dimension so minor rounding overshoots don't throw).
 */
function createSafeJscad() {
  const safePrimitives = {
    ...rawJscad.primitives,
    roundedCuboid: (opts?: {
      size?: [number, number, number];
      center?: [number, number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && Array.isArray(opts.size) && typeof opts.roundRadius === 'number') {
        const maxR = Math.max(0.01, Math.min(...opts.size) / 2 - 0.05);
        return rawJscad.primitives.roundedCuboid({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedCuboid(opts);
    },
    roundedRectangle: (opts?: {
      size?: [number, number];
      center?: [number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && Array.isArray(opts.size) && typeof opts.roundRadius === 'number') {
        const maxR = Math.max(0.01, Math.min(...opts.size) / 2 - 0.05);
        return rawJscad.primitives.roundedRectangle({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedRectangle(opts);
    },
    roundedCylinder: (opts?: {
      radius?: number;
      height?: number;
      center?: [number, number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && typeof opts.roundRadius === 'number') {
        const r = opts.radius ?? 1;
        const h = opts.height ?? 2;
        const maxR = Math.max(0.01, Math.min(r, h / 2) - 0.05);
        return rawJscad.primitives.roundedCylinder({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedCylinder(opts);
    },
  };

  return {
    ...rawJscad,
    primitives: safePrimitives,
  };
}

interface ExtractedSolid {
  name: string;
  solid: unknown;
}

function isGeom3Like(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  try {
    const polys = rawJscad.geometries.geom3.toPolygons(val as never);
    return Array.isArray(polys);
  } catch {
    return false;
  }
}

function sanitizePartName(raw: string, fallbackIdx: number): string {
  const cleaned = raw
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `Parte_${fallbackIdx + 1}`;
}

function extractSolids(rawResult: unknown): ExtractedSolid[] {
  if (!rawResult) return [];

  if (
    typeof rawResult === 'object' &&
    !Array.isArray(rawResult) &&
    'parts' in (rawResult as Record<string, unknown>) &&
    Array.isArray((rawResult as Record<string, unknown>).parts)
  ) {
    return extractSolids((rawResult as Record<string, unknown>).parts);
  }

  if (Array.isArray(rawResult)) {
    const parts: ExtractedSolid[] = [];
    for (let i = 0; i < rawResult.length; i++) {
      const item = rawResult[i];
      if (!item) continue;
      if (typeof item === 'object' && 'solid' in (item as Record<string, unknown>)) {
        const obj = item as { name?: string; solid: unknown };
        if (isGeom3Like(obj.solid)) {
          parts.push({
            name: sanitizePartName(String(obj.name || `Parte_${i + 1}`), i),
            solid: obj.solid,
          });
        }
      } else if (isGeom3Like(item)) {
        parts.push({
          name: `Parte_${i + 1}`,
          solid: item,
        });
      }
    }
    return parts;
  }

  if (isGeom3Like(rawResult)) {
    return [{ name: '', solid: rawResult }];
  }

  return [];
}

function solidToBufferGeometry(solid: unknown): THREE.BufferGeometry {
  const polygons = rawJscad.geometries.geom3.toPolygons(solid as never) as Array<{
    vertices: Array<[number, number, number]>;
  }>;

  if (!polygons || polygons.length === 0) {
    throw new Error('Il solido generato non contiene poligoni validi.');
  }

  const positions: number[] = [];
  const normals: number[] = [];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (!verts || verts.length < 3) continue;

    // Fan triangulation of convex/planar JSCAD BSP polygon
    for (let i = 1; i < verts.length - 1; i++) {
      const p0 = verts[0];
      const p1 = verts[i];
      const p2 = verts[i + 1];

      vA.set(p0[0], p0[1], p0[2]);
      vB.set(p1[0], p1[1], p1[2]);
      vC.set(p2[0], p2[1], p2[2]);

      cb.subVectors(vC, vB);
      ab.subVectors(vA, vB);
      cb.cross(ab);
      if (cb.lengthSq() > 1e-12) {
        cb.normalize();
      } else {
        continue;
      }

      positions.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
      normals.push(cb.x, cb.y, cb.z, cb.x, cb.y, cb.z, cb.x, cb.y, cb.z);
    }
  }

  if (positions.length === 0) {
    throw new Error('Impossibile triangolare i poligoni del solido CAD.');
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return geometry;
}

export interface CompiledCadPart {
  name: string;
  geometry: THREE.BufferGeometry;
}

/**
 * Executes @jscad/modeling v2 code and returns 1 or more named parts.
 * Each part rests cleanly on Z=0; when multiple parts are returned, they are arranged
 * side-by-side along the Y axis with 15 mm clearance so they never overlap on the plate.
 */
export function executeJscadToParts(code: string): CompiledCadPart[] {
  const cleanCode = code
    .replace(/^```(?:javascript|js|ts)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const safeJscad = createSafeJscad();

  const runner = new Function(
    'jscad',
    `"use strict";\n${cleanCode}\n; if (typeof buildModel !== "function") { throw new Error("Il codice deve definire function buildModel(jscad) { ... }"); } return buildModel(jscad);`
  );

  const rawResult = runner(safeJscad);
  const extracted = extractSolids(rawResult);
  if (extracted.length === 0) {
    throw new Error('buildModel(jscad) non ha restituito alcun solido geom3 valido.');
  }

  const compiled = extracted.map((item) => {
    const geometry = solidToBufferGeometry(item.solid);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (box.min.y + box.max.y) / 2;
    geometry.translate(-cx, -cy, -box.min.z);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return {
      name: item.name,
      geometry,
      depthY: box.max.y - box.min.y,
    };
  });

  // Side-by-side print-bed layout along Y when assembly has 2+ parts
  if (compiled.length > 1) {
    const gapMm = 15;
    const totalDepthY =
      compiled.reduce((acc, p) => acc + p.depthY, 0) + gapMm * (compiled.length - 1);
    let cursorY = -totalDepthY / 2;

    for (const part of compiled) {
      const targetCenterY = cursorY + part.depthY / 2;
      part.geometry.translate(0, targetCenterY, 0);
      part.geometry.computeBoundingBox();
      part.geometry.computeBoundingSphere();
      cursorY += part.depthY + gapMm;
    }
  }

  return compiled.map(({ name, geometry }) => ({ name, geometry }));
}

export function executeJscadToGeometry(code: string): THREE.BufferGeometry {
  const parts = executeJscadToParts(code);
  return parts[0].geometry;
}
