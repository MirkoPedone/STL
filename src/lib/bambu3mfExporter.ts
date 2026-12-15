import * as THREE from 'three';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import {
  BAMBU_BUILD_PLATES,
  getBambuFilamentSettingsId,
  getBambuPrinterSettingsId,
  getBambuProcessSettingsId,
  getFilamentById,
  getPrinterById,
  type AmsSlotConfig,
  type BambuPrinterId,
  type BuildPlateType,
  type HeightColorBand,
  type NozzleDiameterMm,
} from './bambuLibrary';
import { computeFlushVolumesMatrix, type BambuProcessSettings } from './printOptimizer';

export interface ThreeMfExportObject {
  id: string;
  name: string;
  geometry: THREE.BufferGeometry;
  /** 1-indexed AMS extruder slot */
  extruderSlot: number;
}

export interface ThreeMfExportConfig {
  fileName: string;
  printerId: BambuPrinterId;
  nozzleMm: NozzleDiameterMm;
  buildPlate: BuildPlateType;
  slots: AmsSlotConfig[];
  settings: BambuProcessSettings;
  objects: ThreeMfExportObject[];
  heightBands?: HeightColorBand[];
  thumbnailPngBytes?: Uint8Array | null;
}

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeUuid(seed: number): string {
  const hex = (n: number, len: number) => Math.abs(n).toString(16).padStart(len, '0').slice(0, len);
  const t = Date.now() & 0xffffffff;
  return `${hex(t + seed * 7919, 8)}-${hex(seed * 104729, 4)}-4${hex(seed * 3571, 3)}-a${hex(seed * 997, 3)}-${hex(
    t ^ (seed * 65537),
    12
  )}`;
}

/**
 * Encodes a 1-indexed extruder slot into Bambu Studio / PrusaSlicer TriangleSelector
 * leaf paint_color hex string:
 *   1 -> "4"
 *   2 -> "8"
 *   3 -> "0C"
 *   4 -> "1C"
 *   5 -> "2C" ...
 */
export function encodeBambuPaintColor(extruderSlot1Based: number): string {
  const slot = Math.max(1, Math.min(16, Math.floor(extruderSlot1Based)));
  if (slot === 1) return '4';
  if (slot === 2) return '8';
  return `${(slot - 3).toString(16).toUpperCase()}C`;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface TriWithSlot {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  slot: number | null;
}

/**
 * Splits a single triangle across a horizontal plane Z = zPlane so Z-band color seams are razor-sharp.
 */
function splitTriangleAtZ(a: Vec3, b: Vec3, c: Vec3, zPlane: number): Array<[Vec3, Vec3, Vec3]> {
  const eps = 1e-4;
  const da = a.z - zPlane;
  const db = b.z - zPlane;
  const dc = c.z - zPlane;

  const aboveA = da > eps;
  const aboveB = db > eps;
  const aboveC = dc > eps;
  const belowA = da < -eps;
  const belowB = db < -eps;
  const belowC = dc < -eps;

  // Completely on one side or touching plane -> no split
  if ((!aboveA && !aboveB && !aboveC) || (!belowA && !belowB && !belowC)) {
    return [[a, b, c]];
  }

  const lerpZ = (p: Vec3, q: Vec3): Vec3 => {
    const t = (zPlane - p.z) / (q.z - p.z);
    return {
      x: p.x + (q.x - p.x) * t,
      y: p.y + (q.y - p.y) * t,
      z: zPlane,
    };
  };

  // Arrange so v0 is the lone vertex on its side of zPlane
  const pts: Vec3[] = [a, b, c];
  const signs = [da >= 0 ? 1 : -1, db >= 0 ? 1 : -1, dc >= 0 ? 1 : -1];

  let loneIdx = 0;
  if (signs[0] !== signs[1] && signs[0] !== signs[2]) loneIdx = 0;
  else if (signs[1] !== signs[0] && signs[1] !== signs[2]) loneIdx = 1;
  else loneIdx = 2;

  const v0 = pts[loneIdx];
  const v1 = pts[(loneIdx + 1) % 3];
  const v2 = pts[(loneIdx + 2) % 3];

  const i1 = lerpZ(v0, v1);
  const i2 = lerpZ(v0, v2);

  // Preserve original triangle winding order
  return [
    [v0, i1, i2],
    [i1, v1, v2],
    [i1, v2, i2],
  ];
}

function buildObjectModelXml(
  geometry: THREE.BufferGeometry,
  objectId: number,
  objectUuid: string,
  defaultExtruderSlot: number,
  heightBands: HeightColorBand[]
): { xml: string; faceCount: number } {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIndexed.getAttribute('position');
  if (!pos) {
    throw new Error('Geometria priva di vertici.');
  }

  // Extract raw triangles
  let rawTris: Array<[Vec3, Vec3, Vec3]> = [];
  let minZ = Infinity;
  for (let i = 0; i < pos.count; i += 3) {
    const a: Vec3 = { x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) };
    const b: Vec3 = { x: pos.getX(i + 1), y: pos.getY(i + 1), z: pos.getZ(i + 1) };
    const c: Vec3 = { x: pos.getX(i + 2), y: pos.getY(i + 2), z: pos.getZ(i + 2) };
    if (a.z < minZ) minZ = a.z;
    if (b.z < minZ) minZ = b.z;
    if (c.z < minZ) minZ = c.z;
    rawTris.push([a, b, c]);
  }
  if (!Number.isFinite(minZ)) minZ = 0;

  // Clip triangles cleanly along height band boundaries (for crisp multicolor layers!)
  const activeBands = heightBands.filter((b) => b.toMm > b.fromMm);
  if (activeBands.length > 0 && rawTris.length <= 120000) {
    const cutPlanes = new Set<number>();
    for (const band of activeBands) {
      if (band.fromMm > 0.01) cutPlanes.add(Number((minZ + band.fromMm).toFixed(4)));
      if (band.toMm > 0.01) cutPlanes.add(Number((minZ + band.toMm).toFixed(4)));
    }
    for (const zCut of cutPlanes) {
      const next: Array<[Vec3, Vec3, Vec3]> = [];
      for (const [a, b, c] of rawTris) {
        const split = splitTriangleAtZ(a, b, c, zCut);
        for (const t of split) next.push(t);
      }
      rawTris = next;
    }
  }

  // Assign paint_color slot for each triangle if height bands are active
  const trisWithSlot: TriWithSlot[] = rawTris.map(([a, b, c]) => {
    let paintSlot: number | null = null;
    if (activeBands.length > 0) {
      const zCenterRel = (a.z + b.z + c.z) / 3 - minZ;
      for (const band of activeBands) {
        if (zCenterRel >= band.fromMm - 1e-3 && zCenterRel <= band.toMm + 1e-3) {
          if (band.slotIndex !== defaultExtruderSlot) {
            paintSlot = band.slotIndex;
          }
          break;
        }
      }
    }
    return { a, b, c, slot: paintSlot };
  });

  // Deduplicate vertices with 1e-4 mm precision
  const vertMap = new Map<string, number>();
  const vertLines: string[] = [];
  const triLines: string[] = [];

  const getVertIndex = (v: Vec3): number => {
    const x = Number(v.x.toFixed(4));
    const y = Number(v.y.toFixed(4));
    const z = Number(v.z.toFixed(4));
    const key = `${x}|${y}|${z}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertLines.length;
    vertMap.set(key, idx);
    vertLines.push(`     <vertex x="${x}" y="${y}" z="${z}"/>`);
    return idx;
  };

  for (const t of trisWithSlot) {
    const v1 = getVertIndex(t.a);
    const v2 = getVertIndex(t.b);
    const v3 = getVertIndex(t.c);
    if (v1 === v2 || v2 === v3 || v3 === v1) continue;
    if (t.slot !== null) {
      const paintHex = encodeBambuPaintColor(t.slot);
      triLines.push(`     <triangle v1="${v1}" v2="${v2}" v3="${v3}" paint_color="${paintHex}"/>`);
    } else {
      triLines.push(`     <triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`);
    }
  }

  if (nonIndexed !== geometry) {
    nonIndexed.dispose();
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <resources>
  <object id="${objectId}" p:UUID="${objectUuid}" type="model">
   <mesh>
    <vertices>
${vertLines.join('\n')}
    </vertices>
    <triangles>
${triLines.join('\n')}
    </triangles>
   </mesh>
  </object>
 </resources>
 <build/>
</model>
`;

  return { xml, faceCount: triLines.length };
}

function buildProjectSettingsJson(config: ThreeMfExportConfig): string {
  const printer = getPrinterById(config.printerId);
  const s = config.settings;
  const slots = config.slots.length > 0 ? config.slots : [
    { slotIndex: 1, filamentId: 'bambu-pla-basic', colorHex: '#FFFFFF', colorName: 'Jade White' },
  ];

  const plateMeta =
    BAMBU_BUILD_PLATES.find((p) => p.id === config.buildPlate) ?? BAMBU_BUILD_PLATES[0];

  const printerSettingsId = getBambuPrinterSettingsId(printer, config.nozzleMm);
  const processSettingsId = getBambuProcessSettingsId(printer, config.nozzleMm, s.layer_height);

  const filamentSpecs = slots.map((slot) => getFilamentById(slot.filamentId));

  const filament_colour = slots.map((slot) => slot.colorHex.toUpperCase());
  const filament_type = filamentSpecs.map((f) => (f.materialType === 'SUPPORT' ? 'PLA' : f.materialType));
  const filament_settings_id = filamentSpecs.map((f) => getBambuFilamentSettingsId(f, printer));
  const filament_vendor = filamentSpecs.map((f) => f.vendor);
  const nozzle_temperature = filamentSpecs.map((f) => String(f.nozzleTempC));
  const nozzle_temperature_initial_layer = filamentSpecs.map((f) => String(f.nozzleTempInitialC));
  const textured_plate_temp = filamentSpecs.map((f) => String(f.bedTemps['Textured PEI Plate']));
  const textured_plate_temp_initial_layer = textured_plate_temp;
  const hot_plate_temp = filamentSpecs.map((f) => String(f.bedTemps['High Temp Plate']));
  const hot_plate_temp_initial_layer = hot_plate_temp;
  const cool_plate_temp = filamentSpecs.map((f) => String(f.bedTemps['Cool Plate SuperTack']));
  const cool_plate_temp_initial_layer = cool_plate_temp;
  const eng_plate_temp = filamentSpecs.map((f) => String(f.bedTemps['Engineering Plate']));
  const eng_plate_temp_initial_layer = eng_plate_temp;
  const filament_max_volumetric_speed = filamentSpecs.map((f) => String(f.maxVolumetricSpeed));
  const filament_density = filamentSpecs.map((f) => String(f.densityGCm3));
  const filament_cost = filamentSpecs.map((f) => String(f.costPerKgEur));
  const filament_diameter = filamentSpecs.map(() => '1.75');
  const fan_max_speed = filamentSpecs.map((f) => String(f.coolingPercent));

  const flush_volumes_matrix = computeFlushVolumesMatrix(slots, s.flush_multiplier);
  const flush_volumes_vector = slots.flatMap(() => ['140', '140']);

  const payload: Record<string, unknown> = {
    from: 'project',
    inherits: processSettingsId,
    name: `${processSettingsId} (STL Workbench)`,
    print_settings_id: processSettingsId,
    printer_settings_id: printerSettingsId,
    printer_model: printer.bambuPrinterModel,
    printer_variant: String(config.nozzleMm),
    nozzle_diameter: [String(config.nozzleMm)],
    curr_bed_type: plateMeta.bambuBedType,

    // Filaments & AMS
    filament_colour,
    filament_type,
    filament_settings_id,
    filament_vendor,
    filament_diameter,
    filament_density,
    filament_cost,
    filament_max_volumetric_speed,
    nozzle_temperature,
    nozzle_temperature_initial_layer,
    textured_plate_temp,
    textured_plate_temp_initial_layer,
    hot_plate_temp,
    hot_plate_temp_initial_layer,
    cool_plate_temp,
    cool_plate_temp_initial_layer,
    eng_plate_temp,
    eng_plate_temp_initial_layer,
    fan_max_speed,
    flush_volumes_matrix,
    flush_volumes_vector,
    flush_multiplier: String(s.flush_multiplier),
    flush_into_infill: s.flush_into_infill ? '1' : '0',
    enable_prime_tower: s.enable_prime_tower ? '1' : '0',
    prime_tower_width: String(s.prime_tower_width),

    // Quality tab
    layer_height: String(s.layer_height),
    initial_layer_print_height: String(s.initial_layer_print_height),
    line_width: String(s.line_width),
    outer_wall_line_width: String(s.outer_wall_line_width),
    wall_generator: s.wall_generator,
    seam_position: s.seam_position,
    ironing_type: s.ironing_type,
    elefant_foot_compensation: String(s.elefant_foot_compensation),
    precise_outer_wall: s.precise_outer_wall ? '1' : '0',
    wall_sequence: s.wall_sequence,

    // Strength tab
    wall_loops: String(s.wall_loops),
    top_shell_layers: String(s.top_shell_layers),
    bottom_shell_layers: String(s.bottom_shell_layers),
    sparse_infill_density: `${s.sparse_infill_density}%`,
    sparse_infill_pattern: s.sparse_infill_pattern,

    // Speed tab
    outer_wall_speed: String(s.outer_wall_speed),
    inner_wall_speed: String(s.inner_wall_speed),
    sparse_infill_speed: String(s.sparse_infill_speed),
    top_surface_speed: String(s.top_surface_speed),
    initial_layer_speed: String(s.initial_layer_speed),
    slow_down_for_overhangs: s.slow_down_for_overhangs ? '1' : '0',

    // Support tab
    enable_support: s.enable_support ? '1' : '0',
    support_type: s.support_type,
    support_style: s.support_style,
    support_threshold_angle: String(s.support_threshold_angle),
    support_on_build_plate_only: s.support_on_build_plate_only ? '1' : '0',
    support_top_z_distance: String(s.support_top_z_distance),
    support_interface_top_layers: String(s.support_interface_top_layers),
    support_interface_filament: String(s.support_interface_filament),
    support_interface_spacing: s.support_interface_filament > 0 && s.support_top_z_distance === 0 ? '0' : '0.5',

    // Others tab
    brim_type: s.brim_type,
    brim_width: String(s.brim_width),
    fuzzy_skin: s.fuzzy_skin,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Generates a complete Bambu Studio-compatible .3mf archive as Uint8Array.
 */
export function buildBambu3mfArchive(config: ThreeMfExportConfig): Uint8Array {
  if (config.objects.length === 0) {
    throw new Error('Nessun oggetto presente sul piatto da esportare in .3MF.');
  }

  const printer = getPrinterById(config.printerId);
  const bedCenterX = printer.buildVolume.x / 2;
  const bedCenterY = printer.buildVolume.y / 2;
  const heightBands = config.heightBands ?? [];

  const zipEntries: Record<string, Uint8Array> = {};

  // Build individual object .model files under /3D/Objects/
  const rootResourceObjects: string[] = [];
  const rootBuildItems: string[] = [];
  const modelRelsEntries: string[] = [];
  const modelSettingsObjects: string[] = [];
  const plateInstances: string[] = [];

  const nextIdStart = 2; // ID 1 reserved inside each sub-model, root assembly IDs start at 2

  config.objects.forEach((obj, idx) => {
    const rootObjId = nextIdStart + idx;
    const partModelPath = `/3D/Objects/object_${idx + 1}.model`;
    const partZipPath = `3D/Objects/object_${idx + 1}.model`;
    const partObjUuid = makeUuid(idx * 10 + 1);
    const rootObjUuid = makeUuid(idx * 10 + 2);
    const compUuid = makeUuid(idx * 10 + 3);
    const itemUuid = makeUuid(idx * 10 + 4);

    // Build mesh XML (sub-model object id = 1)
    const { xml: subModelXml, faceCount } = buildObjectModelXml(
      obj.geometry,
      1,
      partObjUuid,
      obj.extruderSlot,
      heightBands
    );
    zipEntries[partZipPath] = strToU8(subModelXml);

    // Center object on Bambu build plate (Bambu bed origin is front-left 0,0)
    obj.geometry.computeBoundingBox();
    const minZ = obj.geometry.boundingBox?.min.z ?? 0;
    const zShift = -minZ;

    // Root assembly object referencing external part via Production Extension
    rootResourceObjects.push(`  <object id="${rootObjId}" p:UUID="${rootObjUuid}" type="model">
   <components>
    <component p:path="${partModelPath}" objectid="1" p:UUID="${compUuid}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
   </components>
  </object>`);

    rootBuildItems.push(
      `  <item objectid="${rootObjId}" p:UUID="${itemUuid}" transform="1 0 0 0 1 0 0 0 1 ${bedCenterX.toFixed(
        4
      )} ${bedCenterY.toFixed(4)} ${zShift.toFixed(4)}" printable="1"/>`
    );

    modelRelsEntries.push(
      ` <Relationship Target="${partModelPath}" Id="rel-${idx + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`
    );

    const safeName = xmlEscape(obj.name || `Oggetto_${idx + 1}`);
    const slotStr = String(Math.max(1, obj.extruderSlot));

    modelSettingsObjects.push(`  <object id="${rootObjId}">
    <metadata key="name" value="${safeName}"/>
    <metadata key="extruder" value="${slotStr}"/>
    <part id="1" subtype="normal_part">
      <metadata key="name" value="${safeName}"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
      <metadata key="source_file" value="${safeName}.stl"/>
      <metadata key="source_object_id" value="0"/>
      <metadata key="source_volume_id" value="0"/>
      <metadata key="extruder" value="${slotStr}"/>
      <metadata face_count="${faceCount}"/>
    </part>
  </object>`);

    plateInstances.push(`    <model_instance>
      <metadata key="object_id" value="${rootObjId}"/>
      <metadata key="instance_id" value="0"/>
      <metadata key="identify_id" value="${idx + 1}"/>
    </model_instance>`);
  });

  const todayIso = new Date().toISOString().slice(0, 10);
  const safeTitle = xmlEscape(config.fileName || 'STL_Workbench_Project');

  // 1. [Content_Types].xml
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="config" ContentType="text/plain"/>
 <Default Extension="json" ContentType="application/json"/>
</Types>
`;
  zipEntries['[Content_Types].xml'] = strToU8(contentTypesXml);

  // 2. _rels/.rels
  const thumbRel = config.thumbnailPngBytes
    ? `\n <Relationship Target="/Metadata/plate_1.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>`
    : '';
  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>${thumbRel}
</Relationships>
`;
  zipEntries['_rels/.rels'] = strToU8(rootRelsXml);

  // 3. 3D/_rels/3dmodel.model.rels
  const modelRelsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${modelRelsEntries.join('\n')}
</Relationships>
`;
  zipEntries['3D/_rels/3dmodel.model.rels'] = strToU8(modelRelsXml);

  // 4. 3D/3dmodel.model
  const buildUuid = makeUuid(9999);
  const rootModelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <metadata name="Application">${printer.minAppVersionTag}</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="Title">${safeTitle}</metadata>
 <metadata name="CreationDate">${todayIso}</metadata>
 <metadata name="ModificationDate">${todayIso}</metadata>
 <metadata name="Description">Generato con STL Workbench per ${xmlEscape(printer.name)}</metadata>
 <resources>
${rootResourceObjects.join('\n')}
 </resources>
 <build p:UUID="${buildUuid}">
${rootBuildItems.join('\n')}
 </build>
</model>
`;
  zipEntries['3D/3dmodel.model'] = strToU8(rootModelXml);

  // 5. Metadata/model_settings.config
  const modelSettingsXml = `<?xml version="1.0" encoding="UTF-8"?>
<config>
${modelSettingsObjects.join('\n')}
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value="Piatto 1"/>
    <metadata key="locked" value="false"/>
    <metadata key="thumbnail_file" value="Metadata/plate_1.png"/>
${plateInstances.join('\n')}
  </plate>
  <assemble>
${config.objects
  .map(
    (_obj, idx) =>
      `   <assemble_item object_id="${nextIdStart + idx}" instance_id="0" transform="1 0 0 0 1 0 0 0 1 0 0 0" offset="0 0 0"/>`
  )
  .join('\n')}
  </assemble>
</config>
`;
  zipEntries['Metadata/model_settings.config'] = strToU8(modelSettingsXml);

  // 6. Metadata/project_settings.config
  const projectSettingsJson = buildProjectSettingsJson(config);
  zipEntries['Metadata/project_settings.config'] = strToU8(projectSettingsJson);

  // 7. Metadata/plate_1.json
  const plateJson = JSON.stringify(
    {
      version: 2,
      bbox_objects: config.objects.map((o, idx) => ({
        id: nextIdStart + idx,
        name: o.name,
        layer_height: config.settings.layer_height,
      })),
    },
    null,
    2
  );
  zipEntries['Metadata/plate_1.json'] = strToU8(plateJson);

  // 8. Optional plate thumbnail
  if (config.thumbnailPngBytes && config.thumbnailPngBytes.byteLength > 0) {
    zipEntries['Metadata/plate_1.png'] = config.thumbnailPngBytes;
  }

  return zipSync(zipEntries, { level: 6 });
}

export function downloadBambu3mf(config: ThreeMfExportConfig): { byteLength: number; fileName: string } {
  const bytes = buildBambu3mfArchive(config);
  const sanitized =
    config.fileName
      .trim()
      .replace(/\.(3mf|stl|glb|gltf|obj|ply)$/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'progetto_bambu';

  const finalName = `${sanitized}.3mf`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' });
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = finalName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  return { byteLength: bytes.byteLength, fileName: finalName };
}

/**
 * Lightweight 3MF reader (supports both standard 3MF and Bambu Studio Production Extension /3D/Objects/*.model).
 */
export function parse3mfArrayBufferToGeometry(buffer: ArrayBuffer): THREE.BufferGeometry {
  const unzipped = unzipSync(new Uint8Array(buffer));
  const parser = new DOMParser();

  const positions: number[] = [];

  const parseModelXml = (xmlText: string) => {
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const meshes = doc.getElementsByTagName('mesh');
    for (let m = 0; m < meshes.length; m++) {
      const meshEl = meshes[m];
      const vertexEls = meshEl.getElementsByTagName('vertex');
      const triEls = meshEl.getElementsByTagName('triangle');
      const verts: Array<[number, number, number]> = [];
      for (let i = 0; i < vertexEls.length; i++) {
        const el = vertexEls[i];
        verts.push([
          Number(el.getAttribute('x') || 0),
          Number(el.getAttribute('y') || 0),
          Number(el.getAttribute('z') || 0),
        ]);
      }
      for (let i = 0; i < triEls.length; i++) {
        const el = triEls[i];
        const i1 = Number(el.getAttribute('v1'));
        const i2 = Number(el.getAttribute('v2'));
        const i3 = Number(el.getAttribute('v3'));
        const p1 = verts[i1];
        const p2 = verts[i2];
        const p3 = verts[i3];
        if (!p1 || !p2 || !p3) continue;
        positions.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
      }
    }
  };

  // Parse all .model files (covers both 3D/3dmodel.model and 3D/Objects/*.model)
  for (const [entryPath, data] of Object.entries(unzipped)) {
    if (entryPath.toLowerCase().endsWith('.model')) {
      parseModelXml(strFromU8(data));
    }
  }

  if (positions.length < 9) {
    throw new Error('Nessuna geometria triangolare trovata nel file .3MF.');
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}
