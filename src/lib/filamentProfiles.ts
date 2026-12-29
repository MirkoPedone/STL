import type {
  FilamentChoice,
  FilamentMaterial,
  InspectionPartReport,
  PrintProfileRecommendation,
} from '../types';

export interface FilamentSpec {
  id: FilamentMaterial;
  label: string;
  shortLabel: string;
  densityGCm3: number;
  defaultLayerMm: number;
  defaultWalls: number;
  defaultInfillPct: number;
  defaultInfillPattern: 'gyroid' | 'cubic' | 'grid' | 'triangles';
  needsEnclosure: boolean;
  needsHardenedNozzle: boolean;
  warpingRisk: 'low' | 'medium' | 'high';
  summary: string;
}

export const FILAMENT_SPECS: Record<FilamentMaterial, FilamentSpec> = {
  PLA: {
    id: 'PLA',
    label: 'PLA / PLA+',
    shortLabel: 'PLA',
    densityGCm3: 1.24,
    defaultLayerMm: 0.2,
    defaultWalls: 3,
    defaultInfillPct: 20,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: false,
    needsHardenedNozzle: false,
    warpingRisk: 'low',
    summary: 'Rigido, precisissimo e facilissimo da stampare; ideale per interni <55 °C.',
  },
  PETG: {
    id: 'PETG',
    label: 'PETG',
    shortLabel: 'PETG',
    densityGCm3: 1.27,
    defaultLayerMm: 0.2,
    defaultWalls: 3,
    defaultInfillPct: 25,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: false,
    needsHardenedNozzle: false,
    warpingRisk: 'low',
    summary: 'Tenace, resistente a urti/umidità/calore ~75 °C; ottimo per parti meccaniche e uso cucina.',
  },
  ABS: {
    id: 'ABS',
    label: 'ABS',
    shortLabel: 'ABS',
    densityGCm3: 1.04,
    defaultLayerMm: 0.2,
    defaultWalls: 4,
    defaultInfillPct: 25,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: true,
    needsHardenedNozzle: false,
    warpingRisk: 'high',
    summary: 'Resistente al calore (~95 °C) e leggero; richiede camera chiusa e brim su pezzi larghi.',
  },
  ASA: {
    id: 'ASA',
    label: 'ASA (Esterno / UV)',
    shortLabel: 'ASA',
    densityGCm3: 1.07,
    defaultLayerMm: 0.2,
    defaultWalls: 4,
    defaultInfillPct: 25,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: true,
    needsHardenedNozzle: false,
    warpingRisk: 'high',
    summary: 'Come ABS ma resistente ai raggi UV e intemperie; ideale per esterni e auto.',
  },
  TPU: {
    id: 'TPU',
    label: 'TPU 95A (Flessibile)',
    shortLabel: 'TPU',
    densityGCm3: 1.21,
    defaultLayerMm: 0.2,
    defaultWalls: 3,
    defaultInfillPct: 15,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: false,
    needsHardenedNozzle: false,
    warpingRisk: 'low',
    summary: 'Elastico e antiurto per guarnizioni, piedini o protezioni; evitare supporti complessi.',
  },
  'PETG-CF': {
    id: 'PETG-CF',
    label: 'PETG-CF / PA-CF',
    shortLabel: 'PETG-CF',
    densityGCm3: 1.3,
    defaultLayerMm: 0.2,
    defaultWalls: 4,
    defaultInfillPct: 30,
    defaultInfillPattern: 'gyroid',
    needsEnclosure: false,
    needsHardenedNozzle: true,
    warpingRisk: 'low',
    summary: 'Altissima rigidità strutturale e finitura opaca; richiede ugello in acciaio temprato.',
  },
};

export const FILAMENT_OPTIONS: Array<{ id: FilamentChoice; label: string }> = [
  { id: 'auto', label: 'Auto (consiglia AI)' },
  { id: 'PLA', label: 'PLA / PLA+' },
  { id: 'PETG', label: 'PETG (Meccanico / Umidità)' },
  { id: 'ABS', label: 'ABS (Calore · Camera chiusa)' },
  { id: 'ASA', label: 'ASA (Esterno / UV · Camera chiusa)' },
  { id: 'TPU', label: 'TPU 95A (Flessibile)' },
  { id: 'PETG-CF', label: 'PETG-CF (Strutturale · Ugello temprato)' },
];

export interface ResolvedPrintSettings {
  material: FilamentMaterial;
  spec: FilamentSpec;
  isAiRecommended: boolean;
  reason?: string;
  layerHeightMm: number;
  wallLoops: number;
  infillPercent: number;
  infillPattern: 'gyroid' | 'cubic' | 'grid' | 'triangles';
  enableSupport: boolean;
  supportType: 'tree(auto)' | 'normal(auto)';
  brimType: 'no_brim' | 'outer_only';
  printerWarnings: string[];
}

export function resolveEffectivePrintSettings(params: {
  filamentChoice: FilamentChoice;
  aiProfile?: PrintProfileRecommendation | null;
  bedMm: { x: number; y: number };
  partInspection?: InspectionPartReport | null;
}): ResolvedPrintSettings {
  const { filamentChoice, aiProfile, bedMm, partInspection } = params;

  const aiMat: FilamentMaterial | undefined =
    aiProfile?.recommendedFilament && aiProfile.recommendedFilament in FILAMENT_SPECS
      ? aiProfile.recommendedFilament
      : undefined;

  const material: FilamentMaterial =
    filamentChoice === 'auto' ? aiMat ?? 'PLA' : filamentChoice;
  const spec = FILAMENT_SPECS[material];

  const layerHeightMm =
    aiProfile?.layerHeightMm && aiProfile.layerHeightMm >= 0.08 && aiProfile.layerHeightMm <= 0.32
      ? Number(aiProfile.layerHeightMm.toFixed(2))
      : spec.defaultLayerMm;

  const wallLoops =
    aiProfile?.wallLoops && aiProfile.wallLoops >= 2 && aiProfile.wallLoops <= 8
      ? Math.round(aiProfile.wallLoops)
      : spec.defaultWalls;

  const infillPercent =
    aiProfile?.infillPercent && aiProfile.infillPercent >= 5 && aiProfile.infillPercent <= 100
      ? Math.round(aiProfile.infillPercent)
      : spec.defaultInfillPct;

  const infillPattern = aiProfile?.infillPattern || spec.defaultInfillPattern;

  // Combine AI recommendation with real trimesh overhang metrology
  const severeOverhang = Boolean(partInspection && partInspection.overhangPercent60 > 3.0);
  const enableSupport =
    material === 'TPU'
      ? false
      : Boolean(aiProfile?.enableSupport || severeOverhang);

  const supportType: 'tree(auto)' | 'normal(auto)' = 'tree(auto)';

  // Brim auto-activation for ABS/ASA wide parts or tall slender parts with narrow bed contact
  const widePart = Boolean(
    partInspection && (partInspection.widthMm > 120 || partInspection.depthMm > 120)
  );
  const tallSlender = Boolean(
    partInspection &&
      partInspection.heightMm > 60 &&
      partInspection.bedContactAreaMm2 > 0 &&
      partInspection.bedContactAreaMm2 < 800
  );
  const brimType: 'no_brim' | 'outer_only' =
    aiProfile?.brimType === 'outer_only' ||
    (spec.warpingRisk === 'high' && widePart) ||
    tallSlender
      ? 'outer_only'
      : 'no_brim';

  const printerWarnings: string[] = [];
  if (spec.needsEnclosure) {
    if (bedMm.x === 180 && bedMm.y === 180) {
      printerWarnings.push(
        `${spec.shortLabel} richiede camera chiusa: su Bambu A1 mini (aperta) è fortemente sconsigliato per warping e fumi — valuta PETG.`
      );
    } else if (bedMm.x === 256 && bedMm.y === 256) {
      printerWarnings.push(
        `${spec.shortLabel} richiede camera chiusa (ok su P1S / X1C; evita su A1 aperta).`
      );
    }
  }
  if (spec.needsHardenedNozzle) {
    printerWarnings.push(
      `${spec.shortLabel} è abrasivo: assicurati di montare un ugello in acciaio temprato (0.4 o 0.6 mm) e non usare AMS Lite con bobine molto rigide.`
    );
  }
  if (material === 'TPU') {
    printerWarnings.push(
      'TPU 95A va caricato da bobina esterna (non compatibile con AMS standard).'
    );
  }

  return {
    material,
    spec,
    isAiRecommended: filamentChoice === 'auto' && Boolean(aiMat),
    reason: aiProfile?.filamentReason,
    layerHeightMm,
    wallLoops,
    infillPercent,
    infillPattern,
    enableSupport,
    supportType,
    brimType,
    printerWarnings,
  };
}

export function estimateMaterialWeightGrams(
  volumeCm3: number,
  material: FilamentMaterial,
  infillPercent = 25
): { practicalGrams: number; solidGrams: number } {
  const density = FILAMENT_SPECS[material]?.densityGCm3 ?? 1.24;
  const solid = Math.max(0, volumeCm3 * density);
  // Effective solid fraction scales realistically with infill % (walls + top/bottom shells ~22% + infill)
  const effectiveFraction = Math.min(1, Math.max(0.24, 0.22 + (infillPercent / 100) * 0.78));
  const practical = volumeCm3 > 0 ? Math.max(1, solid * effectiveFraction) : 0;
  return {
    practicalGrams: Math.round(practical),
    solidGrams: Math.round(solid),
  };
}
