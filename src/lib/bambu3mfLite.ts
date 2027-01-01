import { strToU8, zipSync } from 'fflate';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import type {
  FilamentChoice,
  InspectionReport,
  PrintProfileRecommendation,
} from '../types';
import { resolveEffectivePrintSettings } from './filamentProfiles';
import {
  parseEmbeddedInlayPart,
  type BuildPlateLayout,
  type MultiPlatePlan,
  type PlatePartInstance,
} from './platePacker';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeUuid(seed: number): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (n: number, len: number) =>
    Math.abs(n).toString(16).padStart(len, '0').slice(0, len);
  const t = Date.now() & 0xffffffff;
  return `${hex(t + seed * 7919, 8)}-${hex(seed * 104729, 4)}-4${hex(
    seed * 3571,
    3
  )}-a${hex(seed * 997, 3)}-${hex(t ^ (seed * 65537), 12)}`;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'progetto_formalab'
  );
}

function buildSubObjectModelXml(
  geometry: THREE.BufferGeometry,
  subObjectId: number,
  objectUuid: string
): { xml: string; faceCount: number; minZ: number } {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIndexed.getAttribute('position');
  const vertMap = new Map<string, number>();
  const vertLines: string[] = [];
  const triLines: string[] = [];
  let minZ = Infinity;

  const getVertIndex = (x: number, y: number, z: number): number => {
    const rx = Number(x.toFixed(4));
    const ry = Number(y.toFixed(4));
    const rz = Number(z.toFixed(4));
    if (rz < minZ) minZ = rz;
    const key = `${rx}|${ry}|${rz}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertLines.length;
    vertMap.set(key, idx);
    vertLines.push(`     <vertex x="${rx}" y="${ry}" z="${rz}"/>`);
    return idx;
  };

  for (let i = 0; i < pos.count; i += 3) {
    const v1 = getVertIndex(pos.getX(i), pos.getY(i), pos.getZ(i));
    const v2 = getVertIndex(pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1));
    const v3 = getVertIndex(pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
    if (v1 !== v2 && v2 !== v3 && v1 !== v3) {
      triLines.push(`     <triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`);
    }
  }

  if (nonIndexed !== geometry) nonIndexed.dispose();
  if (!Number.isFinite(minZ)) minZ = 0;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <resources>
  <object id="${subObjectId}" p:UUID="${objectUuid}" type="model">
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

  return { xml, faceCount: triLines.length, minZ };
}

function buildEulerTransform(
  rxDeg: number,
  ryDeg: number,
  rzDeg: number,
  tx: number,
  ty: number,
  tz: number
): string {
  const euler = new THREE.Euler(
    (rxDeg * Math.PI) / 180,
    (ryDeg * Math.PI) / 180,
    (rzDeg * Math.PI) / 180,
    'XYZ'
  );
  const m = new THREE.Matrix4().makeRotationFromEuler(euler);
  const e = m.elements; // column-major: [m00, m10, m20, m30, m01, m11, m21, ...]
  const f = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Number(v.toFixed(6)));
  // 3MF 4x3 row-major affine matrix for [x y z 1] * M:
  // row0 = (m00, m10, m20), row1 = (m01, m11, m21), row2 = (m02, m12, m22), row3 = (tx, ty, tz)
  return `${f(e[0])} ${f(e[1])} ${f(e[2])} ${f(e[4])} ${f(e[5])} ${f(e[6])} ${f(e[8])} ${f(e[9])} ${f(e[10])} ${tx.toFixed(4)} ${ty.toFixed(4)} ${tz.toFixed(4)}`;
}

function triggerDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface Export3mfOptions {
  filamentChoice?: FilamentChoice;
  aiProfile?: PrintProfileRecommendation | null;
  inspection?: InspectionReport | null;
}

/**
 * Exports a Bambu Studio-compatible multi-plate (or single-plate) .3MF archive
 * with exact per-plate positions, Z rotations, per-object slicing overrides
 * (walls, infill, supports, brim, layer height), and Metadata/model_settings.config `<plate>` blocks.
 */
export async function exportMultiPlate3mf(
  projectTitle: string,
  plan: MultiPlatePlan,
  onlyPlateId?: number,
  options?: Export3mfOptions
): Promise<{ plateCount: number; itemCount: number; fileName: string; material: string }> {
  const targetPlates = (
    onlyPlateId
      ? plan.plates.filter((p) => p.plateId === onlyPlateId)
      : plan.plates
  ).filter((p) => p.items.length > 0);

  if (targetPlates.length === 0) {
    throw new Error('Nessun oggetto presente nei piatti da esportare.');
  }

  const loader = new STLLoader();
  const meshCache = new Map<
    string,
    { subObjectId: number; partModelPath: string; faceCount: number; minZ: number; bbox: THREE.Box3 }
  >();
  const zipEntries: Record<string, Uint8Array> = {};
  const modelRelsEntries: string[] = [];

  // Load each unique STL once and embed as /3D/Objects/object_N.model with a GLOBALLY UNIQUE object id!
  let uniqueObjCounter = 0;
  for (const plate of targetPlates) {
    for (const inst of plate.items) {
      const cacheKey = `${inst.partMeta.name}::${inst.partMeta.stlUrl}`;
      if (meshCache.has(cacheKey)) continue;
      const res = await fetch(inst.partMeta.stlUrl);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const geom = loader.parse(buf);
      geom.computeBoundingBox();
      const bbox = (geom.boundingBox ?? new THREE.Box3()).clone();
      uniqueObjCounter++;
      const subObjectId = uniqueObjCounter;
      const subPath = `/3D/Objects/object_${subObjectId}.model`;
      const zipPath = `3D/Objects/object_${subObjectId}.model`;
      const subUuid = makeUuid(subObjectId * 17 + 1);
      const { xml, faceCount, minZ } = buildSubObjectModelXml(geom, subObjectId, subUuid);
      geom.dispose();

      zipEntries[zipPath] = strToU8(xml);
      modelRelsEntries.push(
        ` <Relationship Target="${subPath}" Id="rel-${subObjectId}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`
      );
      meshCache.set(cacheKey, {
        subObjectId,
        partModelPath: subPath,
        faceCount,
        minZ,
        bbox,
      });
    }
  }

  const rootResourceObjects: string[] = [];
  const rootBuildItems: string[] = [];
  const modelSettingsObjects: string[] = [];
  const plateBlocksXml: string[] = [];
  const assembleItemsXml: string[] = [];

  const bedCenterX = plan.bedMm.x / 2;
  const bedCenterY = plan.bedMm.y / 2;
  // Bambu Studio arranges multi-plate world coordinates along +X with (bedX + 40) spacing
  const bambuPlateStrideX = plan.bedMm.x + 40;

  const filamentChoice: FilamentChoice = options?.filamentChoice ?? 'auto';
  const globalEff = resolveEffectivePrintSettings({
    filamentChoice,
    aiProfile: options?.aiProfile,
    bedMm: plan.bedMm,
  });

  // Keep root wrapper object IDs strictly disjoint from sub-object IDs (1..uniqueObjCounter)
  let nextRootObjId = uniqueObjCounter + 100;
  let identifyCounter = 1;

  targetPlates.forEach((plate, plateIdx) => {
    const exportedPlateNum = plateIdx + 1;
    const plateOriginX = plateIdx * bambuPlateStrideX;
    const plateInstancesXml: string[] = [];
    const plateBboxObjects: Array<{ id: number; name: string; layer_height: number }> = [];

    // Group embedded flush-inlay assemblies (Base + Intarsio_Fronte + Intarsio_Retro)
    // into ONE single multi-material 3MF <object> with extruder 1 (Base) & extruder 2 (Inlays)!
    const baseGroups = new Map<string, PlatePartInstance[]>();
    const groupOrder: Array<{ key: string; name: string; items: PlatePartInstance[]; isAssembly: boolean }> = [];

    for (const inst of plate.items) {
      const parsed = parseEmbeddedInlayPart(inst.partName);
      if (parsed) {
        const gKey = `${parsed.prefix}::${inst.copyIndex}::${inst.localX}::${inst.localY}::${inst.rotationZDeg}`;
        let list = baseGroups.get(gKey);
        if (!list) {
          list = [];
          baseGroups.set(gKey, list);
          groupOrder.push({
            key: gKey,
            name: inst.copyIndex > 1 ? `${parsed.prefix}_${inst.copyIndex}` : parsed.prefix,
            items: list,
            isAssembly: true,
          });
        }
        list.push(inst);
      } else {
        groupOrder.push({
          key: inst.instanceId,
          name: inst.copyIndex > 1 ? `${inst.partName}_${inst.copyIndex}` : inst.partName,
          items: [inst],
          isAssembly: false,
        });
      }
    }

    for (const grp of groupOrder) {
      const validMembers = grp.items
        .map((inst) => ({
          inst,
          cached: meshCache.get(`${inst.partMeta.name}::${inst.partMeta.stlUrl}`),
        }))
        .filter((m): m is { inst: PlatePartInstance; cached: NonNullable<typeof m.cached> } =>
          Boolean(m.cached)
        );
      if (validMembers.length === 0) continue;

      const lead = validMembers[0].inst;
      const partInsp =
        options?.inspection?.parts?.find((p) => p.name === lead.partName) ?? null;
      const eff = resolveEffectivePrintSettings({
        filamentChoice,
        aiProfile: options?.aiProfile,
        bedMm: plan.bedMm,
        partInspection: partInsp,
      });

      const rootObjId = nextRootObjId++;
      const rootObjUuid = makeUuid(rootObjId * 31 + 2);
      const itemUuid = makeUuid(rootObjId * 31 + 4);
      const safeGroupName = escapeXml(grp.name);

      // Shared Z grounding for the entire assembly after XYZ rotation so it sits flush on Z=0!
      const rxDeg = lead.rotationXDeg ?? 0;
      const ryDeg = lead.rotationYDeg ?? 0;
      const rzDeg = lead.rotationZDeg ?? 0;
      const rotMat = new THREE.Matrix4().makeRotationFromEuler(
        new THREE.Euler((rxDeg * Math.PI) / 180, (ryDeg * Math.PI) / 180, (rzDeg * Math.PI) / 180, 'XYZ')
      );
      let groupMinZ = Infinity;
      for (const m of validMembers) {
        const b = m.cached.bbox.clone().applyMatrix4(rotMat);
        if (b.min.z < groupMinZ) groupMinZ = b.min.z;
      }
      if (!Number.isFinite(groupMinZ)) groupMinZ = 0;
      const tx = plateOriginX + bedCenterX + lead.localX;
      const ty = bedCenterY + lead.localY;
      const tz = -groupMinZ;
      const transformStr = buildEulerTransform(rxDeg, ryDeg, rzDeg, tx, ty, tz);

      const componentLines = validMembers.map(({ cached }, mIdx) => {
        const compUuid = makeUuid(rootObjId * 31 + 10 + mIdx);
        return `    <component p:path="${cached.partModelPath}" objectid="${cached.subObjectId}" p:UUID="${compUuid}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>`;
      });

      rootResourceObjects.push(`  <object id="${rootObjId}" p:UUID="${rootObjUuid}" type="model">
   <components>
${componentLines.join('\n')}
   </components>
  </object>`);

      rootBuildItems.push(
        `  <item objectid="${rootObjId}" p:UUID="${itemUuid}" transform="${transformStr}" printable="1"/>`
      );

      const partSettingBlocks = validMembers.map(({ inst, cached }) => {
        const parsed = parseEmbeddedInlayPart(inst.partName);
        const extruderIdx = grp.isAssembly && parsed?.role === 'inlay' ? 2 : 1;
        const safePartName = escapeXml(
          inst.copyIndex > 1 ? `${inst.partName}_${inst.copyIndex}` : inst.partName
        );
        return `    <part id="${cached.subObjectId}" subtype="normal_part">
      <metadata key="name" value="${safePartName}"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
      <metadata key="source_file" value="${safePartName}.stl"/>
      <metadata key="source_object_id" value="0"/>
      <metadata key="source_volume_id" value="0"/>
      <metadata key="extruder" value="${extruderIdx}"/>
      <mesh_stat face_count="${cached.faceCount}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>
    </part>`;
      });

      modelSettingsObjects.push(`  <object id="${rootObjId}">
    <metadata key="name" value="${safeGroupName}"/>
    <metadata key="extruder" value="1"/>
    <metadata key="layer_height" value="${eff.layerHeightMm}"/>
    <metadata key="wall_loops" value="${eff.wallLoops}"/>
    <metadata key="sparse_infill_density" value="${eff.infillPercent}%"/>
    <metadata key="sparse_infill_pattern" value="${eff.infillPattern}"/>
    <metadata key="enable_support" value="${eff.enableSupport ? '1' : '0'}"/>
    <metadata key="support_type" value="${eff.supportType}"/>
    <metadata key="brim_type" value="${eff.brimType}"/>
${partSettingBlocks.join('\n')}
  </object>`);

      plateInstancesXml.push(`    <model_instance>
      <metadata key="object_id" value="${rootObjId}"/>
      <metadata key="instance_id" value="0"/>
      <metadata key="identify_id" value="${identifyCounter++}"/>
    </model_instance>`);

      assembleItemsXml.push(
        `   <assemble_item object_id="${rootObjId}" instance_id="0" transform="1 0 0 0 1 0 0 0 1 0 0 0" offset="0 0 0"/>`
      );

      plateBboxObjects.push({
        id: rootObjId,
        name: grp.name,
        layer_height: eff.layerHeightMm,
      });
    }

    plateBlocksXml.push(`  <plate>
    <metadata key="plater_id" value="${exportedPlateNum}"/>
    <metadata key="plater_name" value="${escapeXml(plate.label)}"/>
    <metadata key="locked" value="false"/>
${plateInstancesXml.join('\n')}
  </plate>`);

    zipEntries[`Metadata/plate_${exportedPlateNum}.json`] = strToU8(
      JSON.stringify({ version: 2, bbox_objects: plateBboxObjects }, null, 2)
    );
  });

  const todayIso = new Date().toISOString().slice(0, 10);
  const safeTitle = escapeXml(projectTitle || 'FormaLab');

  zipEntries['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="config" ContentType="text/plain"/>
 <Default Extension="json" ContentType="application/json"/>
</Types>
`);

  zipEntries['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`);

  zipEntries['3D/_rels/3dmodel.model.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${modelRelsEntries.join('\n')}
</Relationships>
`);

  zipEntries['3D/3dmodel.model'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <metadata name="Application">BambuStudio-02.09.02.62</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="Title">${safeTitle}</metadata>
 <metadata name="CreationDate">${todayIso}</metadata>
 <metadata name="ModificationDate">${todayIso}</metadata>
 <metadata name="Description">Generato con FormaLab (${targetPlates.length} piatti · ${globalEff.material} · ${globalEff.layerHeightMm}mm · ${globalEff.wallLoops} pareti · ${globalEff.infillPercent}% ${globalEff.infillPattern})</metadata>
 <resources>
${rootResourceObjects.join('\n')}
 </resources>
 <build p:UUID="${makeUuid(9999)}">
${rootBuildItems.join('\n')}
 </build>
</model>
`);

  zipEntries['Metadata/slice_info.config'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="02.09.02.62"/>
  </header>
</config>
`);

  zipEntries['Metadata/model_settings.config'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<config>
${modelSettingsObjects.join('\n')}
${plateBlocksXml.join('\n')}
  <assemble>
${assembleItemsXml.join('\n')}
  </assemble>
</config>
`);

  const zipped = zipSync(zipEntries, { level: 6 });
  const slug = sanitizeSlug(projectTitle);
  const fileName = onlyPlateId
    ? `${slug}_piatto_${onlyPlateId}.3mf`
    : targetPlates.length > 1
    ? `${slug}_${targetPlates.length}_piatti_bambu.3mf`
    : `${slug}.3mf`;

  triggerDownload(
    zipped,
    fileName,
    'application/vnd.ms-package.3dmanufacturing-3dmodel+xml'
  );

  return {
    plateCount: targetPlates.length,
    itemCount: identifyCounter - 1,
    fileName,
    material: globalEff.material,
  };
}

/**
 * Exports all items arranged on ONE specific plate as a single merged binary STL file.
 */
export async function exportSinglePlateStl(
  projectTitle: string,
  plate: BuildPlateLayout
): Promise<void> {
  if (plate.items.length === 0) return;

  const loader = new STLLoader();
  const group = new THREE.Group();
  const geomCache = new Map<string, THREE.BufferGeometry>();

  for (const inst of plate.items) {
    let baseGeom = geomCache.get(inst.partMeta.stlUrl);
    if (!baseGeom) {
      const res = await fetch(inst.partMeta.stlUrl);
      if (!res.ok) continue;
      baseGeom = loader.parse(await res.arrayBuffer());
      geomCache.set(inst.partMeta.stlUrl, baseGeom);
    }

    const cloned = baseGeom.clone();
    const rotMat = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(
        ((inst.rotationXDeg ?? 0) * Math.PI) / 180,
        ((inst.rotationYDeg ?? 0) * Math.PI) / 180,
        ((inst.rotationZDeg ?? 0) * Math.PI) / 180,
        'XYZ'
      )
    );
    cloned.applyMatrix4(rotMat);
    cloned.computeBoundingBox();
    const minZ = cloned.boundingBox ? cloned.boundingBox.min.z : 0;
    cloned.translate(inst.localX, inst.localY, -minZ);
    cloned.computeVertexNormals();
    group.add(new THREE.Mesh(cloned));
  }

  group.updateMatrixWorld(true);
  const exporter = new STLExporter();
  const dataView = exporter.parse(group, { binary: true }) as DataView;
  const bytes = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);

  const fileName = `${sanitizeSlug(projectTitle)}_piatto_${plate.plateId}.stl`;
  triggerDownload(bytes, fileName, 'model/stl');

  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      (obj as THREE.Mesh).geometry.dispose();
    }
  });
  for (const g of geomCache.values()) g.dispose();
}
