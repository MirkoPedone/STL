#!/usr/bin/env python3
"""
Mesh metrology, manifold/watertight validation, FDM printability analysis,
and multi-part clearance/fit summary using trimesh.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import trimesh


def inspect_single_stl(
    stl_path: Path,
    name: str,
    bed_x: float,
    bed_y: float,
) -> dict[str, Any]:
    mesh = trimesh.load(str(stl_path), force="mesh")
    if not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0:
        return {
            "name": name,
            "ok": False,
            "error": "Mesh vuota o non valida.",
        }

    bounds = mesh.bounds  # [[minx, miny, minz], [maxx, maxy, maxz]]
    extents = mesh.extents
    width_mm = round(float(extents[0]), 2)
    depth_mm = round(float(extents[1]), 2)
    height_mm = round(float(extents[2]), 2)
    min_z = round(float(bounds[0][2]), 2)
    max_z = round(float(bounds[1][2]), 2)

    # Disconnected body / floating island analysis
    bodies = mesh.split(only_watertight=False)
    body_count = len(bodies)
    floating_bodies = 0
    for b in bodies:
        if len(b.faces) >= 4 and (float(b.bounds[0][2]) - float(bounds[0][2])) > 0.5:
            floating_bodies += 1

    # FDM overhang & bed contact calculations
    normals = mesh.face_normals
    areas = mesh.area_faces
    tris_z = mesh.triangles[:, :, 2]
    max_tri_z = tris_z.max(axis=1)
    min_tri_z = tris_z.min(axis=1)

    on_bed_mask = (max_tri_z <= bounds[0][2] + 0.18) & (normals[:, 2] < -0.95)
    bed_contact_area = float(areas[on_bed_mask].sum())

    total_area = float(areas.sum()) or 1.0
    # Overhang thresholds: normal pointing downward beyond 45 deg (nz < -sin(45°)) and 60 deg (nz < -sin(30°)=-0.5)
    # Wait: overhang angle from vertical = arccos(|nz|); angle > 45 deg from vertical means |nz| > cos(45°)?
    # Let's be exact: horizontal face pointing down has nz = -1 (90° overhang from vertical!).
    # Vertical wall has nz = 0 (0° overhang).
    # 45° overhang from vertical => nz = -sin(45°) = -0.7071; 60° overhang from vertical => nz = -sin(60°) = -0.8660.
    not_on_bed = min_tri_z > bounds[0][2] + 0.25
    overhang_45_area = float(areas[not_on_bed & (normals[:, 2] < -math.sin(math.radians(45)))].sum())
    overhang_60_area = float(areas[not_on_bed & (normals[:, 2] < -math.sin(math.radians(60)))].sum())

    fits_bed_normal = (width_mm <= bed_x + 0.05) and (depth_mm <= bed_y + 0.05)
    fits_bed_rotated = (depth_mm <= bed_x + 0.05) and (width_mm <= bed_y + 0.05)
    fits_bed = fits_bed_normal or fits_bed_rotated

    issues: list[str] = []
    warnings: list[str] = []

    if not mesh.is_watertight:
        issues.append(f"La parte '{name}' NON è watertight/manifold (bordi aperti rilevati).")
    if floating_bodies > 0:
        issues.append(
            f"La parte '{name}' contiene {floating_bodies} componente/i sospesi nel vuoto a Z > 0.5 mm!"
        )
    if not fits_bed:
        warnings.append(
            f"La parte '{name}' ({width_mm} × {depth_mm} mm) supera il piatto configurato ({bed_x:.0f} × {bed_y:.0f} mm)."
        )
    overhang_60_pct = round(100.0 * overhang_60_area / total_area, 1)
    overhang_45_pct = round(100.0 * overhang_45_area / total_area, 1)
    if overhang_60_pct > 5.0:
        warnings.append(
            f"La parte '{name}' ha {overhang_60_pct}% di superfici con sbalzo critico > 60° (valuta supporti o capovolgimento sul piatto)."
        )
    if bed_contact_area < 25.0:
        warnings.append(
            f"La parte '{name}' ha un'area di appoggio ridotta sul piatto Z=0 ({bed_contact_area:.1f} mm²)."
        )

    return {
        "name": name,
        "ok": len(issues) == 0,
        "widthMm": width_mm,
        "depthMm": depth_mm,
        "heightMm": height_mm,
        "minZ": min_z,
        "maxZ": max_z,
        "triangles": int(len(mesh.faces)),
        "volumeCm3": round(abs(float(mesh.volume)) / 1000.0, 2),
        "surfaceAreaCm2": round(total_area / 100.0, 2),
        "isWatertight": bool(mesh.is_watertight),
        "isWindingConsistent": bool(mesh.is_winding_consistent),
        "bodyCount": int(body_count),
        "floatingBodies": int(floating_bodies),
        "bedContactAreaMm2": round(bed_contact_area, 1),
        "overhangPercent45": overhang_45_pct,
        "overhangPercent60": overhang_60_pct,
        "fitsBed": fits_bed,
        "issues": issues,
        "warnings": warnings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Inspect exported STL parts for metrology and FDM printability.")
    parser.add_argument("--manifest", required=True, help="Path to build_manifest.json")
    parser.add_argument("--bed-x", type=float, default=256.0, help="Target printer bed width X in mm")
    parser.add_argument("--bed-y", type=float, default=256.0, help="Target printer bed depth Y in mm")
    args = parser.parse_args()

    manifest_path = Path(args.manifest).resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    parts_in = manifest.get("parts", [])

    part_reports: list[dict[str, Any]] = []
    all_issues: list[str] = []
    all_warnings: list[str] = []

    for part in parts_in:
        stl_path = Path(part["stlPath"])
        rep = inspect_single_stl(stl_path, part["name"], args.bed_x, args.bed_y)
        part_reports.append(rep)
        all_issues.extend(rep.get("issues", []))
        all_warnings.extend(rep.get("warnings", []))

    # Cross-part mating/clearance notes when 2+ parts exist
    mating_notes: list[str] = []
    if len(part_reports) >= 2:
        p0 = part_reports[0]
        for p1 in part_reports[1:]:
            dx = round(abs(p0["widthMm"] - p1["widthMm"]), 2)
            dy = round(abs(p0["depthMm"] - p1["depthMm"]), 2)
            mating_notes.append(
                f"Confronto '{p0['name']}' ({p0['widthMm']}×{p0['depthMm']}×{p0['heightMm']} mm) vs '{p1['name']}' ({p1['widthMm']}×{p1['depthMm']}×{p1['heightMm']} mm): ΔX={dx} mm, ΔY={dy} mm."
            )

    report = {
        "ok": len(all_issues) == 0,
        "bedMm": {"x": args.bed_x, "y": args.bed_y},
        "parts": part_reports,
        "issues": all_issues,
        "warnings": all_warnings,
        "matingNotes": mating_notes,
    }

    out_path = manifest_path.parent / "inspection_report.json"
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
