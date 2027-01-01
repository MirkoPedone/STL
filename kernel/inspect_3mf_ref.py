#!/usr/bin/env python3
"""
Passive 3MF / STL reference model inspector for STL Workbench.
Extracts exact bounding dimensions, sub-part Z ranges, and Bambu Studio
extruder/material assignments from an uploaded .3mf or .stl template so the
CAD agent can replicate its exact geometry & flush-inlay structure.
"""

from __future__ import annotations

import argparse
import json
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

import trimesh


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def _parse_3mf_metadata(path: Path) -> dict[str, Any]:
    part_extruders: dict[str, int] = {}
    part_names: dict[str, str] = {}
    object_count = 0

    with zipfile.ZipFile(path, "r") as zf:
        names = zf.namelist()
        cfg_name = next((n for n in names if n.lower().endswith("model_settings.config")), None)
        if cfg_name:
            try:
                root = ET.fromstring(zf.read(cfg_name))
                for obj in root.iter():
                    if _strip_ns(obj.tag) != "object":
                        continue
                    object_count += 1
                    obj_ext = 1
                    for md in obj:
                        if _strip_ns(md.tag) == "metadata" and md.attrib.get("key") == "extruder":
                            try:
                                obj_ext = int(md.attrib.get("value", "1"))
                            except ValueError:
                                pass
                    for part in obj:
                        if _strip_ns(part.tag) != "part":
                            continue
                        pid = part.attrib.get("id", "")
                        pname = f"part_{pid}"
                        pext = obj_ext
                        for md in part:
                            if _strip_ns(md.tag) == "metadata":
                                k = md.attrib.get("key")
                                v = md.attrib.get("value", "")
                                if k == "name" and v:
                                    pname = v
                                elif k == "extruder":
                                    try:
                                        pext = int(v)
                                    except ValueError:
                                        pass
                        if pid:
                            part_names[pid] = pname
                            part_extruders[pid] = pext
            except Exception:
                pass
    return {
        "objectCount": object_count,
        "partNames": part_names,
        "partExtruders": part_extruders,
    }


def _load_3mf_geoms_stdlib(path: Path) -> list[tuple[str, trimesh.Trimesh]]:
    """Loads meshes from a .3mf archive using Python stdlib XML (no lxml dependency)."""
    import numpy as np

    geoms: list[tuple[str, trimesh.Trimesh]] = []
    with zipfile.ZipFile(path, "r") as zf:
        model_files = sorted(n for n in zf.namelist() if n.lower().endswith(".model"))
        for mf in model_files:
            try:
                root = ET.fromstring(zf.read(mf))
            except Exception:
                continue
            for obj in root.iter():
                if _strip_ns(obj.tag) != "object":
                    continue
                oid = obj.attrib.get("id", Path(mf).stem)
                verts: list[list[float]] = []
                faces: list[list[int]] = []
                for elem in obj.iter():
                    tag = _strip_ns(elem.tag)
                    if tag == "vertex":
                        verts.append([float(elem.attrib["x"]), float(elem.attrib["y"]), float(elem.attrib["z"])])
                    elif tag == "triangle":
                        faces.append([int(elem.attrib["v1"]), int(elem.attrib["v2"]), int(elem.attrib["v3"])])
                if verts and faces:
                    m = trimesh.Trimesh(vertices=np.array(verts), faces=np.array(faces), process=False)
                    geoms.append((oid, m))
    return geoms


def inspect_reference_model(file_path: Path) -> dict[str, Any]:
    ext = file_path.suffix.lower()
    if ext not in (".3mf", ".stl"):
        return {"ok": False, "error": f"Formato non supportato: {ext}"}

    meta_3mf = _parse_3mf_metadata(file_path) if ext == ".3mf" else {"objectCount": 1, "partNames": {}, "partExtruders": {}}

    geoms: list[tuple[str, trimesh.Trimesh]] = []
    if ext == ".3mf":
        geoms = _load_3mf_geoms_stdlib(file_path)
    else:
        loaded = trimesh.load(str(file_path))
        if isinstance(loaded, trimesh.Scene):
            for gname, g in loaded.geometry.items():
                if isinstance(g, trimesh.Trimesh) and len(g.faces) > 0:
                    geoms.append((str(gname), g))
        elif isinstance(loaded, trimesh.Trimesh) and len(loaded.faces) > 0:
            geoms.append((file_path.stem, loaded))

    if not geoms:
        return {"ok": False, "error": "Nessuna geometria 3D valida trovata nel file."}

    all_mins = []
    all_maxs = []
    parts_summary: list[dict[str, Any]] = []

    for idx, (gname, mesh) in enumerate(geoms):
        bmin, bmax = mesh.bounds
        all_mins.append(bmin)
        all_maxs.append(bmax)
        extents = bmax - bmin
        # Try matching extruder by id or index
        extruder = None
        for pid, pname in meta_3mf["partNames"].items():
            if pname == gname or pid == gname:
                extruder = meta_3mf["partExtruders"].get(pid)
                break
        if extruder is None and len(meta_3mf["partExtruders"]) > idx:
            extruder = list(meta_3mf["partExtruders"].values())[idx]

        parts_summary.append(
            {
                "name": gname,
                "widthMm": round(float(extents[0]), 2),
                "depthMm": round(float(extents[1]), 2),
                "heightMm": round(float(extents[2]), 2),
                "minZ": round(float(bmin[2]), 2),
                "maxZ": round(float(bmax[2]), 2),
                "extruder": extruder,
            }
        )

    import numpy as np

    overall_min = np.min(np.vstack(all_mins), axis=0)
    overall_max = np.max(np.vstack(all_maxs), axis=0)
    overall_ext = overall_max - overall_min
    total_w = round(float(overall_ext[0]), 2)
    total_d = round(float(overall_ext[1]), 2)
    total_h = round(float(overall_ext[2]), 2)
    base_min_z = float(overall_min[2])

    # Normalize part Z relative to overall bottom = 0
    inlay_heights: list[float] = []
    extruders_seen: set[int] = set()
    for p in parts_summary:
        p["relMinZ"] = round(p["minZ"] - base_min_z, 2)
        p["relMaxZ"] = round(p["maxZ"] - base_min_z, 2)
        if p["extruder"] is not None:
            extruders_seen.add(int(p["extruder"]))
        if p["heightMm"] < total_h * 0.65 and p["heightMm"] >= 0.15:
            inlay_heights.append(p["heightMm"])

    is_flush_multicolor = len(parts_summary) >= 2 and (len(extruders_seen) >= 2 or len(inlay_heights) >= 1)
    detected_inlay_mm = round(min(inlay_heights), 2) if inlay_heights else None

    return {
        "ok": True,
        "fileName": file_path.name,
        "format": ext.lstrip("."),
        "widthMm": total_w,
        "depthMm": total_d,
        "heightMm": total_h,
        "partCount": len(parts_summary),
        "extruderCount": max(1, len(extruders_seen)),
        "looksLikeFlushInlay": is_flush_multicolor,
        "detectedInlayDepthMm": detected_inlay_mm,
        "parts": parts_summary[:12],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Inspect a reference .3mf or .stl file.")
    parser.add_argument("--file", required=True, help="Path to .3mf or .stl file.")
    args = parser.parse_args()
    try:
        res = inspect_reference_model(Path(args.file).resolve())
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
