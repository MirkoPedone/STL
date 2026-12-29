#!/usr/bin/env python3
"""
Faithful 2D image/silhouette/logo -> 3D printable STL (+ optional STEP) engine
for STL Workbench.

Pipeline:
  1. Load raster image (JPG/PNG/WEBP), handle alpha over white, auto-detect polarity.
  2. Binarize via Otsu (or custom threshold), crop tightly, compute mm/px scale.
  3. Clean unprintable dust and optionally connect floating islands with minimal
     structural bridges (Prim's MST) so the printout is a single sturdy piece,
     OR add a solid contoured backing plate (relief mode).
  4. Trace smooth vector contours via `potrace` (if installed) with automatic
     fallback to `contourpy`/`matplotlib` marching squares + Chaikin smoothing.
  5. Build clean, validated Shapely polygons (exact exterior + hole hierarchy),
     extrude to exact target thickness in mm using build123d (OpenCASCADE B-Rep)
     for watertight STL + STEP export, and emit a build_manifest.json compatible
     with mesh_inspect.py and render_views.py.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage
from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.ops import nearest_points, unary_union


def sanitize_name(raw: str, default: str = "Silhouette") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw).strip()).strip("_")
    return cleaned or default


def otsu_threshold(gray: np.ndarray) -> int:
    hist, _ = np.histogram(gray.ravel(), bins=256, range=(0, 256))
    total = gray.size
    if total == 0:
        return 128
    sum_total = float(np.dot(np.arange(256), hist))
    sum_b = 0.0
    w_b = 0.0
    max_var = -1.0
    thresh = 128
    for t in range(256):
        w_b += hist[t]
        if w_b == 0:
            continue
        w_f = total - w_b
        if w_f == 0:
            break
        sum_b += t * hist[t]
        m_b = sum_b / w_b
        m_f = (sum_total - sum_b) / w_f
        var_between = w_b * w_f * (m_b - m_f) ** 2
        if var_between > max_var:
            max_var = var_between
            thresh = t
    return int(thresh)


def load_binary_mask(
    image_path: Path,
    threshold: int | None = None,
    invert: bool | None = None,
    max_dim_px: int = 1600,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Loads an image and returns a boolean mask where True = foreground solid."""
    img = Image.open(image_path)
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        gray_img = bg.convert("L")
    else:
        gray_img = img.convert("L")

    orig_w, orig_h = gray_img.size
    if max(orig_w, orig_h) > max_dim_px:
        scale = max_dim_px / float(max(orig_w, orig_h))
        gray_img = gray_img.resize(
            (max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))),
            Image.Resampling.LANCZOS,
        )

    gray = np.asarray(gray_img, dtype=np.uint8)
    t = otsu_threshold(gray) if threshold is None else int(np.clip(threshold, 1, 254))

    # Auto-detect background polarity from the 1-pixel border
    border = np.concatenate([gray[0, :], gray[-1, :], gray[:, 0], gray[:, -1]])
    border_is_dark = float(np.median(border)) < t
    if invert is None:
        # If border is light, foreground is dark (gray < t). If border is dark, foreground is light.
        mask = (gray > t) if border_is_dark else (gray < t)
    else:
        mask = (gray > t) if invert else (gray < t)

    # Crop tightly around foreground with 6px white margin for clean contour tracing
    ys, xs = np.where(mask)
    if len(xs) == 0 or len(ys) == 0:
        raise ValueError("Nessuna sagoma rilevata nell'immagine (maschera vuota dopo la binarizzazione).")

    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    cropped = mask[y0:y1, x0:x1]
    pad = 8
    padded = np.pad(cropped, ((pad, pad), (pad, pad)), mode="constant", constant_values=False)

    meta = {
        "origWidthPx": orig_w,
        "origHeightPx": orig_h,
        "croppedWidthPx": int(x1 - x0),
        "croppedHeightPx": int(y1 - y0),
        "thresholdUsed": t,
        "inverted": bool(border_is_dark if invert is None else invert),
    }
    return padded, meta


def trace_mask_potrace(mask: np.ndarray, mm_per_px: float, turdsize: int = 4) -> list[Polygon]:
    """Traces a boolean mask into Shapely Polygons via potrace SVG output."""
    potrace_bin = shutil.which("potrace")
    if not potrace_bin:
        return []

    from svgpathtools import parse_path

    h, w = mask.shape
    # potrace traces black pixels (0) on white (255) in PBM/PGM/BMP
    img_u8 = np.where(mask, 0, 255).astype(np.uint8)

    with tempfile.TemporaryDirectory() as tmpdir:
        bmp_path = Path(tmpdir) / "mask.bmp"
        svg_path = Path(tmpdir) / "mask.svg"
        Image.fromarray(img_u8, mode="L").save(bmp_path)

        cmd = [
            potrace_bin,
            str(bmp_path),
            "-s",  # SVG output
            "-t",
            str(max(1, turdsize)),  # suppress speckles up to N px
            "-a",
            "1.0",  # corner threshold
            "-O",
            "0.2",  # curve optimization tolerance
            "-o",
            str(svg_path),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        svg_text = svg_path.read_text(encoding="utf-8", errors="ignore")

    # Parse potrace <g transform="translate(0, H) scale(0.1,-0.1)">
    # potrace scales coordinates by 10x in SVG units with Y flipped.
    tx, ty, sx, sy = 0.0, float(h), 0.1, -0.1
    m_tr = re.search(
        r'translate\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)\s*scale\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)',
        svg_text,
    )
    if m_tr:
        tx, ty, sx, sy = (float(m_tr.group(i)) for i in range(1, 5))

    d_attrs = re.findall(r'<path[^>]*\bd="([^"]+)"', svg_text)
    all_rings: list[Polygon] = []

    for d_str in d_attrs:
        # Split compound SVG path into closed subpaths (each M ... Z)
        sub_d_list = re.findall(r'[Mm][^Mm]*', d_str)
        # Re-parse with svgpathtools on the full path to preserve relative coords accurately!
        full_path = parse_path(d_str)
        subpaths = full_path.continuous_subpaths()
        for sp in subpaths:
            pts: list[tuple[float, float]] = []
            for seg in sp:
                seg_len = seg.length()
                # Sample densely on curves, minimal on straight lines
                if seg.__class__.__name__ == "Line":
                    steps = 1
                else:
                    # ~0.35 mm chord target in mm space
                    len_mm = seg_len * abs(sx) * mm_per_px
                    steps = max(3, min(20, int(math.ceil(len_mm / 0.35))))
                for k in range(steps):
                    c = seg.point(k / steps)
                    px_x = tx + c.real * sx
                    px_y = ty + c.imag * sy
                    # Convert image coords (Y down) to CAD coords (Y up)
                    cad_x = px_x * mm_per_px
                    cad_y = (h - px_y) * mm_per_px
                    pts.append((cad_x, cad_y))
            if len(pts) >= 3:
                poly = Polygon(pts)
                if not poly.is_valid:
                    poly = poly.buffer(0)
                if isinstance(poly, Polygon) and poly.area > 1e-4:
                    all_rings.append(poly)
                elif isinstance(poly, MultiPolygon):
                    for g in poly.geoms:
                        if g.area > 1e-4:
                            all_rings.append(g)

    return _resolve_evenodd_polygons(all_rings)


def _chaikin_smooth(coords: list[tuple[float, float]], iterations: int = 1) -> list[tuple[float, float]]:
    pts = list(coords)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 4:
        return coords
    for _ in range(iterations):
        new_pts: list[tuple[float, float]] = []
        n = len(pts)
        for i in range(n):
            p0 = pts[i]
            p1 = pts[(i + 1) % n]
            q = (0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1])
            r = (0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1])
            new_pts.append(q)
            new_pts.append(r)
        pts = new_pts
    pts.append(pts[0])
    return pts


def trace_mask_fallback(mask: np.ndarray, mm_per_px: float) -> list[Polygon]:
    """Pure-Python fallback tracer using contourpy (bundled with matplotlib)."""
    import contourpy

    h, w = mask.shape
    # Slight Gaussian blur before 0.5-level marching squares removes stair-stepping
    smooth = ndimage.gaussian_filter(mask.astype(np.float32), sigma=0.7)
    cg = contourpy.contour_generator(z=smooth)
    lines = cg.lines(0.5)

    all_rings: list[Polygon] = []
    for arr in lines:
        if len(arr) < 4:
            continue
        pts = [(float(x) * mm_per_px, float(h - y) * mm_per_px) for x, y in arr]
        pts = _chaikin_smooth(pts, iterations=1)
        poly = Polygon(pts)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if isinstance(poly, Polygon) and poly.area > 1e-4:
            all_rings.append(poly)
        elif isinstance(poly, MultiPolygon):
            for g in poly.geoms:
                if g.area > 1e-4:
                    all_rings.append(g)

    return _resolve_evenodd_polygons(all_rings)


def _resolve_evenodd_polygons(rings: list[Polygon]) -> list[Polygon]:
    """Resolves nested outer/hole/island rings using even-odd parity."""
    if not rings:
        return []
    # Sort largest area first
    rings_sorted = sorted(rings, key=lambda p: p.area, reverse=True)
    # Build via symmetric difference (XOR) in order: outer -> hole -> island -> hole...
    # Using representative point containment depth is faster and cleaner than iterative XOR!
    n = len(rings_sorted)
    depths = [0] * n
    rep_pts = [p.representative_point() for p in rings_sorted]

    for i in range(n):
        pt = rep_pts[i]
        d = 0
        for j in range(i):
            if rings_sorted[j].contains(pt):
                d += 1
        depths[i] = d

    result_geom = None
    # Group by parity: even depths are solids, odd depths are holes
    max_depth = max(depths)
    for d in range(max_depth + 1):
        layer = [rings_sorted[i] for i in range(n) if depths[i] == d]
        if not layer:
            continue
        layer_union = unary_union(layer)
        if d % 2 == 0:
            result_geom = layer_union if result_geom is None else result_geom.union(layer_union)
        else:
            if result_geom is not None:
                result_geom = result_geom.difference(layer_union)

    if result_geom is None or result_geom.is_empty:
        return []
    if isinstance(result_geom, Polygon):
        return [result_geom]
    if isinstance(result_geom, MultiPolygon):
        return list(result_geom.geoms)
    return [g for g in getattr(result_geom, "geoms", []) if isinstance(g, Polygon) and g.area > 1e-4]


def clean_and_connect_polygons(
    polys: list[Polygon],
    mode: str = "connected",
    min_island_area_mm2: float = 2.5,
    min_hole_area_mm2: float = 0.6,
    bridge_width_mm: float = 1.2,
    simplify_tol_mm: float = 0.08,
    min_wall_mm: float = 0.0,
) -> tuple[list[Polygon], dict[str, Any]]:
    """
    Cleans tiny unprintable speckles/holes, optionally thickens ultra-thin features,
    and connects floating islands to the main body with minimal bridges in 'connected' mode.
    """
    if not polys:
        raise ValueError("Nessun poligono estratto dall'immagine.")

    geom = unary_union(polys)
    if min_wall_mm > 0.0:
        # Gentle morphological closing/widening if requested for ultra-thin artwork
        half = min_wall_mm * 0.25
        geom = geom.buffer(half, join_style=2).buffer(-half * 0.5, join_style=2)

    geom = geom.buffer(0)
    if simplify_tol_mm > 0:
        geom = geom.simplify(simplify_tol_mm, preserve_topology=True)

    # Extract individual polygons
    raw_polys: list[Polygon] = []
    if isinstance(geom, Polygon):
        raw_polys = [geom]
    elif isinstance(geom, MultiPolygon):
        raw_polys = list(geom.geoms)
    else:
        raw_polys = [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]

    # Sort largest first
    raw_polys = sorted([p for p in raw_polys if p.area > 1e-3], key=lambda p: p.area, reverse=True)
    if not raw_polys:
        raise ValueError("Geometria vuota dopo la pulizia.")

    # Filter out micro-holes that would clog an FDM nozzle
    def filter_holes(p: Polygon) -> Polygon:
        kept_holes = [
            ring for ring in p.interiors if Polygon(ring).area >= min_hole_area_mm2
        ]
        cleaned = Polygon(p.exterior, kept_holes)
        return cleaned if cleaned.is_valid else cleaned.buffer(0)

    filtered: list[Polygon] = []
    dropped_specks = 0
    for idx, p in enumerate(raw_polys):
        if idx > 0 and p.area < min_island_area_mm2:
            dropped_specks += 1
            continue
        fp = filter_holes(p)
        if isinstance(fp, Polygon) and fp.area > 1e-3:
            filtered.append(fp)
        elif isinstance(fp, MultiPolygon):
            for g in fp.geoms:
                if g.area >= (0.0 if idx == 0 else min_island_area_mm2):
                    filtered.append(g)

    bridges_added = 0
    if mode == "connected" and len(filtered) > 1:
        # Prim's MST: iteratively connect the closest remaining island to the main connected component
        main_geom = filtered[0]
        remaining = list(filtered[1:])
        half_w = max(0.45, bridge_width_mm / 2.0)

        while remaining:
            best_idx = 0
            best_dist = float("inf")
            best_pts = None
            for i, isl in enumerate(remaining):
                d = main_geom.distance(isl)
                if d < best_dist:
                    best_dist = d
                    best_idx = i
                    best_pts = nearest_points(main_geom, isl)

            island = remaining.pop(best_idx)
            if best_pts is not None and best_dist > 0.0:
                p1, p2 = best_pts
                # Extend bridge slightly into both solids so union is guaranteed watertight
                dx = p2.x - p1.x
                dy = p2.y - p1.y
                length = math.hypot(dx, dy)
                if length > 1e-6:
                    ux, uy = dx / length, dy / length
                    ext = min(0.6, half_w)
                    seg = LineString(
                        [(p1.x - ux * ext, p1.y - uy * ext), (p2.x + ux * ext, p2.y + uy * ext)]
                    )
                    bridge = seg.buffer(half_w, cap_style=2)  # flat caps
                    main_geom = unary_union([main_geom, island, bridge])
                    bridges_added += 1
                else:
                    main_geom = unary_union([main_geom, island])
            else:
                main_geom = unary_union([main_geom, island])

        main_geom = main_geom.buffer(0)
        if isinstance(main_geom, Polygon):
            filtered = [filter_holes(main_geom)]
        elif isinstance(main_geom, MultiPolygon):
            filtered = [filter_holes(g) for g in main_geom.geoms if g.area > 1e-3]

    # Final cleanup pass
    final_polys: list[Polygon] = []
    for p in filtered:
        if simplify_tol_mm > 0:
            p = p.simplify(simplify_tol_mm * 0.75, preserve_topology=True)
        if not p.is_valid:
            p = p.buffer(0)
        if isinstance(p, Polygon) and p.area > 1e-3:
            final_polys.append(p)
        elif isinstance(p, MultiPolygon):
            final_polys.extend([g for g in p.geoms if g.area > 1e-3])

    stats = {
        "rawPolygons": len(raw_polys),
        "droppedSpecks": dropped_specks,
        "bridgesAdded": bridges_added,
        "finalPolygons": len(final_polys),
    }
    return final_polys, stats


def shapely_polygons_to_b3d_solid(polys: list[Polygon], thickness_mm: float, z_offset: float = 0.0) -> Any:
    """Extrudes a list of Shapely Polygons into a build123d Compound/Solid at Z=[z_offset, z_offset+thickness_mm]."""
    from build123d import Compound, Face, Location, Vector, Wire, extrude

    solids = []
    for poly in polys:
        ext_coords = list(poly.exterior.coords)
        if len(ext_coords) < 4:
            continue
        outer_pts = [Vector(float(x), float(y), 0.0) for x, y in ext_coords[:-1]]
        outer_wire = Wire.make_polygon(outer_pts, close=True)

        inner_wires = []
        for interior in poly.interiors:
            icoords = list(interior.coords)
            if len(icoords) < 4:
                continue
            ipts = [Vector(float(x), float(y), 0.0) for x, y in icoords[:-1]]
            try:
                iw = Wire.make_polygon(ipts, close=True)
                inner_wires.append(iw)
            except Exception:
                continue

        face = Face(outer_wire, inner_wires) if inner_wires else Face(outer_wire)
        if not face.is_valid:
            # Fallback without problematic inner wires if OCCT rejects a degenerate hole
            face = Face(outer_wire)
        solid = extrude(face, amount=float(thickness_mm))
        if abs(z_offset) > 1e-6:
            solid = solid.moved(Location((0.0, 0.0, float(z_offset))))
        solids.append(solid)

    if not solids:
        raise ValueError("Impossibile estrudere i poligoni in un solido 3D valido.")
    return solids[0] if len(solids) == 1 else Compound(children=solids)


def convert_image_to_3d(
    image_path: Path,
    out_dir: Path,
    part_name: str = "Silhouette",
    target_width_mm: float = 160.0,
    target_height_mm: float | None = None,
    thickness_mm: float = 2.0,
    mode: str = "connected",
    base_thickness_mm: float = 0.8,
    base_margin_mm: float = 1.5,
    bridge_width_mm: float = 1.2,
    min_island_area_mm2: float = 2.5,
    min_hole_area_mm2: float = 0.6,
    threshold: int | None = None,
    invert: bool | None = None,
    export_step_file: bool = True,
) -> dict[str, Any]:
    from build123d import Compound, Location, export_step, export_stl

    out_dir.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_name(part_name, "Silhouette")

    mask, img_meta = load_binary_mask(image_path, threshold=threshold, invert=invert)
    crop_w = img_meta["croppedWidthPx"]
    crop_h = img_meta["croppedHeightPx"]

    if target_height_mm is not None and target_height_mm > 0:
        mm_per_px = float(target_height_mm) / float(crop_h)
        if target_width_mm > 0 and crop_w * mm_per_px > target_width_mm:
            mm_per_px = float(target_width_mm) / float(crop_w)
    else:
        mm_per_px = float(target_width_mm) / float(crop_w)

    # Trace contours (potrace primary, contourpy fallback)
    tracer_used = "potrace"
    polys = trace_mask_potrace(mask, mm_per_px=mm_per_px)
    if not polys:
        tracer_used = "contourpy"
        polys = trace_mask_fallback(mask, mm_per_px=mm_per_px)

    if not polys:
        raise ValueError("Impossibile estrarre contorni vettoriali dall'immagine fornita.")

    # Clean and connect islands
    clean_mode = "raw" if mode == "relief" else mode
    cleaned_polys, clean_stats = clean_and_connect_polygons(
        polys,
        mode=clean_mode,
        min_island_area_mm2=min_island_area_mm2 if mode != "relief" else 0.8,
        min_hole_area_mm2=min_hole_area_mm2,
        bridge_width_mm=bridge_width_mm,
    )

    if mode == "relief":
        base_h = min(max(0.4, float(base_thickness_mm)), max(0.4, float(thickness_mm) - 0.4))
        relief_h = max(0.4, float(thickness_mm) - base_h)
        # Contoured backing plate covering the outer silhouette + small margin
        outer_union = unary_union([Polygon(p.exterior) for p in cleaned_polys])
        base_geom = outer_union.buffer(float(base_margin_mm), join_style=1).simplify(0.12, preserve_topology=True)
        base_polys = (
            [base_geom]
            if isinstance(base_geom, Polygon)
            else [g for g in getattr(base_geom, "geoms", []) if isinstance(g, Polygon)]
        )
        base_solid = shapely_polygons_to_b3d_solid(base_polys, thickness_mm=base_h, z_offset=0.0)
        relief_solid = shapely_polygons_to_b3d_solid(cleaned_polys, thickness_mm=relief_h, z_offset=base_h)
        raw_shape = Compound(children=[base_solid, relief_solid])
    else:
        raw_shape = shapely_polygons_to_b3d_solid(cleaned_polys, thickness_mm=float(thickness_mm), z_offset=0.0)

    # Center on X=0, Y=0 and sit flush on Z=0
    bb = raw_shape.bounding_box()
    cx = (bb.min.X + bb.max.X) / 2.0
    cy = (bb.min.Y + bb.max.Y) / 2.0
    min_z = bb.min.Z
    aligned = raw_shape.moved(Location((-cx, -cy, -min_z)))
    bb2 = aligned.bounding_box()

    width_mm = round(float(bb2.max.X - bb2.min.X), 2)
    depth_mm = round(float(bb2.max.Y - bb2.min.Y), 2)
    height_mm = round(float(bb2.max.Z - bb2.min.Z), 2)
    vol_mm3 = float(getattr(aligned, "volume", 0.0) or 0.0)

    stl_name = f"{safe_name}.stl"
    step_name = f"{safe_name}.step"
    stl_path = out_dir / stl_name
    step_path = out_dir / step_name
    combined_stl_path = out_dir / "assembly_plate.stl"
    combined_step_path = out_dir / "assembly_plate.step"

    export_stl(aligned, str(stl_path), tolerance=0.05, angular_tolerance=0.15)
    shutil.copyfile(stl_path, combined_stl_path)

    if export_step_file:
        export_step(aligned, str(step_path))
        shutil.copyfile(step_path, combined_step_path)

    raw_valid = getattr(aligned, "is_valid", True)
    is_valid = bool(raw_valid()) if callable(raw_valid) else bool(raw_valid)
    faces_count = len(aligned.faces()) if hasattr(aligned, "faces") else 0
    solids_count = len(aligned.solids()) if hasattr(aligned, "solids") else 1

    part_meta = {
        "name": safe_name,
        "stlFile": stl_name,
        "stepFile": step_name if export_step_file else "",
        "stlPath": str(stl_path),
        "stepPath": str(step_path) if export_step_file else "",
        "widthMm": width_mm,
        "depthMm": depth_mm,
        "heightMm": height_mm,
        "minZ": round(float(bb2.min.Z), 3),
        "maxZ": round(float(bb2.max.Z), 3),
        "volumeCm3": round(vol_mm3 / 1000.0, 2),
        "facesCount": faces_count,
        "solidsCount": solids_count,
        "isValidBrep": is_valid,
        "plateOffsetY": 0.0,
    }

    manifest = {
        "ok": True,
        "engine": f"image_to_stl ({tracer_used} + build123d)",
        "partCount": 1,
        "parts": [part_meta],
        "combined": {
            "stlFile": "assembly_plate.stl",
            "stepFile": "assembly_plate.step" if export_step_file else "",
            "stlPath": str(combined_stl_path),
            "stepPath": str(combined_step_path) if export_step_file else "",
            "widthMm": width_mm,
            "depthMm": depth_mm,
            "heightMm": height_mm,
        },
        "traceStats": {
            "tracer": tracer_used,
            "mode": mode,
            "imageMeta": img_meta,
            "cleanStats": clean_stats,
        },
    }

    manifest_path = out_dir / "build_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Trace a 2D image/silhouette into a 3D printable STL + STEP.")
    parser.add_argument("--image", required=True, help="Path to source image (PNG/JPG/WEBP).")
    parser.add_argument("--out-dir", required=True, help="Output directory for STL, STEP, and manifest.")
    parser.add_argument("--name", default="Silhouette", help="Part name.")
    parser.add_argument("--width-mm", type=float, default=160.0, help="Target width (X) in mm.")
    parser.add_argument("--height-mm", type=float, default=None, help="Optional max depth/height (Y) in mm.")
    parser.add_argument("--thickness-mm", type=float, default=2.0, help="Total extrusion thickness (Z) in mm.")
    parser.add_argument(
        "--mode",
        choices=["connected", "relief", "raw"],
        default="connected",
        help="connected=single-piece stencil with auto bridges, relief=contoured backing plate + raised art, raw=as-is.",
    )
    parser.add_argument("--base-thickness-mm", type=float, default=0.8, help="Backing plate thickness in relief mode.")
    parser.add_argument("--base-margin-mm", type=float, default=1.5, help="Backing plate margin in relief mode.")
    parser.add_argument("--bridge-width-mm", type=float, default=1.2, help="Bridge width for floating islands in connected mode.")
    parser.add_argument("--min-island-area-mm2", type=float, default=2.5, help="Minimum secondary island area to keep.")
    parser.add_argument("--min-hole-area-mm2", type=float, default=0.6, help="Minimum hole area to keep.")
    parser.add_argument("--threshold", type=int, default=None, help="Optional manual threshold (1-254).")
    parser.add_argument("--invert", action="store_true", help="Force invert foreground/background.")
    parser.add_argument("--no-invert", action="store_true", help="Force non-inverted dark-on-light.")
    parser.add_argument("--no-step", action="store_true", help="Skip STEP export for faster execution.")
    args = parser.parse_args()

    invert_opt: bool | None = None
    if args.invert:
        invert_opt = True
    elif args.no_invert:
        invert_opt = False

    try:
        manifest = convert_image_to_3d(
            image_path=Path(args.image).resolve(),
            out_dir=Path(args.out_dir).resolve(),
            part_name=args.name,
            target_width_mm=args.width_mm,
            target_height_mm=args.height_mm,
            thickness_mm=args.thickness_mm,
            mode=args.mode,
            base_thickness_mm=args.base_thickness_mm,
            base_margin_mm=args.base_margin_mm,
            bridge_width_mm=args.bridge_width_mm,
            min_island_area_mm2=args.min_island_area_mm2,
            min_hole_area_mm2=args.min_hole_area_mm2,
            threshold=args.threshold,
            invert=invert_opt,
            export_step_file=not args.no_step,
        )
        print(json.dumps(manifest, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
