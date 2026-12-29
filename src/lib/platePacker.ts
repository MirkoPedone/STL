import type { CompiledPartMeta } from '../types';

export interface PlatePartInstance {
  instanceId: string;
  partName: string;
  copyIndex: number;
  partMeta: CompiledPartMeta;
  plateId: number;
  /** Center X relative to the plate center (0 = middle of build plate) */
  localX: number;
  /** Center Y relative to the plate center (0 = middle of build plate) */
  localY: number;
  rotationXDeg?: number;
  rotationYDeg?: number;
  rotationZDeg: number;
  effectiveWidthMm: number;
  effectiveDepthMm: number;
  overflowsPlate: boolean;
}

export interface BuildPlateLayout {
  plateId: number;
  label: string;
  /** World X center of this plate in the 3D scene */
  worldOffsetX: number;
  /** World Y center of this plate in the 3D scene */
  worldOffsetY: number;
  items: PlatePartInstance[];
  overflow: boolean;
  utilizationPct: number;
}

export interface MultiPlatePlan {
  bedMm: { x: number; y: number };
  gapMm: number;
  marginMm: number;
  plates: BuildPlateLayout[];
  totalCopies: number;
  overflowCount: number;
}

export function parseEmbeddedInlayPart(
  partName: string
): { prefix: string; role: 'base' | 'inlay' } | null {
  const baseMatch = partName.match(/^(.+)_Base$/i);
  if (baseMatch) return { prefix: baseMatch[1], role: 'base' };
  const inlayMatch = partName.match(/^(.+)_Intarsio(?:_.+)?$/i);
  if (inlayMatch) return { prefix: inlayMatch[1], role: 'inlay' };
  return null;
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RawPlacement {
  item: PlatePartInstance;
  x: number;
  y: number;
  w: number;
  h: number;
  rotDeg: 0 | 90 | 180 | 270;
  overflows: boolean;
}

function getEffectiveDims(
  meta: CompiledPartMeta,
  rotDeg: number
): { w: number; d: number } {
  const norm = ((rotDeg % 360) + 360) % 360;
  const swapped = Math.abs(norm - 90) < 45 || Math.abs(norm - 270) < 45;
  return {
    w: swapped ? meta.depthMm : meta.widthMm,
    d: swapped ? meta.widthMm : meta.depthMm,
  };
}

function rectsIntersect(a: FreeRect, b: FreeRect): boolean {
  return !(
    b.x >= a.x + a.w - 1e-6 ||
    b.x + b.w <= a.x + 1e-6 ||
    b.y >= a.y + a.h - 1e-6 ||
    b.y + b.h <= a.y + 1e-6
  );
}

function isContainedIn(a: FreeRect, b: FreeRect): boolean {
  return (
    a.x >= b.x - 1e-6 &&
    a.y >= b.y - 1e-6 &&
    a.x + a.w <= b.x + b.w + 1e-6 &&
    a.y + a.h <= b.y + b.h + 1e-6
  );
}

class MaxRectsBin {
  readonly width: number;
  readonly height: number;
  freeRects: FreeRect[];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.freeRects = [{ x: 0, y: 0, w: width, h: height }];
  }

  /**
   * Finds best placement (Best-Short-Side-Fit) trying both 0° and optional 90° rotation.
   */
  findBest(
    w: number,
    h: number,
    allowRotate: boolean,
    preferredRot: 0 | 90 | 180 | 270 = 0
  ): { x: number; y: number; w: number; h: number; rotDeg: 0 | 90 | 180 | 270; score: number } | null {
    let best: {
      x: number;
      y: number;
      w: number;
      h: number;
      rotDeg: 0 | 90 | 180 | 270;
      shortSide: number;
      longSide: number;
    } | null = null;

    const altRot: 0 | 90 | 180 | 270 = preferredRot === 90 || preferredRot === 270 ? 0 : 90;

    for (const r of this.freeRects) {
      // Orientation 1: preferred
      if (w <= r.w + 1e-4 && h <= r.h + 1e-4) {
        const leftoverX = Math.abs(r.w - w);
        const leftoverY = Math.abs(r.h - h);
        const shortSide = Math.min(leftoverX, leftoverY);
        const longSide = Math.max(leftoverX, leftoverY);
        if (
          !best ||
          shortSide < best.shortSide - 1e-4 ||
          (Math.abs(shortSide - best.shortSide) <= 1e-4 && longSide < best.longSide)
        ) {
          best = { x: r.x, y: r.y, w, h, rotDeg: preferredRot, shortSide, longSide };
        }
      }

      // Orientation 2: rotated 90°
      if (allowRotate && Math.abs(w - h) > 0.05 && h <= r.w + 1e-4 && w <= r.h + 1e-4) {
        const leftoverX = Math.abs(r.w - h);
        const leftoverY = Math.abs(r.h - w);
        const shortSide = Math.min(leftoverX, leftoverY);
        const longSide = Math.max(leftoverX, leftoverY);
        if (
          !best ||
          shortSide < best.shortSide - 1e-4 ||
          (Math.abs(shortSide - best.shortSide) <= 1e-4 && longSide < best.longSide)
        ) {
          best = { x: r.x, y: r.y, w: h, h: w, rotDeg: altRot, shortSide, longSide };
        }
      }
    }

    if (!best) return null;
    return {
      x: best.x,
      y: best.y,
      w: best.w,
      h: best.h,
      rotDeg: best.rotDeg,
      score: best.shortSide,
    };
  }

  commit(used: FreeRect): void {
    const next: FreeRect[] = [];
    for (const r of this.freeRects) {
      if (!rectsIntersect(r, used)) {
        next.push(r);
        continue;
      }
      // Split along all 4 sides
      if (used.x > r.x + 1e-4) {
        next.push({ x: r.x, y: r.y, w: used.x - r.x, h: r.h });
      }
      if (used.x + used.w < r.x + r.w - 1e-4) {
        next.push({
          x: used.x + used.w,
          y: r.y,
          w: r.x + r.w - (used.x + used.w),
          h: r.h,
        });
      }
      if (used.y > r.y + 1e-4) {
        next.push({ x: r.x, y: r.y, w: r.w, h: used.y - r.y });
      }
      if (used.y + used.h < r.y + r.h - 1e-4) {
        next.push({
          x: r.x,
          y: used.y + used.h,
          w: r.w,
          h: r.y + r.h - (used.y + used.h),
        });
      }
    }

    // Prune redundant rects fully contained inside another free rect
    const pruned: FreeRect[] = [];
    for (let i = 0; i < next.length; i++) {
      const a = next[i];
      if (a.w < 1 || a.h < 1) continue;
      let redundant = false;
      for (let j = 0; j < next.length; j++) {
        if (i !== j && isContainedIn(a, next[j])) {
          redundant = true;
          break;
        }
      }
      if (!redundant) pruned.push(a);
    }
    this.freeRects = pruned;
  }
}

function finalizePlateFromPlacements(
  plateId: number,
  placements: RawPlacement[],
  bedMm: { x: number; y: number }
): BuildPlateLayout {
  if (placements.length === 0) {
    return {
      plateId,
      label: `Piatto ${plateId}`,
      worldOffsetX: 0,
      worldOffsetY: 0,
      items: [],
      overflow: false,
      utilizationPct: 0,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let totalArea = 0;

  for (const p of placements) {
    if (p.x < minX) minX = p.x;
    if (p.x + p.w > maxX) maxX = p.x + p.w;
    if (p.y < minY) minY = p.y;
    if (p.y + p.h > maxY) maxY = p.y + p.h;
    totalArea += p.w * p.h;
  }

  const clusterCx = (minX + maxX) / 2;
  const clusterCy = (minY + maxY) / 2;
  const halfBedX = bedMm.x / 2 + 0.05;
  const halfBedY = bedMm.y / 2 + 0.05;

  const items: PlatePartInstance[] = placements.map((p) => {
    const localX = Number((p.x + p.w / 2 - clusterCx).toFixed(2));
    const localY = Number((p.y + p.h / 2 - clusterCy).toFixed(2));
    const outOfBounds =
      p.overflows ||
      Math.abs(localX) + p.w / 2 > halfBedX ||
      Math.abs(localY) + p.h / 2 > halfBedY;

    return {
      ...p.item,
      plateId,
      localX,
      localY,
      rotationZDeg: p.rotDeg,
      effectiveWidthMm: Number(p.w.toFixed(2)),
      effectiveDepthMm: Number(p.h.toFixed(2)),
      overflowsPlate: outOfBounds,
    };
  });

  const bedArea = Math.max(1, bedMm.x * bedMm.y);
  return {
    plateId,
    label: `Piatto ${plateId}`,
    worldOffsetX: 0,
    worldOffsetY: 0,
    items,
    overflow: items.some((i) => i.overflowsPlate),
    utilizationPct: Math.min(999, Math.round((totalArea / bedArea) * 100)),
  };
}

/**
 * Computes neat Bambu-Studio-style world coordinates for every plate in 3D space
 * (up to 3 plates per row, centered around origin).
 */
export function assignPlateWorldOffsets(
  plates: BuildPlateLayout[],
  bedMm: { x: number; y: number }
): BuildPlateLayout[] {
  const count = plates.length;
  if (count === 0) return [];

  const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const gapX = Math.max(48, Math.round(bedMm.x * 0.16));
  const gapY = Math.max(54, Math.round(bedMm.y * 0.18));

  const pitchX = bedMm.x + gapX;
  const pitchY = bedMm.y + gapY;

  return plates.map((plate, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const itemsInRow = row === rows - 1 ? count - row * cols : cols;
    const rowWidth = (itemsInRow - 1) * pitchX;
    const totalHeight = (rows - 1) * pitchY;

    const worldOffsetX = Number((col * pitchX - rowWidth / 2).toFixed(2));
    // First row in front (negative Y? Actually top-to-bottom or front-to-back: keep row 0 closest to viewer)
    const worldOffsetY = Number((totalHeight / 2 - row * pitchY).toFixed(2));

    return {
      ...plate,
      plateId: idx + 1,
      label: `Piatto ${idx + 1}`,
      worldOffsetX,
      worldOffsetY,
      items: plate.items.map((it) => ({ ...it, plateId: idx + 1 })),
    };
  });
}

function summarizePlan(
  plates: BuildPlateLayout[],
  bedMm: { x: number; y: number },
  gapMm: number,
  marginMm: number
): MultiPlatePlan {
  const positioned = assignPlateWorldOffsets(plates, bedMm);
  let totalCopies = 0;
  let overflowCount = 0;
  for (const pl of positioned) {
    totalCopies += pl.items.length;
    for (const it of pl.items) {
      if (it.overflowsPlate) overflowCount++;
    }
  }
  return {
    bedMm,
    gapMm,
    marginMm,
    plates: positioned,
    totalCopies,
    overflowCount,
  };
}

/**
 * Packs a list of instances onto the minimum number of build plates (Bambu Studio Auto-Arrange).
 * Supports automatic 0°/90° Z-rotation, inter-part spacing, edge margins, and centering on every plate.
 */
export function autoArrangePlates(
  instances: PlatePartInstance[],
  bedMm: { x: number; y: number },
  options?: { gapMm?: number; marginMm?: number; allowAutoRotate?: boolean }
): MultiPlatePlan {
  const gapMm = options?.gapMm ?? 10;
  const marginMm = options?.marginMm ?? 5;
  const allowAutoRotate = options?.allowAutoRotate ?? true;

  if (instances.length === 0) {
    return summarizePlan(
      [
        {
          plateId: 1,
          label: 'Piatto 1',
          worldOffsetX: 0,
          worldOffsetY: 0,
          items: [],
          overflow: false,
          utilizationPct: 0,
        },
      ],
      bedMm,
      gapMm,
      marginMm
    );
  }

  // Group embedded flush-inlay companions (*_Intarsio_*) with their *_Base so they stay
  // stacked at the exact same X/Y/rotation as ONE single multicolor object!
  const baseKeySet = new Set<string>();
  for (const inst of instances) {
    const parsed = parseEmbeddedInlayPart(inst.partName);
    if (parsed?.role === 'base') {
      baseKeySet.add(`${parsed.prefix}::${inst.copyIndex}`);
    }
  }
  const companionMap = new Map<string, PlatePartInstance[]>();
  const packableInstances: PlatePartInstance[] = [];
  for (const inst of instances) {
    const parsed = parseEmbeddedInlayPart(inst.partName);
    const key = parsed ? `${parsed.prefix}::${inst.copyIndex}` : '';
    if (parsed?.role === 'inlay' && baseKeySet.has(key)) {
      const list = companionMap.get(key) ?? [];
      list.push(inst);
      companionMap.set(key, list);
    } else {
      packableInstances.push(inst);
    }
  }

  // Largest footprint area first (First-Fit Decreasing)
  const sorted = [...packableInstances].sort((a, b) => {
    const areaA = a.partMeta.widthMm * a.partMeta.depthMm;
    const areaB = b.partMeta.widthMm * b.partMeta.depthMm;
    if (Math.abs(areaB - areaA) > 1) return areaB - areaA;
    return Math.max(b.partMeta.widthMm, b.partMeta.depthMm) - Math.max(a.partMeta.widthMm, a.partMeta.depthMm);
  });

  const usableW = Math.max(20, bedMm.x - 2 * marginMm);
  const usableD = Math.max(20, bedMm.y - 2 * marginMm);

  interface WorkingPlate {
    bin: MaxRectsBin;
    placements: RawPlacement[];
    isDedicatedOverflow: boolean;
  }

  const workingPlates: WorkingPlate[] = [];

  for (const inst of sorted) {
    const w0 = inst.partMeta.widthMm;
    const d0 = inst.partMeta.depthMm;

    // Check if the part fits individually on the full bed (with margin or tight zero-margin fallback)
    const fitsWithMargin0 = w0 <= usableW + 0.05 && d0 <= usableD + 0.05;
    const fitsWithMargin90 = allowAutoRotate && d0 <= usableW + 0.05 && w0 <= usableD + 0.05;
    const fitsFullBed0 = w0 <= bedMm.x + 0.05 && d0 <= bedMm.y + 0.05;
    const fitsFullBed90 = allowAutoRotate && d0 <= bedMm.x + 0.05 && w0 <= bedMm.y + 0.05;

    // Case 1: Part cannot fit on this bed even alone and rotated -> dedicated overflow plate
    if (!fitsFullBed0 && !fitsFullBed90) {
      // Pick orientation that minimizes overflow excess
      const excess0 = Math.max(0, w0 - bedMm.x) + Math.max(0, d0 - bedMm.y);
      const excess90 = Math.max(0, d0 - bedMm.x) + Math.max(0, w0 - bedMm.y);
      const rot: 0 | 90 = allowAutoRotate && excess90 < excess0 - 0.5 ? 90 : 0;
      const effW = rot === 90 ? d0 : w0;
      const effD = rot === 90 ? w0 : d0;

      workingPlates.push({
        bin: new MaxRectsBin(0, 0),
        placements: [
          {
            item: inst,
            x: 0,
            y: 0,
            w: effW,
            h: effD,
            rotDeg: rot,
            overflows: true,
          },
        ],
        isDedicatedOverflow: true,
      });
      continue;
    }

    // Case 2: Part fits only tightly without safety margin -> dedicated tight plate (valid fit!)
    if (!fitsWithMargin0 && !fitsWithMargin90) {
      const rot: 0 | 90 = !fitsFullBed0 && fitsFullBed90 ? 90 : 0;
      const effW = rot === 90 ? d0 : w0;
      const effD = rot === 90 ? w0 : d0;
      workingPlates.push({
        bin: new MaxRectsBin(0, 0),
        placements: [
          {
            item: inst,
            x: 0,
            y: 0,
            w: effW,
            h: effD,
            rotDeg: rot,
            overflows: false,
          },
        ],
        isDedicatedOverflow: true,
      });
      continue;
    }

    // Case 3: Standard MaxRects packing with spacing (pack padded by +gapMm on each item inside bin + gapMm)
    const padW = w0 + gapMm;
    const padD = d0 + gapMm;
    let placed = false;

    let bestPlateIdx = -1;
    let bestFit: ReturnType<MaxRectsBin['findBest']> = null;

    for (let pIdx = 0; pIdx < workingPlates.length; pIdx++) {
      const wp = workingPlates[pIdx];
      if (wp.isDedicatedOverflow) continue;
      const fit = wp.bin.findBest(padW, padD, allowAutoRotate, 0);
      if (fit && (!bestFit || fit.score < bestFit.score)) {
        bestFit = fit;
        bestPlateIdx = pIdx;
      }
    }

    if (bestPlateIdx >= 0 && bestFit) {
      const wp = workingPlates[bestPlateIdx];
      wp.bin.commit({ x: bestFit.x, y: bestFit.y, w: bestFit.w, h: bestFit.h });
      wp.placements.push({
        item: inst,
        x: bestFit.x,
        y: bestFit.y,
        w: bestFit.w - gapMm,
        h: bestFit.h - gapMm,
        rotDeg: bestFit.rotDeg,
        overflows: false,
      });
      placed = true;
    }

    if (!placed) {
      const freshBin = new MaxRectsBin(usableW + gapMm, usableD + gapMm);
      const fit = freshBin.findBest(padW, padD, allowAutoRotate, 0);
      if (fit) {
        freshBin.commit({ x: fit.x, y: fit.y, w: fit.w, h: fit.h });
        workingPlates.push({
          bin: freshBin,
          placements: [
            {
              item: inst,
              x: fit.x,
              y: fit.y,
              w: fit.w - gapMm,
              h: fit.h - gapMm,
              rotDeg: fit.rotDeg,
              overflows: false,
            },
          ],
          isDedicatedOverflow: false,
        });
      } else {
        // Safety fallback
        workingPlates.push({
          bin: new MaxRectsBin(0, 0),
          placements: [{ item: inst, x: 0, y: 0, w: w0, h: d0, rotDeg: 0, overflows: !fitsFullBed0 }],
          isDedicatedOverflow: true,
        });
      }
    }
  }

  const finalized = workingPlates.map((wp, idx) => {
    const plate = finalizePlateFromPlacements(idx + 1, wp.placements, bedMm);
    if (companionMap.size === 0) return plate;
    const expandedItems: PlatePartInstance[] = [];
    for (const item of plate.items) {
      expandedItems.push(item);
      const parsed = parseEmbeddedInlayPart(item.partName);
      if (parsed?.role === 'base') {
        const key = `${parsed.prefix}::${item.copyIndex}`;
        const companions = companionMap.get(key);
        if (companions) {
          for (const comp of companions) {
            expandedItems.push({
              ...comp,
              plateId: plate.plateId,
              localX: item.localX,
              localY: item.localY,
              rotationZDeg: item.rotationZDeg,
              effectiveWidthMm: item.effectiveWidthMm,
              effectiveDepthMm: item.effectiveDepthMm,
              overflowsPlate: item.overflowsPlate,
            });
          }
        }
      }
    }
    return { ...plate, items: expandedItems };
  });
  return summarizePlan(finalized, bedMm, gapMm, marginMm);
}

/**
 * Re-packs items belonging to ONE plate while preserving each item's current rotationZDeg.
 * If items exceed this single plate, stacks extra items cleanly next to the packed ones and flags overflow.
 */
function repackSinglePlatePreservingRotation(
  plateId: number,
  items: PlatePartInstance[],
  bedMm: { x: number; y: number },
  gapMm: number,
  marginMm: number
): BuildPlateLayout {
  if (items.length === 0) {
    return finalizePlateFromPlacements(plateId, [], bedMm);
  }

  const usableW = Math.max(20, bedMm.x - 2 * marginMm);
  const usableD = Math.max(20, bedMm.y - 2 * marginMm);
  const bin = new MaxRectsBin(usableW + gapMm, usableD + gapMm);
  const placements: RawPlacement[] = [];
  let overflowCursorY = usableD + gapMm;

  for (const item of items) {
    const { w, d } = getEffectiveDims(item.partMeta, item.rotationZDeg);
    const snapRot = ((((Math.round(item.rotationZDeg / 90) * 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270;
    const fit = bin.findBest(w + gapMm, d + gapMm, false, snapRot);
    if (fit) {
      bin.commit({ x: fit.x, y: fit.y, w: fit.w, h: fit.h });
      placements.push({
        item,
        x: fit.x,
        y: fit.y,
        w,
        h: d,
        rotDeg: snapRot,
        overflows: false,
      });
    } else if (items.length === 1 && w <= bedMm.x + 0.05 && d <= bedMm.y + 0.05) {
      // Single tight-fit item
      placements.push({
        item,
        x: 0,
        y: 0,
        w,
        h: d,
        rotDeg: snapRot,
        overflows: false,
      });
    } else {
      placements.push({
        item,
        x: 0,
        y: overflowCursorY,
        w,
        h: d,
        rotDeg: snapRot,
        overflows: true,
      });
      overflowCursorY += d + gapMm;
    }
  }

  return finalizePlateFromPlacements(plateId, placements, bedMm);
}

export function createInitialMultiPlatePlan(
  parts: CompiledPartMeta[],
  bedMm: { x: number; y: number },
  gapMm = 10,
  marginMm = 5
): MultiPlatePlan {
  const instances: PlatePartInstance[] = parts.map((p) => ({
    instanceId: `${p.name}#1`,
    partName: p.name,
    copyIndex: 1,
    partMeta: p,
    plateId: 1,
    localX: 0,
    localY: 0,
    rotationZDeg: 0,
    effectiveWidthMm: p.widthMm,
    effectiveDepthMm: p.depthMm,
    overflowsPlate: false,
  }));
  return autoArrangePlates(instances, bedMm, { gapMm, marginMm, allowAutoRotate: true });
}

export function getAllPlanInstances(plan: MultiPlatePlan): PlatePartInstance[] {
  return plan.plates.flatMap((pl) => pl.items);
}

export function rearrangeEntirePlan(
  plan: MultiPlatePlan,
  nextBedMm?: { x: number; y: number },
  nextGapMm?: number
): MultiPlatePlan {
  const all = getAllPlanInstances(plan);
  return autoArrangePlates(all, nextBedMm ?? plan.bedMm, {
    gapMm: nextGapMm ?? plan.gapMm,
    marginMm: plan.marginMm,
    allowAutoRotate: true,
  });
}

export function duplicatePartInPlan(
  plan: MultiPlatePlan,
  partMeta: CompiledPartMeta
): MultiPlatePlan {
  const all = getAllPlanInstances(plan);
  const existingCopies = all.filter((i) => i.partName === partMeta.name);
  const nextCopyIdx =
    existingCopies.reduce((mx, i) => Math.max(mx, i.copyIndex), 0) + 1;

  const newInst: PlatePartInstance = {
    instanceId: `${partMeta.name}#${nextCopyIdx}`,
    partName: partMeta.name,
    copyIndex: nextCopyIdx,
    partMeta,
    plateId: 1,
    localX: 0,
    localY: 0,
    rotationZDeg: 0,
    effectiveWidthMm: partMeta.widthMm,
    effectiveDepthMm: partMeta.depthMm,
    overflowsPlate: false,
  };

  return autoArrangePlates([...all, newInst], plan.bedMm, {
    gapMm: plan.gapMm,
    marginMm: plan.marginMm,
    allowAutoRotate: true,
  });
}

export function removeInstanceFromPlan(
  plan: MultiPlatePlan,
  instanceId: string
): MultiPlatePlan {
  const updatedPlates = plan.plates
    .map((pl) => {
      const remaining = pl.items.filter((i) => i.instanceId !== instanceId);
      if (remaining.length === pl.items.length) return pl;
      return repackSinglePlatePreservingRotation(
        pl.plateId,
        remaining,
        plan.bedMm,
        plan.gapMm,
        plan.marginMm
      );
    })
    .filter((pl, _idx, arr) => pl.items.length > 0 || arr.length === 1);

  return summarizePlan(
    updatedPlates.length > 0 ? updatedPlates : [finalizePlateFromPlacements(1, [], plan.bedMm)],
    plan.bedMm,
    plan.gapMm,
    plan.marginMm
  );
}

/**
 * Moves a specific part instance to targetPlateId (or pass 0 to create a brand-new plate).
 */
export function moveInstanceToPlate(
  plan: MultiPlatePlan,
  instanceId: string,
  targetPlateId: number
): MultiPlatePlan {
  let moving: PlatePartInstance | null = null;
  const platesWithout = plan.plates.map((pl) => {
    const found = pl.items.find((i) => i.instanceId === instanceId);
    if (found) moving = found;
    const remaining = pl.items.filter((i) => i.instanceId !== instanceId);
    return { ...pl, items: remaining };
  });

  if (!moving) return plan;
  const movedItem: PlatePartInstance = moving;

  let nextPlates: BuildPlateLayout[];
  if (targetPlateId === 0 || !platesWithout.some((p) => p.plateId === targetPlateId)) {
    const newId = platesWithout.length + 1;
    nextPlates = [
      ...platesWithout,
      repackSinglePlatePreservingRotation(newId, [movedItem], plan.bedMm, plan.gapMm, plan.marginMm),
    ];
  } else {
    nextPlates = platesWithout.map((pl) => {
      if (pl.plateId === targetPlateId) {
        return repackSinglePlatePreservingRotation(
          pl.plateId,
          [...pl.items, movedItem],
          plan.bedMm,
          plan.gapMm,
          plan.marginMm
        );
      }
      return repackSinglePlatePreservingRotation(
        pl.plateId,
        pl.items,
        plan.bedMm,
        plan.gapMm,
        plan.marginMm
      );
    });
  }

  // Drop empty source plates if multiple plates exist
  const cleaned = nextPlates.filter((pl) => pl.items.length > 0);
  return summarizePlan(
    cleaned.length > 0 ? cleaned : [finalizePlateFromPlacements(1, [], plan.bedMm)],
    plan.bedMm,
    plan.gapMm,
    plan.marginMm
  );
}

export function rotateInstanceInPlan(
  plan: MultiPlatePlan,
  instanceId: string
): MultiPlatePlan {
  const nextPlates = plan.plates.map((pl) => {
    if (!pl.items.some((i) => i.instanceId === instanceId)) return pl;
    const rotated = pl.items.map((i) => {
      if (i.instanceId !== instanceId) return i;
      const nextRot = ((i.rotationZDeg + 90) % 360) as 0 | 90 | 180 | 270;
      const { w, d } = getEffectiveDims(i.partMeta, nextRot);
      return {
        ...i,
        rotationZDeg: nextRot,
        effectiveWidthMm: w,
        effectiveDepthMm: d,
      };
    });
    return repackSinglePlatePreservingRotation(
      pl.plateId,
      rotated,
      plan.bedMm,
      plan.gapMm,
      plan.marginMm
    );
  });

  return summarizePlan(nextPlates, plan.bedMm, plan.gapMm, plan.marginMm);
}

export function setInstanceRotationInPlan(
  plan: MultiPlatePlan,
  instanceId: string,
  rot: { x: number; y: number; z: number }
): MultiPlatePlan {
  const normAngle = (deg: number) => {
    const r = Number((((deg % 360) + 360) % 360).toFixed(2));
    return Math.abs(r - 360) < 1e-3 ? 0 : r;
  };
  const rx = normAngle(rot.x);
  const ry = normAngle(rot.y);
  const rz = normAngle(rot.z);

  // If the target belongs to an embedded flush-inlay assembly, rotate all companions together!
  let targetGroupKey: string | null = null;
  for (const pl of plan.plates) {
    const found = pl.items.find((i) => i.instanceId === instanceId);
    if (found) {
      const parsed = parseEmbeddedInlayPart(found.partName);
      if (parsed) targetGroupKey = `${parsed.prefix}::${found.copyIndex}`;
      break;
    }
  }

  const nextPlates = plan.plates.map((pl) => ({
    ...pl,
    items: pl.items.map((i) => {
      const parsed = parseEmbeddedInlayPart(i.partName);
      const sameGroup =
        targetGroupKey !== null && parsed !== null && `${parsed.prefix}::${i.copyIndex}` === targetGroupKey;
      if (i.instanceId !== instanceId && !sameGroup) return i;
      const { w, d } = getEffectiveDims(i.partMeta, rz);
      return {
        ...i,
        rotationXDeg: rx,
        rotationYDeg: ry,
        rotationZDeg: rz,
        effectiveWidthMm: w,
        effectiveDepthMm: d,
      };
    }),
  }));

  return summarizePlan(nextPlates, plan.bedMm, plan.gapMm, plan.marginMm);
}

export function addEmptyPlateToPlan(plan: MultiPlatePlan): MultiPlatePlan {
  const newId = plan.plates.length + 1;
  const nextPlates = [
    ...plan.plates,
    finalizePlateFromPlacements(newId, [], plan.bedMm),
  ];
  return summarizePlan(nextPlates, plan.bedMm, plan.gapMm, plan.marginMm);
}
