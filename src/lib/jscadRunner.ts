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

export function executeJscadToGeometry(code: string): THREE.BufferGeometry {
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
  if (!rawResult) {
    throw new Error('buildModel(jscad) non ha restituito alcun solido.');
  }

  const solid = Array.isArray(rawResult) ? rawJscad.booleans.union(...rawResult) : rawResult;
  const polygons = rawJscad.geometries.geom3.toPolygons(solid) as Array<{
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
