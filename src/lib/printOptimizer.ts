import {
  getFilamentById,
  getPrinterById,
  type AmsSlotConfig,
  type BambuPrinterId,
  type NozzleDiameterMm,
} from './bambuLibrary';
import type { GeometryPrintAnalysis } from './geometryAnalysis';

export interface PrintPriorities {
  /** 0..1 */
  strength: number;
  /** 0..1 */
  speed: number;
  /** 0..1 */
  quality: number;
}

export type InfillPattern =
  | 'gyroid'
  | 'crosshatch'
  | 'cubic'
  | 'adaptivecubic'
  | 'grid'
  | 'rectilinear'
  | 'lightning';

export type WallGenerator = 'arachne' | 'classic';
export type SeamPosition = 'aligned' | 'back' | 'nearest' | 'random';
export type IroningType = 'no ironing' | 'top';
export type SupportType = 'tree(auto)' | 'normal(auto)';
export type SupportStyle = 'default' | 'tree_organic' | 'tree_slim' | 'tree_strong' | 'snug' | 'grid';
export type BrimType = 'auto_brim' | 'no_brim' | 'outer_only' | 'outer_and_inner';
export type FuzzySkinType = 'none' | 'contour';

export interface BambuProcessSettings {
  // Quality tab
  layer_height: number;
  initial_layer_print_height: number;
  line_width: number;
  outer_wall_line_width: number;
  wall_generator: WallGenerator;
  seam_position: SeamPosition;
  ironing_type: IroningType;
  elefant_foot_compensation: number;
  precise_outer_wall: boolean;
  wall_sequence: 'inner wall/outer wall' | 'outer wall/inner wall';

  // Strength tab
  wall_loops: number;
  top_shell_layers: number;
  bottom_shell_layers: number;
  sparse_infill_density: number; // percent 0..100
  sparse_infill_pattern: InfillPattern;

  // Speed tab
  outer_wall_speed: number;
  inner_wall_speed: number;
  sparse_infill_speed: number;
  top_surface_speed: number;
  initial_layer_speed: number;
  slow_down_for_overhangs: boolean;

  // Support tab
  enable_support: boolean;
  support_type: SupportType;
  support_style: SupportStyle;
  support_threshold_angle: number; // deg from horizontal (default 30)
  support_on_build_plate_only: boolean;
  support_top_z_distance: number;
  support_interface_top_layers: number;
  support_interface_filament: number; // 0 = auto/same, 1..N = AMS slot

  // Others tab
  brim_type: BrimType;
  brim_width: number;
  enable_prime_tower: boolean;
  prime_tower_width: number;
  flush_multiplier: number;
  flush_into_infill: boolean;
  fuzzy_skin: FuzzySkinType;
}

export interface RadarMetrics {
  strength: number; // 0..100
  quality: number; // 0..100
  speed: number; // 0..100
  efficiency: number; // 0..100 (material savings)
  reliability: number; // 0..100 (bed adhesion & overhang safety)
}

export interface PrintEstimate {
  estimatedMinutes: number;
  modelGrams: number;
  supportGrams: number;
  flushGrams: number;
  totalGrams: number;
  estimatedCostEur: number;
  layerCount: number;
  colorChanges: number;
}

export interface OptimizedPrintPlan {
  autoSettings: BambuProcessSettings;
  effectiveSettings: BambuProcessSettings;
  radar: RadarMetrics;
  estimate: PrintEstimate;
  reasoning: string[];
}

export interface PriorityPreset {
  id: string;
  label: string;
  shortDesc: string;
  priorities: PrintPriorities;
}

export const PRIORITY_PRESETS: PriorityPreset[] = [
  {
    id: 'balanced',
    label: 'Bilanciato Bambu',
    shortDesc: 'Equilibrio ottimale tra estetica, robustezza e tempo.',
    priorities: { strength: 0.34, speed: 0.33, quality: 0.33 },
  },
  {
    id: 'fast',
    label: 'Prototipo Lampo',
    shortDesc: 'Verifica ingombri e incastri nel minor tempo possibile.',
    priorities: { strength: 0.14, speed: 0.74, quality: 0.12 },
  },
  {
    id: 'quality',
    label: 'Estetica / Miniatura',
    shortDesc: 'Layer sottili, pareti esterne lente e dettagli nitidi.',
    priorities: { strength: 0.18, speed: 0.1, quality: 0.72 },
  },
  {
    id: 'strength',
    label: 'Meccanico / Staffa',
    shortDesc: 'Pareti spesse, Gyroid robusto e forte adesione tra layer.',
    priorities: { strength: 0.72, speed: 0.1, quality: 0.18 },
  },
];

export function normalizePriorities(p: PrintPriorities): PrintPriorities {
  const s = Math.max(0, p.strength);
  const v = Math.max(0, p.speed);
  const q = Math.max(0, p.quality);
  const sum = s + v + q;
  if (sum <= 1e-6) {
    return { strength: 1 / 3, speed: 1 / 3, quality: 1 / 3 };
  }
  return { strength: s / sum, speed: v / sum, quality: q / sum };
}

function snapLayerHeight(nozzleMm: NozzleDiameterMm, rawMm: number): number {
  const allowedByNozzle: Record<NozzleDiameterMm, number[]> = {
    0.2: [0.06, 0.08, 0.1, 0.12, 0.14],
    0.4: [0.08, 0.12, 0.16, 0.2, 0.24, 0.28],
    0.6: [0.18, 0.24, 0.3, 0.36, 0.42],
    0.8: [0.24, 0.32, 0.4, 0.48, 0.56],
  };
  const steps = allowedByNozzle[nozzleMm] ?? allowedByNozzle[0.4];
  let best = steps[0];
  let bestDiff = Math.abs(rawMm - best);
  for (const s of steps) {
    const diff = Math.abs(rawMm - s);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}

export function computeOptimizedPrintPlan(params: {
  printerId: BambuPrinterId;
  nozzleMm: NozzleDiameterMm;
  primaryFilamentId: string;
  slots: AmsSlotConfig[];
  activeColorCount: number;
  heightBandCount: number;
  supportInterfaceSlot: number;
  priorities: PrintPriorities;
  analysis: GeometryPrintAnalysis | null;
  overrides: Partial<BambuProcessSettings>;
}): OptimizedPrintPlan {
  const p = normalizePriorities(params.priorities);
  const printer = getPrinterById(params.printerId);
  const filament = getFilamentById(params.primaryFilamentId);
  const nozzle = params.nozzleMm;
  const analysis = params.analysis;

  // 1. Layer height driven by Quality vs Speed (clamped to physical nozzle range 25%..70% of nozzle)
  const minLh = nozzle * 0.25;
  const maxLh = nozzle * 0.7;
  // Speed pushes layer height up, Quality pushes down, Strength stays moderate-low (better interlayer bonding at ~40-50%)
  const lhFactor = Math.max(0, Math.min(1, 0.48 + p.speed * 0.55 - p.quality * 0.52 - p.strength * 0.06));
  const layer_height = snapLayerHeight(nozzle, minLh + (maxLh - minLh) * lhFactor);
  const initial_layer_print_height = Number(
    Math.max(layer_height, Math.min(nozzle * 0.6, nozzle === 0.2 ? 0.12 : 0.2)).toFixed(2)
  );

  // 2. Line widths
  const line_width = Number((nozzle * 1.05).toFixed(2));
  const outer_wall_line_width = Number((nozzle * (p.quality > 0.55 ? 1.0 : 1.05)).toFixed(2));

  // 3. Wall loops (huge impact on mechanical strength!)
  const baseWalls = nozzle >= 0.6 ? 2 : 2;
  const extraWalls = Math.round(p.strength * 4.2 + p.quality * 0.6 - p.speed * 0.6);
  const wall_loops = Math.max(2, Math.min(6, baseWalls + extraWalls));

  // 4. Top / bottom shells (target >= 0.8mm standard, up to 1.4mm for high strength)
  const targetShellMm = 0.75 + p.strength * 0.65 + p.quality * 0.25 - p.speed * 0.2;
  const top_shell_layers = Math.max(3, Math.min(9, Math.ceil(targetShellMm / layer_height)));
  const bottom_shell_layers = Math.max(3, Math.min(7, Math.ceil((targetShellMm * 0.85) / layer_height)));

  // 5. Sparse infill density & pattern
  const rawInfill = Math.round((8 + p.strength * 40 - p.speed * 6 + p.quality * 4) / 5) * 5;
  const sparse_infill_density = Math.max(10, Math.min(55, rawInfill));

  let sparse_infill_pattern: InfillPattern = 'gyroid';
  if (p.strength >= 0.45) {
    sparse_infill_pattern = 'gyroid';
  } else if (p.speed >= 0.55) {
    sparse_infill_pattern = 'adaptivecubic';
  } else if (p.quality >= 0.55) {
    sparse_infill_pattern = 'crosshatch';
  } else {
    sparse_infill_pattern = 'gyroid';
  }

  // 6. Wall generator, seam, ironing, precision
  const wall_generator: WallGenerator =
    p.quality >= 0.35 || analysis?.thinFeaturesDetected ? 'arachne' : 'classic';
  const seam_position: SeamPosition = p.quality >= 0.5 ? 'aligned' : p.speed >= 0.6 ? 'nearest' : 'aligned';
  const ironing_type: IroningType = p.quality >= 0.68 ? 'top' : 'no ironing';
  const precise_outer_wall = p.quality >= 0.45 || p.strength >= 0.55;
  const wall_sequence: 'inner wall/outer wall' | 'outer wall/inner wall' =
    p.quality >= 0.55 && !(analysis?.needsSupport) ? 'outer wall/inner wall' : 'inner wall/outer wall';
  const elefant_foot_compensation = p.quality >= 0.45 ? 0.15 : 0.1;

  // 7. Speeds (physics-capped by filament Max Volumetric Speed & printer kinematics!)
  const maxFlowSpeed = Math.floor(filament.maxVolumetricSpeed / (layer_height * line_width));
  const kinematicsMul = printer.speedMultiplier;

  const rawOuterWall = (55 + p.speed * 175 - p.quality * 45 - p.strength * 25) * kinematicsMul;
  const silkCap = filament.recommendedOuterWallSpeed ?? 260;
  const outer_wall_speed = Math.max(
    35,
    Math.min(Math.round(rawOuterWall / 5) * 5, maxFlowSpeed, silkCap)
  );

  const rawInnerWall = (110 + p.speed * 190 - p.quality * 35 - p.strength * 20) * kinematicsMul;
  const inner_wall_speed = Math.max(
    55,
    Math.min(Math.round(rawInnerWall / 10) * 10, maxFlowSpeed)
  );

  const rawInfillSpeed = (140 + p.speed * 220 - p.strength * 35) * kinematicsMul;
  const sparse_infill_speed = Math.max(
    70,
    Math.min(Math.round(rawInfillSpeed / 10) * 10, maxFlowSpeed)
  );

  const top_surface_speed = Math.max(
    45,
    Math.min(Math.round(((70 + p.speed * 110 - p.quality * 35) * kinematicsMul) / 5) * 5, maxFlowSpeed)
  );
  const initial_layer_speed = filament.materialType === 'PETG' || filament.materialType === 'TPU' ? 35 : 50;
  const slow_down_for_overhangs = true;

  // 8. Supports (informed by real 3D mesh analysis + dedicated support interface!)
  const enable_support = Boolean(analysis?.needsSupport);
  const support_type: SupportType = analysis?.recommendedSupportType ?? 'tree(auto)';
  const support_style: SupportStyle = analysis?.recommendedSupportStyle ?? 'tree_organic';
  const support_threshold_angle = p.quality >= 0.55 ? 35 : 30;
  const support_on_build_plate_only = true;

  // Dedicated support interface (e.g. Bambu Support for PLA/PETG or PETG on PLA)
  let support_top_z_distance = Number(Math.max(0.16, layer_height).toFixed(2));
  let support_interface_top_layers = 2;
  if (params.supportInterfaceSlot > 0) {
    const intSlot = params.slots.find((s) => s.slotIndex === params.supportInterfaceSlot);
    if (intSlot) {
      const intFil = getFilamentById(intSlot.filamentId);
      const isDedicatedCombo =
        intFil.isSupportInterface ||
        (filament.materialType === 'PLA' && intFil.materialType === 'PETG') ||
        (filament.materialType === 'PETG' && intFil.materialType === 'PLA');
      if (isDedicatedCombo) {
        support_top_z_distance = 0;
        support_interface_top_layers = 2;
      }
    }
  }

  // 9. Brim & Multicolor Others
  const needsMaterialBrim =
    filament.materialType === 'ABS' || filament.materialType === 'ASA' || filament.materialType === 'PA-CF';
  const brim_type: BrimType =
    needsMaterialBrim || analysis?.needsBrim ? 'outer_only' : 'auto_brim';
  const brim_width = needsMaterialBrim
    ? 6
    : analysis?.needsBrim
    ? analysis.recommendedBrimWidthMm
    : 5;

  const isMulticolor = params.activeColorCount > 1 || params.supportInterfaceSlot > 0;
  const enable_prime_tower = isMulticolor;
  const prime_tower_width = 35;
  const flush_multiplier = p.speed > 0.55 ? 0.7 : p.quality > 0.55 ? 1.0 : 0.85;
  const flush_into_infill = p.quality < 0.6;
  const fuzzy_skin: FuzzySkinType = 'none';

  const autoSettings: BambuProcessSettings = {
    layer_height,
    initial_layer_print_height,
    line_width,
    outer_wall_line_width,
    wall_generator,
    seam_position,
    ironing_type,
    elefant_foot_compensation,
    precise_outer_wall,
    wall_sequence,
    wall_loops,
    top_shell_layers,
    bottom_shell_layers,
    sparse_infill_density,
    sparse_infill_pattern,
    outer_wall_speed,
    inner_wall_speed,
    sparse_infill_speed,
    top_surface_speed,
    initial_layer_speed,
    slow_down_for_overhangs,
    enable_support,
    support_type,
    support_style,
    support_threshold_angle,
    support_on_build_plate_only,
    support_top_z_distance,
    support_interface_top_layers,
    support_interface_filament: params.supportInterfaceSlot,
    brim_type,
    brim_width,
    enable_prime_tower,
    prime_tower_width,
    flush_multiplier,
    flush_into_infill,
    fuzzy_skin,
  };

  // Merge manual user overrides cleanly
  const effectiveSettings: BambuProcessSettings = {
    ...autoSettings,
    ...params.overrides,
  };

  // Compute 5-axis radar scores from effectiveSettings
  const radar = computeRadarMetrics(effectiveSettings, nozzle, filament.ratings.strength, analysis);

  // Compute real-time print estimate
  const estimate = computePrintEstimate(
    effectiveSettings,
    filament.densityGCm3,
    filament.costPerKgEur,
    analysis,
    params.activeColorCount,
    params.heightBandCount
  );

  // Build concise Italian reasoning bullets
  const reasoning: string[] = [];
  reasoning.push(
    `Altezza layer ${effectiveSettings.layer_height} mm con ugello ${nozzle} mm (${effectiveSettings.wall_generator === 'arachne' ? 'Arachne attivo per dettagli fini' : 'generatore Classic'}).`
  );
  reasoning.push(
    `${effectiveSettings.wall_loops} pareti + riempimento ${effectiveSettings.sparse_infill_density}% ${effectiveSettings.sparse_infill_pattern.toUpperCase()} (${
      effectiveSettings.wall_loops >= 4
        ? 'le pareti extra offrono più resistenza a flessione dell’infill puro'
        : effectiveSettings.sparse_infill_density <= 15
        ? 'leggero e rapido per prototipazione'
        : 'ottimo compromesso rigidità/peso'
    }).`
  );
  reasoning.push(
    `Velocità parete esterna ${effectiveSettings.outer_wall_speed} mm/s (limitata dal flusso max ${filament.maxVolumetricSpeed} mm³/s di ${filament.name}).`
  );
  if (effectiveSettings.enable_support) {
    reasoning.push(
      `Supporti ${effectiveSettings.support_type === 'tree(auto)' ? 'ad Albero' : 'Normali'} attivi (soglia ${effectiveSettings.support_threshold_angle}°)${
        effectiveSettings.support_interface_filament > 0
          ? ` con interfaccia dedicata su Slot ${effectiveSettings.support_interface_filament} (Z-gap ${effectiveSettings.support_top_z_distance} mm).`
          : '.'
      }`
    );
  }
  if (effectiveSettings.brim_type === 'outer_only') {
    reasoning.push(
      `Brim esterno da ${effectiveSettings.brim_width} mm consigliato per stabilità/adesione sul piatto.`
    );
  }

  return {
    autoSettings,
    effectiveSettings,
    radar,
    estimate,
    reasoning,
  };
}

function computeRadarMetrics(
  s: BambuProcessSettings,
  nozzle: NozzleDiameterMm,
  materialStrengthRating: number,
  analysis: GeometryPrintAnalysis | null
): RadarMetrics {
  // Strength 0..100
  const wallScore = Math.min(1, (s.wall_loops - 1) / 5) * 52;
  const infillScore = Math.min(1, s.sparse_infill_density / 50) * 28;
  const patternBonus = s.sparse_infill_pattern === 'gyroid' || s.sparse_infill_pattern === 'cubic' ? 10 : 4;
  const matBonus = (materialStrengthRating / 5) * 10;
  const strength = Math.round(Math.max(12, Math.min(100, wallScore + infillScore + patternBonus + matBonus)));

  // Quality 0..100
  const lhRatio = 1 - Math.max(0, Math.min(1, (s.layer_height - nozzle * 0.2) / (nozzle * 0.55)));
  const speedQuality = 1 - Math.max(0, Math.min(1, (s.outer_wall_speed - 40) / 180));
  const arachneBonus = s.wall_generator === 'arachne' ? 8 : 0;
  const ironBonus = s.ironing_type === 'top' ? 6 : 0;
  const quality = Math.round(Math.max(15, Math.min(100, lhRatio * 55 + speedQuality * 31 + arachneBonus + ironBonus)));

  // Speed 0..100
  const lhSpeed = Math.max(0, Math.min(1, (s.layer_height - nozzle * 0.2) / (nozzle * 0.55)));
  const moveSpeed = Math.max(0, Math.min(1, (s.outer_wall_speed + s.sparse_infill_speed - 110) / 360));
  const wallPenalty = Math.max(0, (s.wall_loops - 2) * 5);
  const speed = Math.round(Math.max(12, Math.min(100, lhSpeed * 52 + moveSpeed * 48 - wallPenalty)));

  // Material Efficiency (Risparmio) 0..100
  const effRaw = 100 - (s.wall_loops - 2) * 11 - s.sparse_infill_density * 0.75 - (s.enable_support ? 10 : 0);
  const efficiency = Math.round(Math.max(18, Math.min(98, effRaw)));

  // Print Reliability 0..100
  let reliability = 82;
  if (analysis?.needsSupport && !s.enable_support) reliability -= 38;
  if (analysis?.needsBrim && s.brim_type === 'no_brim') reliability -= 22;
  if (s.slow_down_for_overhangs) reliability += 6;
  if (s.outer_wall_speed <= 120) reliability += 6;
  if (s.brim_type === 'outer_only' || s.brim_type === 'outer_and_inner') reliability += 5;
  reliability = Math.round(Math.max(20, Math.min(98, reliability)));

  return { strength, quality, speed, efficiency, reliability };
}

function computePrintEstimate(
  s: BambuProcessSettings,
  densityGCm3: number,
  costPerKgEur: number,
  analysis: GeometryPrintAnalysis | null,
  activeColorCount: number,
  heightBandCount: number
): PrintEstimate {
  const heightMm = analysis?.heightMm ?? 40;
  const volumeCm3 = Math.max(0.5, analysis?.volumeCm3 ?? 18);
  const areaCm2 = Math.max(2, (analysis?.totalAreaMm2 ?? 4500) / 100);

  const layerCount = Math.max(1, Math.ceil(heightMm / Math.max(0.05, s.layer_height)));

  // Shell volume (cm^3) bounded by total model volume
  const shellThicknessCm = (s.wall_loops * s.line_width) / 10;
  const shellVolumeCm3 = Math.min(volumeCm3, areaCm2 * shellThicknessCm * 0.82);
  const interiorVolumeCm3 = Math.max(0, volumeCm3 - shellVolumeCm3);
  const infillVolumeCm3 = interiorVolumeCm3 * (s.sparse_infill_density / 100);
  const printedModelVolumeCm3 = shellVolumeCm3 + infillVolumeCm3;

  const modelGrams = printedModelVolumeCm3 * densityGCm3;
  const supportGrams = s.enable_support
    ? Math.max(1.5, ((analysis?.overhangArea60Mm2 ?? 200) / 100) * 0.45 * densityGCm3)
    : 0;

  // Estimate color changes & flush waste
  let colorChanges = 0;
  if (heightBandCount > 1) {
    colorChanges = heightBandCount - 1;
  } else if (activeColorCount > 1) {
    // Multiple separate objects on plate sharing layers
    colorChanges = Math.round(layerCount * 0.35 * (activeColorCount - 1));
  }
  if (s.enable_support && s.support_interface_filament > 0) {
    colorChanges += Math.max(4, Math.round(layerCount * 0.12));
  }

  const gramsPerSwap = 0.55 * s.flush_multiplier + (s.enable_prime_tower ? 0.15 : 0);
  const flushGrams = colorChanges * gramsPerSwap;

  const totalGrams = modelGrams + supportGrams + flushGrams;
  const estimatedCostEur = (totalGrams / 1000) * costPerKgEur;

  // Extrusion time estimate (mm^3 / effective flow mm^3/s) + travel + swaps
  const effectiveSpeedMmS =
    s.outer_wall_speed * 0.3 + s.inner_wall_speed * 0.35 + s.sparse_infill_speed * 0.35;
  const avgVolumetricFlow = Math.max(1.5, effectiveSpeedMmS * s.layer_height * s.line_width * 0.62);
  const extrudedMm3 = (printedModelVolumeCm3 + supportGrams / densityGCm3) * 1000;
  const printSeconds = extrudedMm3 / avgVolumetricFlow + layerCount * 1.4 + colorChanges * 68 + 360; // +6 min calibration/heatup

  return {
    estimatedMinutes: Math.max(5, Math.round(printSeconds / 60)),
    modelGrams: Number(modelGrams.toFixed(1)),
    supportGrams: Number(supportGrams.toFixed(1)),
    flushGrams: Number(flushGrams.toFixed(1)),
    totalGrams: Number(totalGrams.toFixed(1)),
    estimatedCostEur: Number(estimatedCostEur.toFixed(2)),
    layerCount,
    colorChanges,
  };
}

/**
 * Computes an N x N Bambu Studio flush_volumes_matrix (in mm^3) based on perceptual color luminance:
 * Dark -> Light transitions flush more (~500-650 mm^3), Light -> Dark flush less (~180-280 mm^3).
 */
export function computeFlushVolumesMatrix(
  slots: AmsSlotConfig[],
  multiplier = 0.85
): string[] {
  const lum = (hex: string): number => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2) || '80', 16) / 255;
    const g = parseInt(clean.slice(2, 4) || '80', 16) / 255;
    const b = parseInt(clean.slice(4, 6) || '80', 16) / 255;
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };

  const n = Math.max(1, slots.length);
  const matrix: string[] = [];

  for (let from = 0; from < n; from++) {
    const lFrom = lum(slots[from].colorHex);
    for (let to = 0; to < n; to++) {
      if (from === to) {
        matrix.push('0');
        continue;
      }
      const lTo = lum(slots[to].colorHex);
      // Transitioning from dark to bright requires higher purge
      const darkToLight = Math.max(0, lTo - lFrom);
      const baseVolume = 240 + darkToLight * 420 + Math.abs(lTo - lFrom) * 90;
      const scaled = Math.round(Math.max(120, Math.min(800, baseVolume * multiplier)));
      matrix.push(String(scaled));
    }
  }
  return matrix;
}
