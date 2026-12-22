#!/usr/bin/env python3
"""
Safe build123d (OpenCASCADE B-Rep) execution engine for STL Workbench v2.
Executes a generated Python script defining `build_parts()` (returning a dict of named
build123d Part/Compound/Solid objects, or a single shape), aligns every part to Z=0,
exports per-part .stl and .step plus a combined print-plate assembly, and outputs JSON metrology.
"""

from __future__ import annotations

import argparse
import ast
import json
import math
import re
import traceback
from pathlib import Path
from typing import Any

FORBIDDEN_IMPORTS = {
    "os",
    "sys",
    "subprocess",
    "shutil",
    "socket",
    "urllib",
    "http",
    "requests",
    "ftplib",
    "ctypes",
    "pathlib",
    "importlib",
    "builtins",
    "pickle",
    "marshal",
    "tempfile",
    "glob",
    "signal",
    "multiprocessing",
    "threading",
    "webbrowser",
}

FORBIDDEN_CALLS = {
    "eval",
    "exec",
    "compile",
    "open",
    "__import__",
    "input",
    "breakpoint",
    "globals",
    "locals",
    "vars",
    "getattr",
    "setattr",
    "delattr",
}


def _is_build_part_with(node: ast.With) -> bool:
    for item in node.items:
        expr = item.context_expr
        if isinstance(expr, ast.Call):
            fn = expr.func
            if isinstance(fn, ast.Name) and fn.id == "BuildPart":
                return True
            if isinstance(fn, ast.Attribute) and fn.attr == "BuildPart":
                return True
    return False


def _find_nested_build_part(node: ast.AST, inside_build_part: bool, errors: list[str]) -> None:
    is_bp = isinstance(node, ast.With) and _is_build_part_with(node)
    if is_bp and inside_build_part:
        errors.append(
            f"Errore build123d alla riga {getattr(node, 'lineno', '?')}: hai annidato `with BuildPart()` dentro un altro `with BuildPart()`! "
            "In build123d un BuildPart annidato viene fuso automaticamente all'origine (0,0,0) dentro il genitore creando un blocco fantasma al centro. "
            "Sposta il secondo `with BuildPart()` FUORI dal primo (al livello radice di build_parts()), poi aggiungi `.part` con `add(...)`!"
        )
    next_inside = inside_build_part or is_bp
    for child in ast.iter_child_nodes(node):
        _find_nested_build_part(child, next_inside, errors)


def check_script_safety(source: str) -> list[str]:
    errors: list[str] = []
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return [f"SyntaxError alla riga {exc.lineno}: {exc.msg}"]

    _find_nested_build_part(tree, False, errors)

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root in FORBIDDEN_IMPORTS:
                    errors.append(f"Import non consentito: '{alias.name}'")
        elif isinstance(node, ast.ImportFrom):
            if node.module:
                root = node.module.split(".")[0]
                if root in FORBIDDEN_IMPORTS:
                    errors.append(f"Import non consentito: 'from {node.module} import ...'")
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in FORBIDDEN_CALLS:
                errors.append(f"Chiamata non consentita: '{node.func.id}()'")
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith("__") and node.attr.endswith("__"):
                if node.attr not in {"__init__", "__name__"}:
                    errors.append(f"Accesso dunder non consentito: '.{node.attr}'")
    return errors


def sanitize_name(raw: str, idx: int) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw).strip()).strip("_")
    return cleaned or f"Parte_{idx + 1}"


def unwrap_shape(obj: Any) -> Any:
    """Extracts the underlying build123d Shape from BuildPart/BuildSketch/Part/Compound/Solid."""
    if obj is None:
        return None
    if hasattr(obj, "part") and obj.part is not None:
        return obj.part
    if hasattr(obj, "wrapped"):
        return obj
    return None


def align_part_to_plate(shape: Any) -> tuple[Any, dict[str, float]]:
    """Centers shape on X=0, Y=0 and rests its bottom flush on Z=0."""
    from build123d import Location

    bb = shape.bounding_box()
    cx = (bb.min.X + bb.max.X) / 2.0
    cy = (bb.min.Y + bb.max.Y) / 2.0
    min_z = bb.min.Z

    moved = shape.moved(Location((-cx, -cy, -min_z)))
    bb2 = moved.bounding_box()
    dims = {
        "widthMm": round(float(bb2.max.X - bb2.min.X), 3),
        "depthMm": round(float(bb2.max.Y - bb2.min.Y), 3),
        "heightMm": round(float(bb2.max.Z - bb2.min.Z), 3),
        "minZ": round(float(bb2.min.Z), 3),
        "maxZ": round(float(bb2.max.Z), 3),
    }
    return moved, dims


def extract_named_shapes(raw: Any) -> list[tuple[str, Any]]:
    result: list[tuple[str, Any]] = []
    if raw is None:
        return result

    if isinstance(raw, dict):
        for idx, (k, v) in enumerate(raw.items()):
            shape = unwrap_shape(v)
            if shape is not None:
                result.append((sanitize_name(str(k), idx), shape))
        return result

    if isinstance(raw, (list, tuple)):
        for idx, item in enumerate(raw):
            if isinstance(item, (list, tuple)) and len(item) == 2 and isinstance(item[0], str):
                shape = unwrap_shape(item[1])
                if shape is not None:
                    result.append((sanitize_name(item[0], idx), shape))
            elif isinstance(item, dict) and "solid" in item:
                shape = unwrap_shape(item["solid"])
                if shape is not None:
                    result.append((sanitize_name(str(item.get("name", f"Parte_{idx+1}")), idx), shape))
            else:
                shape = unwrap_shape(item)
                if shape is not None:
                    result.append((f"Parte_{idx + 1}", shape))
        return result

    single = unwrap_shape(raw)
    if single is not None:
        result.append(("Modello", single))
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Execute build123d script and export STL + STEP.")
    parser.add_argument("--script", required=True, help="Path to Python build123d script.")
    parser.add_argument("--out-dir", required=True, help="Output directory for STL, STEP, and manifest.")
    parser.add_argument("--gap-mm", type=float, default=15.0, help="Spacing between parts on combined plate.")
    args = parser.parse_args()

    script_path = Path(args.script).resolve()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    source = script_path.read_text(encoding="utf-8")
    safety_errors = check_script_safety(source)
    if safety_errors:
        print(json.dumps({"ok": False, "error": "; ".join(safety_errors)}, ensure_ascii=False))
        return 1

    try:
        import build123d as b3d
        from build123d import Compound, Location, export_step, export_stl
    except Exception as exc:
        print(
            json.dumps(
                {"ok": False, "error": f"Impossibile importare build123d: {exc}"},
                ensure_ascii=False,
            )
        )
        return 1

    namespace: dict[str, Any] = {
        "__name__": "__cad_script__",
        "math": math,
        "b3d": b3d,
    }
    # Pre-expose all public build123d symbols for convenience
    for sym in getattr(b3d, "__all__", []):
        namespace[sym] = getattr(b3d, sym)

    try:
        exec(compile(source, str(script_path), "exec"), namespace)
        if "build_parts" in namespace and callable(namespace["build_parts"]):
            raw_output = namespace["build_parts"]()
        elif "build_model" in namespace and callable(namespace["build_model"]):
            raw_output = namespace["build_model"]()
        elif "parts" in namespace:
            raw_output = namespace["parts"]
        elif "result" in namespace:
            raw_output = namespace["result"]
        else:
            raise ValueError(
                "Lo script deve definire `def build_parts():` che restituisce un dict `{ 'NomeParte': shape }` o un solido build123d."
            )
    except Exception as exc:
        tb = traceback.format_exc(limit=8)
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": f"{type(exc).__name__}: {exc}",
                    "traceback": tb,
                },
                ensure_ascii=False,
            )
        )
        return 1

    named_shapes = extract_named_shapes(raw_output)
    if not named_shapes:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": "build_parts() non ha restituito alcun solido build123d valido.",
                },
                ensure_ascii=False,
            )
        )
        return 1

    parts_meta: list[dict[str, Any]] = []
    aligned_shapes: list[tuple[str, Any, dict[str, float]]] = []

    for idx, (name, raw_shape) in enumerate(named_shapes):
        try:
            aligned, dims = align_part_to_plate(raw_shape)
        except Exception as exc:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": f"Errore durante l'allineamento della parte '{name}': {exc}",
                    },
                    ensure_ascii=False,
                )
            )
            return 1

        vol_mm3 = float(getattr(aligned, "volume", 0.0) or 0.0)
        if vol_mm3 <= 1e-4:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": f"La parte '{name}' ha volume nullo o non valido ({vol_mm3:.4f} mm³).",
                    },
                    ensure_ascii=False,
                )
            )
            return 1

        stl_name = f"{name}.stl"
        step_name = f"{name}.step"
        stl_path = out_dir / stl_name
        step_path = out_dir / step_name

        # Linear tolerance 0.05 mm & angular tolerance 0.1 rad produces crisp smooth curves with clean triangle count
        export_stl(aligned, str(stl_path), tolerance=0.05, angular_tolerance=0.1)
        export_step(aligned, str(step_path))

        raw_valid = getattr(aligned, "is_valid", True)
        is_valid = bool(raw_valid()) if callable(raw_valid) else bool(raw_valid)
        faces_count = len(aligned.faces()) if hasattr(aligned, "faces") else 0
        solids_count = len(aligned.solids()) if hasattr(aligned, "solids") else 1

        aligned_shapes.append((name, aligned, dims))
        parts_meta.append(
            {
                "name": name,
                "stlFile": stl_name,
                "stepFile": step_name,
                "stlPath": str(stl_path),
                "stepPath": str(step_path),
                "widthMm": dims["widthMm"],
                "depthMm": dims["depthMm"],
                "heightMm": dims["heightMm"],
                "minZ": dims["minZ"],
                "maxZ": dims["maxZ"],
                "volumeCm3": round(vol_mm3 / 1000.0, 2),
                "facesCount": faces_count,
                "solidsCount": solids_count,
                "isValidBrep": is_valid,
            }
        )

    # Side-by-side layout along Y on Z=0 for combined print plate STL + STEP
    plate_shapes = []
    if len(aligned_shapes) == 1:
        plate_shapes = [aligned_shapes[0][1]]
        parts_meta[0]["plateOffsetY"] = 0.0
    else:
        gap = args.gap_mm
        total_depth = sum(d["depthMm"] for _, _, d in aligned_shapes) + gap * (len(aligned_shapes) - 1)
        cursor_y = -total_depth / 2.0
        for idx, (name, shp, dims) in enumerate(aligned_shapes):
            center_y = cursor_y + dims["depthMm"] / 2.0
            plate_shapes.append(shp.moved(Location((0.0, center_y, 0.0))))
            parts_meta[idx]["plateOffsetY"] = round(center_y, 3)
            cursor_y += dims["depthMm"] + gap

    combined = plate_shapes[0] if len(plate_shapes) == 1 else Compound(children=plate_shapes)
    combined_stl_path = out_dir / "assembly_plate.stl"
    combined_step_path = out_dir / "assembly_plate.step"
    export_stl(combined, str(combined_stl_path), tolerance=0.05, angular_tolerance=0.1)
    export_step(combined, str(combined_step_path))

    cb_bb = combined.bounding_box()
    manifest = {
        "ok": True,
        "engine": "build123d",
        "partCount": len(parts_meta),
        "parts": parts_meta,
        "combined": {
            "stlFile": "assembly_plate.stl",
            "stepFile": "assembly_plate.step",
            "stlPath": str(combined_stl_path),
            "stepPath": str(combined_step_path),
            "widthMm": round(float(cb_bb.max.X - cb_bb.min.X), 2),
            "depthMm": round(float(cb_bb.max.Y - cb_bb.min.Y), 2),
            "heightMm": round(float(cb_bb.max.Z - cb_bb.min.Z), 2),
        },
    }

    manifest_path = out_dir / "build_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
