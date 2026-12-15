export type BambuPrinterId =
  | 'a1-mini'
  | 'a1'
  | 'p1p'
  | 'p1s'
  | 'x1c'
  | 'x1e'
  | 'h2d';

export type NozzleDiameterMm = 0.2 | 0.4 | 0.6 | 0.8;
export type NozzleMaterial = 'stainless_steel' | 'hardened_steel';

export type BuildPlateType =
  | 'Textured PEI Plate'
  | 'High Temp Plate'
  | 'Cool Plate SuperTack'
  | 'Engineering Plate';

export type AmsSystemType = 'none' | 'ams_lite' | 'ams' | 'ams_2_pro';

export interface BambuPrinterSpec {
  id: BambuPrinterId;
  name: string;
  shortName: string;
  kinematics: 'bedslinger' | 'corexy' | 'corexy_dual';
  enclosed: boolean;
  heatedChamberMaxC: number;
  buildVolume: { x: number; y: number; z: number };
  maxBedTempC: number;
  maxNozzleTempC: number;
  defaultNozzleMaterial: NozzleMaterial;
  supportedNozzles: NozzleDiameterMm[];
  defaultAms: AmsSystemType;
  maxAmsSlots: number;
  /** Bambu Studio official machine model name */
  bambuPrinterModel: string;
  /** Template for printer_settings_id: "{prefix} {nozzle} nozzle" */
  bambuPrinterIdPrefix: string;
  /** Suffix used in Bambu Studio process presets, e.g. "@BBL A1M" */
  bambuProcessTag: string;
  /** Suffix used in Bambu Studio filament presets, e.g. "@BBL A1M" */
  bambuFilamentTag: string;
  /** Minimum Bambu Studio version tag to embed for broadest compatibility */
  minAppVersionTag: string;
  /** Speed factor relative to X1C baseline (bedslingers slightly gentler on tall prints) */
  speedMultiplier: number;
  /** Recommended build plates */
  recommendedPlates: BuildPlateType[];
  notes: string;
}

export interface FilamentColorSwatch {
  name: string;
  hex: string;
}

export interface BambuFilamentSpec {
  id: string;
  name: string;
  vendor: 'Bambu' | 'Generic';
  materialType: 'PLA' | 'PETG' | 'ABS' | 'ASA' | 'TPU' | 'PA-CF' | 'SUPPORT';
  /** Base preset name before " @BBL ..." suffix in Bambu Studio */
  bambuPresetBase: string;
  /** Whether filament preset uses printer tag suffix */
  usesPrinterTag: boolean;
  nozzleTempC: number;
  nozzleTempInitialC: number;
  bedTemps: Record<BuildPlateType, number>;
  maxVolumetricSpeed: number; // mm^3/s
  densityGCm3: number;
  costPerKgEur: number;
  hdtC: number; // Heat deflection temp (°C)
  requiresEnclosure: boolean;
  abrasive: boolean;
  amsCompatible: boolean;
  amsLiteCompatible: boolean;
  allow02Nozzle: boolean;
  isSupportInterface?: boolean;
  supportInterfaceCompatibleWith?: Array<'PLA' | 'PETG' | 'ABS' | 'ASA'>;
  drying: {
    required: 'opzionale' | 'consigliata' | 'obbligatoria';
    tempC: number;
    hours: number;
    note: string;
  };
  ratings: {
    strength: number; // 1-5
    heatResistance: number; // 1-5
    uvOutdoor: number; // 1-5
    easeOfPrint: number; // 1-5
    flexibility: number; // 1-5
  };
  /** Recommended max outer wall speed for best finish (e.g. Silk PLA likes slower walls) */
  recommendedOuterWallSpeed?: number;
  /** Default part cooling fan % */
  coolingPercent: number;
  bestFor: string;
  tips: string[];
  swatches: FilamentColorSwatch[];
}

export interface AmsSlotConfig {
  slotIndex: number; // 1-indexed (1..8)
  filamentId: string;
  colorHex: string;
  colorName: string;
}

export interface HeightColorBand {
  id: string;
  fromMm: number;
  toMm: number;
  slotIndex: number; // 1-indexed
}

export interface CompatibilityWarning {
  id: string;
  severity: 'error' | 'warning' | 'tip';
  title: string;
  message: string;
}

export const BAMBU_BUILD_PLATES: Array<{
  id: BuildPlateType;
  label: string;
  bambuBedType: string;
  finishNote: string;
}> = [
  {
    id: 'Textured PEI Plate',
    label: 'Textured PEI (Oro/Nero)',
    bambuBedType: 'Textured PEI Plate',
    finishNote: 'Adesione eccellente per PLA/PETG/TPU senza colla; base ruvida opaca.',
  },
  {
    id: 'High Temp Plate',
    label: 'Smooth PEI / High Temp',
    bambuBedType: 'Hot Plate',
    finishNote: 'Base perfettamente liscia; colla stick consigliata per PETG e TPU.',
  },
  {
    id: 'Cool Plate SuperTack',
    label: 'Cool Plate SuperTack',
    bambuBedType: 'SuperTack Plate',
    finishNote: 'Ottima per PLA e PETG a bassa temperatura con tenuta altissima.',
  },
  {
    id: 'Engineering Plate',
    label: 'Engineering Plate',
    bambuBedType: 'Engineering Plate',
    finishNote: 'Pensata per materiali tecnici (ABS, ASA, PA-CF, PC) con colla.',
  },
];

export const BAMBU_PRINTERS: BambuPrinterSpec[] = [
  {
    id: 'a1-mini',
    name: 'Bambu Lab A1 mini',
    shortName: 'A1 mini',
    kinematics: 'bedslinger',
    enclosed: false,
    heatedChamberMaxC: 0,
    buildVolume: { x: 180, y: 180, z: 180 },
    maxBedTempC: 80,
    maxNozzleTempC: 300,
    defaultNozzleMaterial: 'stainless_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams_lite',
    maxAmsSlots: 4,
    bambuPrinterModel: 'Bambu Lab A1 mini',
    bambuPrinterIdPrefix: 'Bambu Lab A1 mini',
    bambuProcessTag: '@BBL A1M',
    bambuFilamentTag: '@BBL A1M',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 0.9,
    recommendedPlates: ['Textured PEI Plate', 'Cool Plate SuperTack', 'High Temp Plate'],
    notes: 'Compatta (180³ mm), silenziosa, ideale per PLA/PETG/TPU con AMS Lite fino a 4 colori.',
  },
  {
    id: 'a1',
    name: 'Bambu Lab A1',
    shortName: 'A1',
    kinematics: 'bedslinger',
    enclosed: false,
    heatedChamberMaxC: 0,
    buildVolume: { x: 256, y: 256, z: 256 },
    maxBedTempC: 100,
    maxNozzleTempC: 300,
    defaultNozzleMaterial: 'stainless_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams_lite',
    maxAmsSlots: 4,
    bambuPrinterModel: 'Bambu Lab A1',
    bambuPrinterIdPrefix: 'Bambu Lab A1',
    bambuProcessTag: '@BBL A1',
    bambuFilamentTag: '@BBL A1',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 0.92,
    recommendedPlates: ['Textured PEI Plate', 'Cool Plate SuperTack', 'High Temp Plate'],
    notes: 'Piatto 256³ mm, cambio ugello rapido, perfetta per PLA/PETG/TPU con AMS Lite.',
  },
  {
    id: 'p1p',
    name: 'Bambu Lab P1P',
    shortName: 'P1P',
    kinematics: 'corexy',
    enclosed: false,
    heatedChamberMaxC: 0,
    buildVolume: { x: 256, y: 256, z: 256 },
    maxBedTempC: 100,
    maxNozzleTempC: 300,
    defaultNozzleMaterial: 'stainless_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams',
    maxAmsSlots: 8,
    bambuPrinterModel: 'Bambu Lab P1P',
    bambuPrinterIdPrefix: 'Bambu Lab P1P',
    bambuProcessTag: '@BBL X1C',
    bambuFilamentTag: '@BBL X1C',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 1.0,
    recommendedPlates: ['Textured PEI Plate', 'High Temp Plate', 'Cool Plate SuperTack'],
    notes: 'CoreXY veloce a telaio aperto; fino a 16 colori con AMS (4 per unità).',
  },
  {
    id: 'p1s',
    name: 'Bambu Lab P1S',
    shortName: 'P1S',
    kinematics: 'corexy',
    enclosed: true,
    heatedChamberMaxC: 0,
    buildVolume: { x: 256, y: 256, z: 256 },
    maxBedTempC: 100,
    maxNozzleTempC: 300,
    defaultNozzleMaterial: 'stainless_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams',
    maxAmsSlots: 8,
    bambuPrinterModel: 'Bambu Lab P1S',
    bambuPrinterIdPrefix: 'Bambu Lab P1S',
    bambuProcessTag: '@BBL X1C',
    bambuFilamentTag: '@BBL X1C',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 1.0,
    recommendedPlates: ['Textured PEI Plate', 'High Temp Plate', 'Engineering Plate'],
    notes: 'CoreXY chiusa: gestisce anche ABS e ASA. Per materiali CF serve upgrade ugello/ingranaggi temperati.',
  },
  {
    id: 'x1c',
    name: 'Bambu Lab X1-Carbon',
    shortName: 'X1C',
    kinematics: 'corexy',
    enclosed: true,
    heatedChamberMaxC: 0,
    buildVolume: { x: 256, y: 256, z: 256 },
    maxBedTempC: 110,
    maxNozzleTempC: 300,
    defaultNozzleMaterial: 'hardened_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams',
    maxAmsSlots: 8,
    bambuPrinterModel: 'Bambu Lab X1 Carbon',
    bambuPrinterIdPrefix: 'Bambu Lab X1 Carbon',
    bambuProcessTag: '@BBL X1C',
    bambuFilamentTag: '@BBL X1C',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 1.0,
    recommendedPlates: ['Textured PEI Plate', 'High Temp Plate', 'Engineering Plate'],
    notes: 'CoreXY chiusa con ugello in acciaio temperato di serie: pronta per PLA, PETG, ABS, ASA e PA-CF.',
  },
  {
    id: 'x1e',
    name: 'Bambu Lab X1E',
    shortName: 'X1E',
    kinematics: 'corexy',
    enclosed: true,
    heatedChamberMaxC: 60,
    buildVolume: { x: 256, y: 256, z: 256 },
    maxBedTempC: 110,
    maxNozzleTempC: 320,
    defaultNozzleMaterial: 'hardened_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams',
    maxAmsSlots: 8,
    bambuPrinterModel: 'Bambu Lab X1E',
    bambuPrinterIdPrefix: 'Bambu Lab X1E',
    bambuProcessTag: '@BBL X1C',
    bambuFilamentTag: '@BBL X1C',
    minAppVersionTag: 'BambuStudio-01.10.01.50',
    speedMultiplier: 1.0,
    recommendedPlates: ['Textured PEI Plate', 'Engineering Plate', 'High Temp Plate'],
    notes: 'Camera riscaldata attivamente fino a 60 °C e ugello 320 °C per polimeri ingegneristici.',
  },
  {
    id: 'h2d',
    name: 'Bambu Lab H2D (Dual Nozzle)',
    shortName: 'H2D',
    kinematics: 'corexy_dual',
    enclosed: true,
    heatedChamberMaxC: 65,
    buildVolume: { x: 325, y: 320, z: 325 },
    maxBedTempC: 120,
    maxNozzleTempC: 350,
    defaultNozzleMaterial: 'hardened_steel',
    supportedNozzles: [0.2, 0.4, 0.6, 0.8],
    defaultAms: 'ams_2_pro',
    maxAmsSlots: 8,
    bambuPrinterModel: 'Bambu Lab H2D',
    bambuPrinterIdPrefix: 'Bambu Lab H2D',
    bambuProcessTag: '@BBL H2D',
    bambuFilamentTag: '@BBL H2D',
    minAppVersionTag: 'BambuStudio-02.00.01.50',
    speedMultiplier: 1.05,
    recommendedPlates: ['Textured PEI Plate', 'High Temp Plate', 'Engineering Plate'],
    notes: 'Doppio ugello indipendente, volume ampio (325×320×325 mm) e camera riscaldata 65 °C.',
  },
];

const PLA_SWATCHES: FilamentColorSwatch[] = [
  { name: 'Jade White', hex: '#FFFFFF' },
  { name: 'Black', hex: '#1E1E1E' },
  { name: 'Bambu Green', hex: '#00AE42' },
  { name: 'Red', hex: '#C12E1F' },
  { name: 'Orange', hex: '#FF6A13' },
  { name: 'Blue', hex: '#0A2989' },
  { name: 'Cyan', hex: '#0086D6' },
  { name: 'Yellow', hex: '#F4EE2A' },
  { name: 'Gray', hex: '#8E9089' },
  { name: 'Gold', hex: '#E4BD68' },
  { name: 'Magenta', hex: '#EC008C' },
  { name: 'Purple', hex: '#5E43B7' },
];

export const BAMBU_FILAMENTS: BambuFilamentSpec[] = [
  {
    id: 'bambu-pla-basic',
    name: 'Bambu PLA Basic',
    vendor: 'Bambu',
    materialType: 'PLA',
    bambuPresetBase: 'Bambu PLA Basic',
    usesPrinterTag: true,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 21,
    densityGCm3: 1.24,
    costPerKgEur: 22,
    hdtC: 57,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'opzionale',
      tempC: 50,
      hours: 8,
      note: 'Essiccare solo se la bobina è rimasta mesi all’umido o diventa fragile.',
    },
    ratings: { strength: 3, heatResistance: 1, uvOutdoor: 2, easeOfPrint: 5, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Uso quotidiano, prototipi, miniature, oggetti da interno, multicolore AMS.',
    tips: [
      'Non adatto ad ambienti caldi (> 50 °C, es. cruscotto auto al sole).',
      'Sulle stampanti chiuse (P1S/X1C) tieni lo sportello o il top leggermente aperto per evitare heat-creep.',
    ],
    swatches: PLA_SWATCHES,
  },
  {
    id: 'bambu-pla-matte',
    name: 'Bambu PLA Matte',
    vendor: 'Bambu',
    materialType: 'PLA',
    bambuPresetBase: 'Bambu PLA Matte',
    usesPrinterTag: true,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 22,
    densityGCm3: 1.31,
    costPerKgEur: 22,
    hdtC: 55,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'opzionale',
      tempC: 50,
      hours: 8,
      note: 'Stabile; essiccare a 50 °C solo se compaiono fili (stringing).',
    },
    ratings: { strength: 2, heatResistance: 1, uvOutdoor: 2, easeOfPrint: 5, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Oggetti estetici, design, statue, modellismo dove vuoi nascondere le linee di layer.',
    tips: [
      'Maschera visivamente i layer molto meglio del PLA lucido.',
      'Adesione tra layer leggermente inferiore al PLA Basic: usa 3+ pareti se serve robustezza.',
    ],
    swatches: [
      { name: 'Ivory White', hex: '#EFECE6' },
      { name: 'Charcoal', hex: '#2B2B2B' },
      { name: 'Ash Gray', hex: '#9B9EA0' },
      { name: 'Terracotta', hex: '#B15533' },
      { name: 'Dark Green', hex: '#3D5A45' },
      { name: 'Marine Blue', hex: '#0078BF' },
      { name: 'Scarlet Red', hex: '#DE4343' },
      { name: 'Mandarin Orange', hex: '#F99963' },
      { name: 'Latte Brown', hex: '#C69F77' },
      { name: 'Lilac Purple', hex: '#AE96D4' },
    ],
  },
  {
    id: 'bambu-pla-silk',
    name: 'Bambu PLA Silk+',
    vendor: 'Bambu',
    materialType: 'PLA',
    bambuPresetBase: 'Bambu PLA Silk',
    usesPrinterTag: true,
    nozzleTempC: 230,
    nozzleTempInitialC: 230,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 12,
    densityGCm3: 1.25,
    costPerKgEur: 26,
    hdtC: 56,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    recommendedOuterWallSpeed: 50,
    drying: {
      required: 'consigliata',
      tempC: 50,
      hours: 6,
      note: 'L’umidità opacizza la finitura seta: essicca se appare opaco.',
    },
    ratings: { strength: 2, heatResistance: 1, uvOutdoor: 2, easeOfPrint: 4, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Trofei, decorazioni metallizzate, vasi e dettagli lucidi.',
    tips: [
      'Riduci sempre la velocità della parete esterna (40–60 mm/s) per ottenere lucentezza uniforme.',
      'Meno adatto a ganci/staffe sotto carico per via della minore coesione Z.',
    ],
    swatches: [
      { name: 'Silk Gold', hex: '#D4AF37' },
      { name: 'Silk Silver', hex: '#C0C5CE' },
      { name: 'Silk Copper', hex: '#B87333' },
      { name: 'Silk Blue', hex: '#1B5E9E' },
      { name: 'Silk Red', hex: '#B92025' },
      { name: 'Silk Purple', hex: '#7C4DFF' },
    ],
  },
  {
    id: 'bambu-pla-tough',
    name: 'Bambu PLA Tough+',
    vendor: 'Bambu',
    materialType: 'PLA',
    bambuPresetBase: 'Bambu PLA Tough',
    usesPrinterTag: true,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 21,
    densityGCm3: 1.24,
    costPerKgEur: 28,
    hdtC: 58,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'opzionale',
      tempC: 50,
      hours: 8,
      note: 'Conservare in sacchetto con silica gel.',
    },
    ratings: { strength: 4, heatResistance: 2, uvOutdoor: 2, easeOfPrint: 5, flexibility: 2 },
    coolingPercent: 100,
    bestFor: 'Staffe, clip, ricambi funzionali da interno su A1/A1 mini con resistenza agli urti superiore al PLA standard.',
    tips: [
      'Ottima alternativa robusta su stampanti aperte (come A1 mini) dove ABS/ASA non sono ideali.',
    ],
    swatches: [
      { name: 'Black', hex: '#202020' },
      { name: 'White', hex: '#F5F5F5' },
      { name: 'Gray', hex: '#7D8082' },
      { name: 'Orange', hex: '#F26B21' },
      { name: 'Cyan', hex: '#0095D9' },
    ],
  },
  {
    id: 'bambu-pla-cf',
    name: 'Bambu PLA-CF (Fibra Carbonio)',
    vendor: 'Bambu',
    materialType: 'PLA',
    bambuPresetBase: 'Bambu PLA-CF',
    usesPrinterTag: true,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 12,
    densityGCm3: 1.22,
    costPerKgEur: 33,
    hdtC: 55,
    requiresEnclosure: false,
    abrasive: true,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: false,
    drying: {
      required: 'consigliata',
      tempC: 55,
      hours: 8,
      note: 'Essiccare prima dell’uso per evitare superficie granulosa.',
    },
    ratings: { strength: 4, heatResistance: 2, uvOutdoor: 2, easeOfPrint: 4, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Parti rigide con finitura carbonio opaca ultra-pulita, supporti tecnici, cover.',
    tips: [
      'Richiede ugello in acciaio temperato ≥ 0.4 mm (ideale 0.6 mm); mai usare con ugello 0.2 mm.',
      'Sulla A1 mini verifica di aver montato un hotend Hardened Steel.',
    ],
    swatches: [
      { name: 'Black CF', hex: '#1A1A1A' },
      { name: 'Lava Gray CF', hex: '#4B4E53' },
      { name: 'Royal Blue CF', hex: '#264478' },
      { name: 'Burgundy Red CF', hex: '#6E222A' },
      { name: 'Matcha Green CF', hex: '#506B4F' },
    ],
  },
  {
    id: 'bambu-petg-hf',
    name: 'Bambu PETG HF',
    vendor: 'Bambu',
    materialType: 'PETG',
    bambuPresetBase: 'Bambu PETG HF',
    usesPrinterTag: true,
    nozzleTempC: 240,
    nozzleTempInitialC: 235,
    bedTemps: {
      'Textured PEI Plate': 70,
      'High Temp Plate': 70,
      'Cool Plate SuperTack': 65,
      'Engineering Plate': 70,
    },
    maxVolumetricSpeed: 21,
    densityGCm3: 1.28,
    costPerKgEur: 22,
    hdtC: 69,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'obbligatoria',
      tempC: 65,
      hours: 8,
      note: 'Bambu raccomanda essiccazione a 65 °C per 8 h PRIMA della stampa (anche da bobina nuova!).',
    },
    ratings: { strength: 4, heatResistance: 3, uvOutdoor: 4, easeOfPrint: 4, flexibility: 2 },
    coolingPercent: 40,
    bestFor: 'Pezzi funzionali, esterni, acqua/umidità, ganci elastici, il miglior materiale tecnico per A1 / A1 mini.',
    tips: [
      'Perfetto su A1 mini (non richiede camera chiusa) ed è molto più resistente a calore e urti del PLA.',
      'Su Smooth PEI usa sempre colla stick per evitare che aderisca troppo rovinando il piatto.',
      'Può essere usato anche come interfaccia supporti staccabile per stampe in PLA (e viceversa)!',
    ],
    swatches: [
      { name: 'Black', hex: '#1E1E1E' },
      { name: 'White', hex: '#F4F4F2' },
      { name: 'Gray', hex: '#8A8D8F' },
      { name: 'Red', hex: '#BC2026' },
      { name: 'Orange', hex: '#F36F21' },
      { name: 'Blue', hex: '#0055A4' },
      { name: 'Green', hex: '#008C45' },
      { name: 'Yellow', hex: '#F4D03F' },
    ],
  },
  {
    id: 'bambu-petg-translucent',
    name: 'Bambu PETG Translucent',
    vendor: 'Bambu',
    materialType: 'PETG',
    bambuPresetBase: 'Bambu PETG Translucent',
    usesPrinterTag: true,
    nozzleTempC: 255,
    nozzleTempInitialC: 250,
    bedTemps: {
      'Textured PEI Plate': 70,
      'High Temp Plate': 70,
      'Cool Plate SuperTack': 65,
      'Engineering Plate': 70,
    },
    maxVolumetricSpeed: 13,
    densityGCm3: 1.27,
    costPerKgEur: 24,
    hdtC: 70,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    recommendedOuterWallSpeed: 60,
    drying: {
      required: 'obbligatoria',
      tempC: 65,
      hours: 8,
      note: 'Essiccare bene a 65 °C per massima trasparenza e zero bollicine.',
    },
    ratings: { strength: 4, heatResistance: 3, uvOutdoor: 4, easeOfPrint: 3, flexibility: 2 },
    coolingPercent: 30,
    bestFor: 'Diffusori LED, lampade, contenitori traslucidi resistenti.',
    tips: [
      'Per maggiore trasparenza riduci la velocità, usa infill Aligned Rectilinear 100% o poche pareti.',
    ],
    swatches: [
      { name: 'Clear', hex: '#DCE7EE' },
      { name: 'Light Blue', hex: '#7DC4E4' },
      { name: 'Teal', hex: '#3AAFA9' },
      { name: 'Orange', hex: '#F28C38' },
      { name: 'Gray Smoke', hex: '#636B73' },
    ],
  },
  {
    id: 'bambu-tpu-ams',
    name: 'Bambu TPU for AMS (68D)',
    vendor: 'Bambu',
    materialType: 'TPU',
    bambuPresetBase: 'Bambu TPU for AMS',
    usesPrinterTag: true,
    nozzleTempC: 230,
    nozzleTempInitialC: 230,
    bedTemps: {
      'Textured PEI Plate': 45,
      'High Temp Plate': 45,
      'Cool Plate SuperTack': 40,
      'Engineering Plate': 45,
    },
    maxVolumetricSpeed: 10,
    densityGCm3: 1.21,
    costPerKgEur: 38,
    hdtC: 62,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: false,
    drying: {
      required: 'obbligatoria',
      tempC: 70,
      hours: 8,
      note: 'TPU molto igroscopico: essiccare a 70 °C per 8 h prima della stampa.',
    },
    ratings: { strength: 4, heatResistance: 3, uvOutdoor: 4, easeOfPrint: 4, flexibility: 4 },
    coolingPercent: 80,
    bestFor: 'Cover antiurto, piedini smorzanti, cerniere vive, parti multicolore flessibili con AMS/AMS Lite.',
    tips: [
      'È l’unico TPU progettato ufficialmente per passare dentro AMS e AMS Lite senza incepparsi.',
    ],
    swatches: [
      { name: 'Black', hex: '#1F1F1F' },
      { name: 'White', hex: '#F2F2F2' },
      { name: 'Red', hex: '#C62828' },
      { name: 'Blue', hex: '#1565C0' },
      { name: 'Yellow', hex: '#FBC02D' },
    ],
  },
  {
    id: 'bambu-tpu-95a-hf',
    name: 'Bambu TPU 95A HF (Bobina esterna)',
    vendor: 'Bambu',
    materialType: 'TPU',
    bambuPresetBase: 'Bambu TPU 95A HF',
    usesPrinterTag: true,
    nozzleTempC: 230,
    nozzleTempInitialC: 230,
    bedTemps: {
      'Textured PEI Plate': 35,
      'High Temp Plate': 35,
      'Cool Plate SuperTack': 35,
      'Engineering Plate': 35,
    },
    maxVolumetricSpeed: 12,
    densityGCm3: 1.22,
    costPerKgEur: 35,
    hdtC: 60,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: false,
    amsLiteCompatible: false,
    allow02Nozzle: false,
    drying: {
      required: 'obbligatoria',
      tempC: 70,
      hours: 8,
      note: 'Essiccare 8 h a 70 °C per evitare bolle e stringing estremo.',
    },
    ratings: { strength: 4, heatResistance: 2, uvOutdoor: 4, easeOfPrint: 3, flexibility: 5 },
    coolingPercent: 80,
    bestFor: 'Guarnizioni morbide, paracolpi, ruote, impugnature flessibili.',
    tips: [
      'MAI caricare in AMS o AMS Lite: usa il portabobina esterno.',
      'Usa sempre colla stick su Smooth PEI come agente distaccante.',
    ],
    swatches: [
      { name: 'Black', hex: '#1E1E1E' },
      { name: 'White', hex: '#F4F4F4' },
      { name: 'Gray', hex: '#808488' },
      { name: 'Red', hex: '#C12E1F' },
      { name: 'Blue', hex: '#1976D2' },
    ],
  },
  {
    id: 'bambu-abs',
    name: 'Bambu ABS',
    vendor: 'Bambu',
    materialType: 'ABS',
    bambuPresetBase: 'Bambu ABS',
    usesPrinterTag: true,
    nozzleTempC: 270,
    nozzleTempInitialC: 270,
    bedTemps: {
      'Textured PEI Plate': 90,
      'High Temp Plate': 90,
      'Cool Plate SuperTack': 90,
      'Engineering Plate': 90,
    },
    maxVolumetricSpeed: 21,
    densityGCm3: 1.05,
    costPerKgEur: 23,
    hdtC: 87,
    requiresEnclosure: true,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: false,
    allow02Nozzle: true,
    drying: {
      required: 'consigliata',
      tempC: 80,
      hours: 8,
      note: 'Essiccare se stoccato all’aria.',
    },
    ratings: { strength: 4, heatResistance: 4, uvOutdoor: 2, easeOfPrint: 2, flexibility: 2 },
    coolingPercent: 20,
    bestFor: 'Parti meccaniche resistenti al calore, involucri elettronici, componenti interni auto (solo stampanti chiuse).',
    tips: [
      'Richiede stampante chiusa (P1S / X1C / X1E / H2D) e ventilazione locale.',
      'Aggiungi Brim esterno su pezzi con spigoli vivi per prevenire warping.',
    ],
    swatches: [
      { name: 'Black', hex: '#1E1E1E' },
      { name: 'White', hex: '#F5F5F5' },
      { name: 'Silver', hex: '#9E9E9E' },
      { name: 'Red', hex: '#C62828' },
      { name: 'Blue', hex: '#1565C0' },
      { name: 'Orange', hex: '#EF6C00' },
    ],
  },
  {
    id: 'bambu-asa',
    name: 'Bambu ASA',
    vendor: 'Bambu',
    materialType: 'ASA',
    bambuPresetBase: 'Bambu ASA',
    usesPrinterTag: true,
    nozzleTempC: 260,
    nozzleTempInitialC: 260,
    bedTemps: {
      'Textured PEI Plate': 100,
      'High Temp Plate': 100,
      'Cool Plate SuperTack': 100,
      'Engineering Plate': 100,
    },
    maxVolumetricSpeed: 18,
    densityGCm3: 1.07,
    costPerKgEur: 30,
    hdtC: 100,
    requiresEnclosure: true,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: false,
    allow02Nozzle: true,
    drying: {
      required: 'consigliata',
      tempC: 80,
      hours: 8,
      note: 'Essiccare 8 h a 80 °C se esposto a umidità.',
    },
    ratings: { strength: 4, heatResistance: 5, uvOutdoor: 5, easeOfPrint: 2, flexibility: 2 },
    coolingPercent: 20,
    bestFor: 'Esterno, sole diretto, auto, giardino, parti esposte a raggi UV e intemperie.',
    tips: [
      'Richiede stampante chiusa e piatto a 100 °C.',
      'Brim consigliato per pezzi lunghi o con base ampia.',
    ],
    swatches: [
      { name: 'Black', hex: '#1B1B1B' },
      { name: 'White', hex: '#F4F4F4' },
      { name: 'Gray', hex: '#7A7E82' },
      { name: 'Red', hex: '#B71C1C' },
      { name: 'Blue', hex: '#1E4E8C' },
      { name: 'Green', hex: '#2E7D32' },
    ],
  },
  {
    id: 'bambu-paht-cf',
    name: 'Bambu PAHT-CF (Nylon CF)',
    vendor: 'Bambu',
    materialType: 'PA-CF',
    bambuPresetBase: 'Bambu PAHT-CF',
    usesPrinterTag: true,
    nozzleTempC: 290,
    nozzleTempInitialC: 290,
    bedTemps: {
      'Textured PEI Plate': 100,
      'High Temp Plate': 100,
      'Cool Plate SuperTack': 100,
      'Engineering Plate': 100,
    },
    maxVolumetricSpeed: 8,
    densityGCm3: 1.15,
    costPerKgEur: 95,
    hdtC: 194,
    requiresEnclosure: true,
    abrasive: true,
    amsCompatible: true,
    amsLiteCompatible: false,
    allow02Nozzle: false,
    drying: {
      required: 'obbligatoria',
      tempC: 80,
      hours: 12,
      note: 'Nylon estremamente igroscopico: essiccare 80 °C per 8–12 h e stampare da box asciutto.',
    },
    ratings: { strength: 5, heatResistance: 5, uvOutdoor: 4, easeOfPrint: 2, flexibility: 2 },
    coolingPercent: 15,
    bestFor: 'Ingranaggi, staffe industriali, ricambi ad altissimo carico meccanico e termico.',
    tips: [
      'Richiede camera chiusa (X1C/X1E/H2D/P1S upgrade) e ugello in acciaio temperato ≥ 0.4 mm (meglio 0.6 mm).',
    ],
    swatches: [{ name: 'Black PAHT-CF', hex: '#161616' }],
  },
  {
    id: 'bambu-support-pla',
    name: 'Bambu Support for PLA/PETG',
    vendor: 'Bambu',
    materialType: 'SUPPORT',
    bambuPresetBase: 'Bambu Support For PLA/PETG',
    usesPrinterTag: true,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 12,
    densityGCm3: 1.24,
    costPerKgEur: 36,
    hdtC: 55,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    isSupportInterface: true,
    supportInterfaceCompatibleWith: ['PLA', 'PETG'],
    drying: {
      required: 'obbligatoria',
      tempC: 55,
      hours: 8,
      note: 'Essiccare a 55 °C per 8 h: se umido si sbriciola nell’AMS.',
    },
    ratings: { strength: 1, heatResistance: 1, uvOutdoor: 1, easeOfPrint: 4, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Usato SOLO come interfaccia supporti (Z-gap = 0 mm): stacco pulitissimo sotto gli sbalzi!',
    tips: [
      'Assegnalo come "Interfaccia Supporti" (non come materiale del corpo) per sprecare pochissimo filamento e avere sotto-superfici perfette.',
    ],
    swatches: [{ name: 'Nature White', hex: '#E8E4D9' }],
  },
  {
    id: 'generic-pla',
    name: 'Generic PLA (Altre marche)',
    vendor: 'Generic',
    materialType: 'PLA',
    bambuPresetBase: 'Generic PLA',
    usesPrinterTag: false,
    nozzleTempC: 220,
    nozzleTempInitialC: 220,
    bedTemps: {
      'Textured PEI Plate': 65,
      'High Temp Plate': 55,
      'Cool Plate SuperTack': 45,
      'Engineering Plate': 55,
    },
    maxVolumetricSpeed: 12,
    densityGCm3: 1.24,
    costPerKgEur: 18,
    hdtC: 55,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'opzionale',
      tempC: 50,
      hours: 6,
      note: 'Profilo sicuro con flusso volumetrico prudente (12 mm³/s) adatto a qualsiasi marca.',
    },
    ratings: { strength: 3, heatResistance: 1, uvOutdoor: 2, easeOfPrint: 5, flexibility: 1 },
    coolingPercent: 100,
    bestFor: 'Bobine PLA di terze parti (eSUN, Sunlu, Polymaker, Eryone, ecc.).',
    tips: ['Flusso volumetrico prudente per evitare sotto-estrusione con PLA non-high-speed.'],
    swatches: PLA_SWATCHES,
  },
  {
    id: 'generic-petg',
    name: 'Generic PETG (Altre marche)',
    vendor: 'Generic',
    materialType: 'PETG',
    bambuPresetBase: 'Generic PETG',
    usesPrinterTag: false,
    nozzleTempC: 255,
    nozzleTempInitialC: 250,
    bedTemps: {
      'Textured PEI Plate': 70,
      'High Temp Plate': 70,
      'Cool Plate SuperTack': 65,
      'Engineering Plate': 70,
    },
    maxVolumetricSpeed: 10,
    densityGCm3: 1.27,
    costPerKgEur: 20,
    hdtC: 70,
    requiresEnclosure: false,
    abrasive: false,
    amsCompatible: true,
    amsLiteCompatible: true,
    allow02Nozzle: true,
    drying: {
      required: 'obbligatoria',
      tempC: 65,
      hours: 6,
      note: 'Essiccare prima di stampare per evitare stringing e blob.',
    },
    ratings: { strength: 4, heatResistance: 3, uvOutdoor: 4, easeOfPrint: 3, flexibility: 2 },
    coolingPercent: 35,
    bestFor: 'Bobine PETG di terze parti per pezzi funzionali o da esterno.',
    tips: ['Velocità conservativa per garantire buona adesione tra layer e superfici lucide.'],
    swatches: PLA_SWATCHES,
  },
];

export function getPrinterById(id: BambuPrinterId): BambuPrinterSpec {
  return BAMBU_PRINTERS.find((p) => p.id === id) ?? BAMBU_PRINTERS[0];
}

export function getFilamentById(id: string): BambuFilamentSpec {
  return BAMBU_FILAMENTS.find((f) => f.id === id) ?? BAMBU_FILAMENTS[0];
}

export function getBambuFilamentSettingsId(
  filament: BambuFilamentSpec,
  printer: BambuPrinterSpec
): string {
  if (!filament.usesPrinterTag) {
    return filament.bambuPresetBase;
  }
  return `${filament.bambuPresetBase} ${printer.bambuFilamentTag}`;
}

export function getBambuPrinterSettingsId(
  printer: BambuPrinterSpec,
  nozzleMm: NozzleDiameterMm
): string {
  return `${printer.bambuPrinterIdPrefix} ${nozzleMm} nozzle`;
}

export function getBambuProcessSettingsId(
  printer: BambuPrinterSpec,
  nozzleMm: NozzleDiameterMm,
  layerHeightMm: number
): string {
  // Match closest standard Bambu Studio system preset name for clean inheritance
  const presetsByNozzle: Record<NozzleDiameterMm, Array<{ lh: number; label: string }>> = {
    0.2: [
      { lh: 0.06, label: '0.06mm High Quality' },
      { lh: 0.08, label: '0.08mm High Quality' },
      { lh: 0.1, label: '0.10mm Standard' },
      { lh: 0.12, label: '0.12mm High Quality' },
      { lh: 0.14, label: '0.14mm Optimal' },
    ],
    0.4: [
      { lh: 0.08, label: '0.08mm High Quality' },
      { lh: 0.12, label: '0.12mm Fine' },
      { lh: 0.16, label: '0.16mm Optimal' },
      { lh: 0.2, label: '0.20mm Standard' },
      { lh: 0.24, label: '0.24mm Draft' },
      { lh: 0.28, label: '0.28mm Extra Draft' },
    ],
    0.6: [
      { lh: 0.18, label: '0.18mm Fine' },
      { lh: 0.24, label: '0.24mm Standard' },
      { lh: 0.3, label: '0.30mm Strength' },
      { lh: 0.36, label: '0.36mm Draft' },
      { lh: 0.42, label: '0.42mm Extra Draft' },
    ],
    0.8: [
      { lh: 0.24, label: '0.24mm Fine' },
      { lh: 0.32, label: '0.32mm Standard' },
      { lh: 0.4, label: '0.40mm Standard' },
      { lh: 0.48, label: '0.48mm Draft' },
      { lh: 0.56, label: '0.56mm Extra Draft' },
    ],
  };

  const candidates = presetsByNozzle[nozzleMm] ?? presetsByNozzle[0.4];
  let best = candidates[0];
  let bestDiff = Math.abs(layerHeightMm - best.lh);
  for (const c of candidates) {
    const diff = Math.abs(layerHeightMm - c.lh);
    if (diff < bestDiff) {
      best = c;
      bestDiff = diff;
    }
  }

  const nozzleSuffix = nozzleMm === 0.4 ? '' : ` ${nozzleMm} nozzle`;
  return `${best.label} ${printer.bambuProcessTag}${nozzleSuffix}`;
}

export function evaluateCompatibilityWarnings(params: {
  printer: BambuPrinterSpec;
  nozzleMm: NozzleDiameterMm;
  nozzleMaterial: NozzleMaterial;
  buildPlate: BuildPlateType;
  amsSystem: AmsSystemType;
  activeSlots: AmsSlotConfig[];
  usedSlotIndices: number[];
  supportInterfaceSlot: number; // 0 = auto/none
  plateBoundsMm?: { x: number; y: number; z: number } | null;
}): CompatibilityWarning[] {
  const warnings: CompatibilityWarning[] = [];
  const {
    printer,
    nozzleMm,
    nozzleMaterial,
    buildPlate,
    amsSystem,
    activeSlots,
    usedSlotIndices,
    supportInterfaceSlot,
    plateBoundsMm,
  } = params;

  // Build volume check
  if (plateBoundsMm) {
    if (
      plateBoundsMm.x > printer.buildVolume.x ||
      plateBoundsMm.y > printer.buildVolume.y ||
      plateBoundsMm.z > printer.buildVolume.z
    ) {
      warnings.push({
        id: 'volume-overflow',
        severity: 'error',
        title: `Modello fuori volume ${printer.shortName}`,
        message: `Ingombro ${plateBoundsMm.x.toFixed(1)}×${plateBoundsMm.y.toFixed(1)}×${plateBoundsMm.z.toFixed(1)} mm supera il volume stampabile ${printer.buildVolume.x}×${printer.buildVolume.y}×${printer.buildVolume.z} mm. Riscala o ruota il modello.`,
      });
    }
  }

  const slotsToCheck =
    usedSlotIndices.length > 0
      ? activeSlots.filter(
          (s) => usedSlotIndices.includes(s.slotIndex) || s.slotIndex === supportInterfaceSlot
        )
      : activeSlots.slice(0, 1);

  const uniqueFilaments = new Map<string, BambuFilamentSpec>();
  for (const s of slotsToCheck) {
    uniqueFilaments.set(s.filamentId, getFilamentById(s.filamentId));
  }

  for (const fil of uniqueFilaments.values()) {
    // 1. Open printer vs enclosure-required filament
    if (fil.requiresEnclosure && !printer.enclosed) {
      warnings.push({
        id: `enclosure-${fil.id}`,
        severity: 'error',
        title: `${fil.name} non consigliato su ${printer.shortName}`,
        message: `La ${printer.shortName} è una stampante aperta: ${fil.materialType} soffre di warping severo e fumi senza camera chiusa. Valuta Bambu PETG HF o PLA Tough+.`,
      });
    }

    // 2. Max bed temp check (e.g. A1 mini max 80°C)
    const reqBedTemp = fil.bedTemps[buildPlate] ?? 65;
    if (reqBedTemp > printer.maxBedTempC) {
      warnings.push({
        id: `bedtemp-${fil.id}`,
        severity: 'error',
        title: `Temperatura piatto insufficiente (${printer.maxBedTempC} °C max)`,
        message: `${fil.name} richiede ${reqBedTemp} °C sul piatto, ma ${printer.shortName} arriva a ${printer.maxBedTempC} °C.`,
      });
    }

    // 3. Nozzle 0.2 mm clog risk
    if (!fil.allow02Nozzle && nozzleMm === 0.2) {
      warnings.push({
        id: `nozzle02-${fil.id}`,
        severity: 'error',
        title: `Ugello 0.2 mm incompatibile con ${fil.name}`,
        message: `Alto rischio di intasamento immediato con ${fil.materialType}. Passa a un ugello da 0.4 mm o 0.6 mm.`,
      });
    }

    // 4. Abrasive filament with stainless steel nozzle
    if (fil.abrasive && nozzleMaterial === 'stainless_steel') {
      warnings.push({
        id: `abrasive-${fil.id}`,
        severity: 'warning',
        title: `Filamento abrasivo su ugello inox`,
        message: `${fil.name} consuma rapidamente l’ugello in acciaio inox di serie: monta un ugello in acciaio temperato (Hardened Steel ≥ 0.4 mm, ideale 0.6 mm).`,
      });
    }

    // 5. AMS / AMS Lite incompatibility (e.g. TPU 95A)
    if (amsSystem === 'ams_lite' && !fil.amsLiteCompatible) {
      warnings.push({
        id: `amslite-${fil.id}`,
        severity: 'error',
        title: `${fil.name} incompatibile con AMS Lite`,
        message: `Non caricare ${fil.name} nell’AMS Lite (si piega nei tubi PTFE o richiede box chiuso). Usa il portabobina esterno oppure scegli Bambu TPU for AMS.`,
      });
    } else if ((amsSystem === 'ams' || amsSystem === 'ams_2_pro') && !fil.amsCompatible) {
      warnings.push({
        id: `ams-${fil.id}`,
        severity: 'error',
        title: `${fil.name} incompatibile con AMS`,
        message: `Usa la bobina esterna posteriore per ${fil.name} oppure passa a Bambu TPU for AMS.`,
      });
    }

    // 6. Smooth PEI + PETG / TPU glue stick reminder
    if (buildPlate === 'High Temp Plate' && (fil.materialType === 'PETG' || fil.materialType === 'TPU')) {
      warnings.push({
        id: `glue-${fil.id}`,
        severity: 'tip',
        title: `Distaccante su Smooth PEI per ${fil.materialType}`,
        message: `Applica uno strato leggero di colla stick su Smooth PEI prima di stampare ${fil.materialType}, altrimenti può incollarsi troppo e danneggiare il rivestimento.`,
      });
    }

    // 7. Mandatory drying reminder
    if (fil.drying.required === 'obbligatoria') {
      warnings.push({
        id: `dry-${fil.id}`,
        severity: 'tip',
        title: `Essiccazione consigliata: ${fil.name}`,
        message: `${fil.drying.tempC} °C per ${fil.drying.hours} h — ${fil.drying.note}`,
      });
    }
  }

  // 8. Check mixed body materials compatibility
  const bodySlotIds = usedSlotIndices.filter((idx) => idx !== supportInterfaceSlot);
  const bodyTypes = new Set(
    bodySlotIds.map((idx) => {
      const slot = activeSlots.find((s) => s.slotIndex === idx);
      return slot ? getFilamentById(slot.filamentId).materialType : 'PLA';
    })
  );
  if (bodyTypes.size > 1) {
    const typesArr = Array.from(bodyTypes);
    if (typesArr.includes('PLA') && (typesArr.includes('PETG') || typesArr.includes('ABS') || typesArr.includes('ASA'))) {
      warnings.push({
        id: 'mixed-incompatible',
        severity: 'warning',
        title: `Materiali misti (${typesArr.join(' + ')}) nello stesso corpo`,
        message: `PLA e ${typesArr.filter((t) => t !== 'PLA').join('/')} non si fondono bene tra loro (si staccano facilmente!). Ottimo per l’interfaccia supporti, ma sconsigliato per parti strutturali unite.`,
      });
    }
  }

  // 9. Smart tip when PLA + PETG/Support interface is configured
  if (supportInterfaceSlot > 0) {
    const intSlot = activeSlots.find((s) => s.slotIndex === supportInterfaceSlot);
    const bodyPrimary = activeSlots[0] ? getFilamentById(activeSlots[0].filamentId) : null;
    if (intSlot && bodyPrimary) {
      const intFil = getFilamentById(intSlot.filamentId);
      const isZeroGapCombo =
        intFil.isSupportInterface ||
        (bodyPrimary.materialType === 'PLA' && intFil.materialType === 'PETG') ||
        (bodyPrimary.materialType === 'PETG' && intFil.materialType === 'PLA');
      if (isZeroGapCombo) {
        warnings.push({
          id: 'smart-support-interface',
          severity: 'tip',
          title: `Interfaccia supporti dedicata attiva (Slot ${supportInterfaceSlot})`,
          message: `Ottima scelta! Impostato automaticamente Top Z-Distance = 0 mm e 2 layer di interfaccia con ${intFil.name}: sotto gli sbalzi la finitura sarà quasi liscia come il piatto.`,
        });
      }
    }
  }

  return warnings;
}
