#!/usr/bin/env python3
"""
Faithful 2D image/silhouette/logo/lineart -> 3D printable STL (+ STEP) engine
for STL Workbench.

Supports:
  - High-contrast B&W silhouettes/stencils (Otsu thresholding + potrace)
  - Colored / pastel / anime illustrations (automatic adaptive lineart extraction)
  - Single-piece connected cutouts (Prim's MST micro-bridges)
  - Contoured relief plaques (mode=relief, base_shape=contour)
  - Bookmarks / keychains / plaques (base_shape=rect, rounded corners, optional border & hole)
  - Double-sided bookmarks / medallions (--back-image with two_halves or deboss_back)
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
from shapely.affinity import scale as shp_scale
from shapely.affinity import translate as shp_translate
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient as shp_orient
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
    art_style: str = "auto",
    detail_level: str = "normal",
    max_dim_px: int = 1600,
) -> tuple[np.ndarray, dict[str, Any]]:
    """
    Loads an image and returns a boolean mask where True = foreground solid.
    In art_style='auto', automatically chooses 'lineart' for colored/pastel
    illustrations and 'silhouette' for high-contrast B&W graphics.
    """
    img = Image.open(image_path)
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        rgb_img = bg.convert("RGB")
    else:
        rgb_img = img.convert("RGB")

    orig_w, orig_h = rgb_img.size
    if max(orig_w, orig_h) > max_dim_px:
        scale = max_dim_px / float(max(orig_w, orig_h))
        rgb_img = rgb_img.resize(
            (max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))),
            Image.Resampling.LANCZOS,
        )

    rgb = np.asarray(rgb_img, dtype=np.uint8)
    gray = np.asarray(rgb_img.convert("L"), dtype=np.uint8)
    h, w = gray.shape

    # Determine whether this is a color/pastel illustration or a high-contrast B&W silhouette
    sat = rgb.max(axis=2).astype(np.int16) - rgb.min(axis=2).astype(np.int16)
    color_frac = float((sat > 24).mean())
    non_white = gray < 238
    midtone_frac = (
        float(((gray > 65) & (gray < 215)).sum()) / float(max(1, int(non_white.sum())))
    )

    resolved_style = art_style
    if art_style == "auto":
        if threshold is not None:
            resolved_style = "silhouette"
        elif color_frac > 0.04 or midtone_frac > 0.35:
            resolved_style = "lineart"
        else:
            resolved_style = "silhouette"

    t = otsu_threshold(gray) if threshold is None else int(np.clip(threshold, 1, 254))
    border = np.concatenate([gray[0, :], gray[-1, :], gray[:, 0], gray[:, -1]])
    border_is_dark = float(np.median(border)) < t

    if resolved_style == "lineart":
        # Adaptive local contrast extraction: captures crisp outlines across pastel/color/scenic images
        gray_f = gray.astype(np.float32)
        if detail_level == "simplified":
            # Pre-smooth textures (foliage, clouds, shading) for clean 0.4 mm FDM nozzle printing
            gray_f = ndimage.gaussian_filter(gray_f, sigma=max(1.8, min(h, w) * 0.0025))
            sigma = max(6.0, min(h, w) * 0.014)
            local_bg = ndimage.gaussian_filter(gray_f, sigma=sigma)
            diff = local_bg - gray_f
            mask = ((diff > 18.0) & (gray_f < 225)) | (gray_f < 85)
            mask = ndimage.binary_opening(mask, iterations=2)
            mask = ndimage.binary_closing(mask, iterations=1)
            dil_iters = 3 if max(h, w) >= 900 else 2
            mask = ndimage.binary_dilation(mask, iterations=dil_iters)
        else:
            sigma = max(4.0, min(h, w) * 0.0085)
            local_bg = ndimage.gaussian_filter(gray_f, sigma=sigma)
            diff = local_bg - gray_f
            mask = ((diff > 13.0) & (gray < 240)) | (gray < 105)
            mask = ndimage.binary_opening(mask, iterations=1)
            dil_iters = 2 if max(h, w) >= 900 else 1
            mask = ndimage.binary_dilation(mask, iterations=dil_iters)
        used_invert = False
    else:
        if invert is None:
            mask = (gray > t) if border_is_dark else (gray < t)
            used_invert = bool(border_is_dark)
        else:
            mask = (gray > t) if invert else (gray < t)
            used_invert = bool(invert)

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
        "inverted": used_invert,
        "artStyleUsed": resolved_style,
        "colorFraction": round(color_frac, 3),
    }
    return padded, meta


def trace_mask_potrace(mask: np.ndarray, mm_per_px: float, turdsize: int = 4) -> list[Polygon]:
    """Traces a boolean mask into Shapely Polygons via potrace SVG output."""
    potrace_bin = shutil.which("potrace")
    if not potrace_bin:
        return []

    from svgpathtools import parse_path

    h, w = mask.shape
    img_u8 = np.where(mask, 0, 255).astype(np.uint8)

    with tempfile.TemporaryDirectory() as tmpdir:
        bmp_path = Path(tmpdir) / "mask.bmp"
        svg_path = Path(tmpdir) / "mask.svg"
        Image.fromarray(img_u8, mode="L").save(bmp_path)

        cmd = [
            potrace_bin,
            str(bmp_path),
            "-s",
            "-t",
            str(max(1, turdsize)),
            "-a",
            "1.0",
            "-O",
            "0.2",
            "-o",
            str(svg_path),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        svg_text = svg_path.read_text(encoding="utf-8", errors="ignore")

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
        full_path = parse_path(d_str)
        subpaths = full_path.continuous_subpaths()
        for sp in subpaths:
            pts: list[tuple[float, float]] = []
            for seg in sp:
                seg_len = seg.length()
                if seg.__class__.__name__ == "Line":
                    steps = 1
                else:
                    len_mm = seg_len * abs(sx) * mm_per_px
                    steps = max(3, min(16, int(math.ceil(len_mm / 0.4))))
                for k in range(steps):
                    c = seg.point(k / steps)
                    px_x = tx + c.real * sx
                    px_y = ty + c.imag * sy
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
    if not rings:
        return []
    rings_sorted = sorted(rings, key=lambda p: p.area, reverse=True)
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


def _extract_polys(geom: Any, min_area: float = 1e-3) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom] if geom.area >= min_area else []
    if isinstance(geom, MultiPolygon):
        return [g for g in geom.geoms if g.area >= min_area]
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon) and g.area >= min_area]


def clean_and_connect_polygons(
    polys: list[Polygon],
    mode: str = "connected",
    min_island_area_mm2: float = 2.5,
    min_hole_area_mm2: float = 0.5,
    bridge_width_mm: float = 1.2,
    simplify_tol_mm: float = 0.08,
) -> tuple[list[Polygon], dict[str, Any]]:
    if not polys:
        raise ValueError("Nessun poligono estratto dall'immagine.")

    geom = unary_union(polys).buffer(0)
    if simplify_tol_mm > 0:
        geom = geom.simplify(simplify_tol_mm, preserve_topology=True)

    raw_polys = sorted(_extract_polys(geom, 1e-3), key=lambda p: p.area, reverse=True)
    if not raw_polys:
        raise ValueError("Geometria vuota dopo la pulizia.")

    def filter_holes(p: Polygon) -> Polygon:
        kept_holes = [ring for ring in p.interiors if Polygon(ring).area >= min_hole_area_mm2]
        cleaned = Polygon(p.exterior, kept_holes)
        return cleaned if cleaned.is_valid else cleaned.buffer(0)

    filtered: list[Polygon] = []
    dropped_specks = 0
    for idx, p in enumerate(raw_polys):
        if idx > 0 and p.area < min_island_area_mm2:
            dropped_specks += 1
            continue
        fp = filter_holes(p)
        for g in _extract_polys(fp, 1e-3):
            if idx == 0 or g.area >= min_island_area_mm2:
                filtered.append(g)

    bridges_added = 0
    if mode == "connected" and len(filtered) > 1:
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
                dx = p2.x - p1.x
                dy = p2.y - p1.y
                length = math.hypot(dx, dy)
                if length > 1e-6:
                    ux, uy = dx / length, dy / length
                    ext = min(0.6, half_w)
                    seg = LineString(
                        [(p1.x - ux * ext, p1.y - uy * ext), (p2.x + ux * ext, p2.y + uy * ext)]
                    )
                    bridge = seg.buffer(half_w, cap_style=2)
                    main_geom = unary_union([main_geom, island, bridge])
                    bridges_added += 1
                else:
                    main_geom = unary_union([main_geom, island])
            else:
                main_geom = unary_union([main_geom, island])

        main_geom = main_geom.buffer(0)
        filtered = [filter_holes(g) for g in _extract_polys(main_geom, 1e-3)]

    final_polys: list[Polygon] = []
    for p in filtered:
        if simplify_tol_mm > 0:
            p = p.simplify(simplify_tol_mm * 0.75, preserve_topology=True)
        if not p.is_valid:
            p = p.buffer(0)
        final_polys.extend(_extract_polys(p, 1e-3))

    stats = {
        "rawPolygons": len(raw_polys),
        "droppedSpecks": dropped_specks,
        "bridgesAdded": bridges_added,
        "finalPolygons": len(final_polys),
    }
    return final_polys, stats


def trace_image_to_centered_polygons(
    image_path: Path,
    fit_width_mm: float,
    fit_height_mm: float | None,
    mode: str,
    art_style: str = "auto",
    detail_level: str = "normal",
    min_island_area_mm2: float = 2.5,
    min_hole_area_mm2: float = 0.4,
    bridge_width_mm: float = 1.2,
    threshold: int | None = None,
    invert: bool | None = None,
    mirror_x: bool = False,
) -> tuple[list[Polygon], dict[str, Any]]:
    """Traces an image, fits it inside (fit_width_mm x fit_height_mm), centers on (0,0)."""
    mask, img_meta = load_binary_mask(
        image_path,
        threshold=threshold,
        invert=invert,
        art_style=art_style,
        detail_level=detail_level,
    )
    crop_w = float(img_meta["croppedWidthPx"])
    crop_h = float(img_meta["croppedHeightPx"])

    if fit_height_mm is not None and fit_height_mm > 0:
        mm_per_px = min(float(fit_width_mm) / crop_w, float(fit_height_mm) / crop_h)
    else:
        mm_per_px = float(fit_width_mm) / crop_w

    tracer_used = "potrace"
    polys = trace_mask_potrace(mask, mm_per_px=mm_per_px)
    if not polys:
        tracer_used = "contourpy"
        polys = trace_mask_fallback(mask, mm_per_px=mm_per_px)

    if not polys:
        raise ValueError(f"Impossibile estrarre contorni vettoriali da {image_path.name}.")

    clean_mode = "raw" if mode == "relief" else mode
    eff_min_island = max(min_island_area_mm2, 1.4) if detail_level == "simplified" else min_island_area_mm2
    eff_min_hole = max(min_hole_area_mm2, 0.7) if detail_level == "simplified" else min_hole_area_mm2
    eff_simplify = 0.16 if detail_level == "simplified" else (0.07 if img_meta["artStyleUsed"] == "lineart" else 0.08)
    cleaned_polys, clean_stats = clean_and_connect_polygons(
        polys,
        mode=clean_mode,
        min_island_area_mm2=eff_min_island,
        min_hole_area_mm2=eff_min_hole,
        bridge_width_mm=bridge_width_mm,
        simplify_tol_mm=eff_simplify,
    )

    union_all = unary_union(cleaned_polys)
    minx, miny, maxx, maxy = union_all.bounds
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0

    centered: list[Polygon] = []
    for p in cleaned_polys:
        q = shp_translate(p, xoff=-cx, yoff=-cy)
        if mirror_x:
            q = shp_scale(q, xfact=-1.0, yfact=1.0, origin=(0.0, 0.0))
        centered.append(q)

    return centered, {
        "tracer": tracer_used,
        "imageMeta": img_meta,
        "cleanStats": clean_stats,
    }


def make_rounded_rect_polygon(
    width_mm: float,
    height_mm: float,
    corner_radius_mm: float = 5.0,
    hole_diameter_mm: float = 0.0,
    hole_top_offset_mm: float = 7.0,
) -> Polygon:
    r = max(0.0, min(float(corner_radius_mm), min(width_mm, height_mm) * 0.45))
    inner_w = max(0.1, width_mm - 2.0 * r)
    inner_h = max(0.1, height_mm - 2.0 * r)
    rect = box(-inner_w / 2.0, -inner_h / 2.0, inner_w / 2.0, inner_h / 2.0)
    plate = rect.buffer(r, quad_segs=12) if r > 0.05 else rect
    if hole_diameter_mm > 0.5:
        hole_r = float(hole_diameter_mm) / 2.0
        hole_y = height_mm / 2.0 - max(hole_r + 2.0, float(hole_top_offset_mm))
        plate = plate.difference(Point(0.0, hole_y).buffer(hole_r, quad_segs=16))
    return plate


def shapely_polygons_to_b3d_solid(polys: list[Polygon], thickness_mm: float, z_offset: float = 0.0) -> Any:
    """Extrudes a list of Shapely Polygons into a build123d Compound/Solid at Z=[z_offset, z_offset+thickness_mm]."""
    from build123d import Compound, Face, Location, Vector, Wire, extrude

    solids = []
    for raw_poly in polys:
        # Enforce CCW exterior & CW holes so OpenCASCADE normals always point strictly outward (+Z)
        poly = shp_orient(raw_poly, sign=1.0)
        ext_coords = list(poly.exterior.coords)
        if len(ext_coords) < 4:
            continue
        outer_pts = [Vector(float(x), float(y), 0.0) for x, y in ext_coords[:-1]]
        try:
            outer_wire = Wire.make_polygon(outer_pts, close=True)
        except Exception:
            continue

        inner_wires = []
        for interior in poly.interiors:
            icoords = list(interior.coords)
            if len(icoords) < 4:
                continue
            ipts = [Vector(float(x), float(y), 0.0) for x, y in icoords[:-1]]
            try:
                inner_wires.append(Wire.make_polygon(ipts, close=True))
            except Exception:
                continue

        try:
            face = Face(outer_wire, inner_wires) if inner_wires else Face(outer_wire)
            if not face.is_valid:
                face = Face(outer_wire)
            solid = extrude(face, amount=float(thickness_mm), dir=(0, 0, 1))
            if abs(z_offset) > 1e-6:
                solid = solid.moved(Location((0.0, 0.0, float(z_offset))))
            solids.append(solid)
        except Exception:
            continue

    if not solids:
        raise ValueError("Impossibile estrudere i poligoni in un solido 3D valido.")
    return solids[0] if len(solids) == 1 else Compound(children=solids)


def _fuse_b3d_shapes(shapes: list[Any]) -> Any:
    """Boolean-fuses stacked/touching build123d solids into a single watertight manifold solid."""
    from build123d import Compound

    flat: list[Any] = []
    for s in shapes:
        if s is None:
            continue
        sols = list(s.solids()) if hasattr(s, "solids") else [s]
        flat.extend(sols if sols else [s])
    if not flat:
        raise ValueError("Nessun solido da fondere.")
    if len(flat) == 1:
        return flat[0]
    try:
        fused = flat[0].fuse(*flat[1:])
        return fused
    except Exception:
        return Compound(children=flat)


def build_rect_plaque_solid(
    art_polys: list[Polygon],
    plate_w: float,
    plate_h: float,
    base_h: float,
    relief_h: float,
    corner_radius_mm: float = 5.0,
    border_width_mm: float = 1.6,
    hole_diameter_mm: float = 0.0,
    art_y_offset: float = 0.0,
    back_deboss_polys: list[Polygon] | None = None,
    deboss_depth_mm: float = 0.4,
) -> Any:
    """Builds a rounded-rect bookmark/plaque with raised front relief (+ optional back deboss)."""
    from build123d import Compound

    plate_poly = make_rounded_rect_polygon(
        plate_w,
        plate_h,
        corner_radius_mm=corner_radius_mm,
        hole_diameter_mm=hole_diameter_mm,
    )

    # Shift artwork vertically if there is a top tassel hole
    shifted_art = [shp_translate(p, yoff=art_y_offset) for p in art_polys] if abs(art_y_offset) > 1e-3 else art_polys

    # Clip artwork safely inside inner border
    inner_margin = max(1.0, border_width_mm + 0.6)
    safe_inner = plate_poly.buffer(-inner_margin)
    clipped_art: list[Polygon] = []
    for p in shifted_art:
        inter = p.intersection(safe_inner) if not safe_inner.is_empty else p
        clipped_art.extend(_extract_polys(inter, 0.08))

    # Optional raised perimeter frame border
    relief_geoms: list[Polygon] = list(clipped_art)
    if border_width_mm > 0.3:
        inner_cut = plate_poly.buffer(-float(border_width_mm))
        if not inner_cut.is_empty:
            border_ring = plate_poly.difference(inner_cut)
            relief_geoms.extend(_extract_polys(border_ring, 0.2))

    # Back face deboss (Z = 0 .. deboss_depth_mm) vs solid core (Z = deboss_depth_mm .. base_h)
    # Overlap layers slightly (0.02 mm) and boolean-fuse so there are ZERO coplanar/non-manifold edges!
    children = []
    eps = 0.02
    if back_deboss_polys and deboss_depth_mm > 0.15 and base_h > deboss_depth_mm + 0.35:
        shifted_back = (
            [shp_translate(p, yoff=art_y_offset) for p in back_deboss_polys]
            if abs(art_y_offset) > 1e-3
            else back_deboss_polys
        )
        back_union = unary_union(shifted_back).intersection(safe_inner)
        bottom_engraved = plate_poly.difference(back_union)
        bottom_polys = _extract_polys(bottom_engraved, 0.1)
        if bottom_polys:
            children.append(
                shapely_polygons_to_b3d_solid(bottom_polys, thickness_mm=deboss_depth_mm + eps, z_offset=0.0)
            )
            children.append(
                shapely_polygons_to_b3d_solid(
                    [plate_poly],
                    thickness_mm=base_h - deboss_depth_mm,
                    z_offset=deboss_depth_mm,
                )
            )
        else:
            children.append(shapely_polygons_to_b3d_solid([plate_poly], thickness_mm=base_h, z_offset=0.0))
    else:
        children.append(shapely_polygons_to_b3d_solid([plate_poly], thickness_mm=base_h, z_offset=0.0))

    if relief_geoms:
        relief_union = unary_union(relief_geoms).buffer(0)
        relief_clean = _extract_polys(relief_union, 0.08)
        if relief_clean:
            children.append(
                shapely_polygons_to_b3d_solid(relief_clean, thickness_mm=relief_h + eps, z_offset=base_h - eps)
            )

    return _fuse_b3d_shapes(children)


def build_flush_inlay_solids(
    front_polys: list[Polygon],
    back_polys: list[Polygon] | None,
    plate_w: float,
    plate_h: float,
    total_h: float = 2.0,
    inlay_depth_mm: float = 0.4,
    corner_radius_mm: float = 5.0,
    border_width_mm: float = 1.4,
    hole_diameter_mm: float = 0.0,
    art_y_offset: float = 0.0,
) -> list[tuple[str, Any]]:
    """
    Builds a flush multicolor (AMS) bookmark/plaque where the base and front/back
    artwork inlays are separate non-overlapping solids at the EXACT same Z level:
      - Base: solid core + top/bottom recessed layers (plate - inlay)
      - Front inlay: Z = [total_h - inlay_depth, total_h] (flush with top)
      - Back inlay:  Z = [0, inlay_depth] (flush with Z=0 bed, mirrored)
    """
    from build123d import Compound

    d = min(max(0.2, float(inlay_depth_mm)), max(0.2, float(total_h) * 0.3))
    core_h = max(0.4, float(total_h) - (2.0 * d if back_polys else d))
    plate_poly = make_rounded_rect_polygon(
        plate_w,
        plate_h,
        corner_radius_mm=corner_radius_mm,
        hole_diameter_mm=hole_diameter_mm,
    )
    inner_margin = max(1.0, border_width_mm + 0.6)
    safe_inner = plate_poly.buffer(-inner_margin)

    def prepare_inlay(raw_list: list[Polygon]) -> list[Polygon]:
        shifted = (
            [shp_translate(p, yoff=art_y_offset) for p in raw_list]
            if abs(art_y_offset) > 1e-3
            else raw_list
        )
        clipped: list[Polygon] = []
        for p in shifted:
            inter = p.intersection(safe_inner) if not safe_inner.is_empty else p
            clipped.extend(_extract_polys(inter, 0.08))
        if border_width_mm > 0.3:
            inner_cut = plate_poly.buffer(-float(border_width_mm))
            if not inner_cut.is_empty:
                clipped.extend(_extract_polys(plate_poly.difference(inner_cut), 0.2))
        if not clipped:
            return []
        return _extract_polys(unary_union(clipped).buffer(0), 0.08)

    front_clean = prepare_inlay(front_polys)
    back_clean = prepare_inlay(back_polys) if back_polys else []

    base_children = []
    eps = 0.02
    if back_clean:
        back_union = unary_union(back_clean)
        bottom_base_polys = _extract_polys(plate_poly.difference(back_union), 0.08)
        if bottom_base_polys:
            base_children.append(
                shapely_polygons_to_b3d_solid(bottom_base_polys, thickness_mm=d + eps, z_offset=0.0)
            )
        base_children.append(
            shapely_polygons_to_b3d_solid([plate_poly], thickness_mm=core_h, z_offset=d)
        )
        top_z = d + core_h
    else:
        base_children.append(
            shapely_polygons_to_b3d_solid([plate_poly], thickness_mm=core_h, z_offset=0.0)
        )
        top_z = core_h

    if front_clean:
        front_union = unary_union(front_clean)
        top_base_polys = _extract_polys(plate_poly.difference(front_union), 0.08)
        if top_base_polys:
            base_children.append(
                shapely_polygons_to_b3d_solid(top_base_polys, thickness_mm=d + eps, z_offset=top_z - eps)
            )
    else:
        base_children.append(
            shapely_polygons_to_b3d_solid([plate_poly], thickness_mm=d + eps, z_offset=top_z - eps)
        )

    base_solid = _fuse_b3d_shapes(base_children)
    result: list[tuple[str, Any]] = [("Base", base_solid)]

    if front_clean:
        result.append(
            ("Intarsio_Fronte", shapely_polygons_to_b3d_solid(front_clean, thickness_mm=d, z_offset=top_z))
        )
    if back_clean:
        result.append(
            ("Intarsio_Retro", shapely_polygons_to_b3d_solid(back_clean, thickness_mm=d, z_offset=0.0))
        )
    return result


def export_named_solids(
    named_shapes: list[tuple[str, Any]],
    out_dir: Path,
    export_step_file: bool = True,
    gap_mm: float = 10.0,
    keep_assembled_coords: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    from build123d import Compound, Location, export_step, export_stl

    parts_meta: list[dict[str, Any]] = []
    aligned_shapes: list[tuple[str, Any, dict[str, float]]] = []

    # When keep_assembled_coords=True (e.g. flush_inlay multicolor parts), align all parts
    # using the shared assembly bounding box so inlays stay registered in exact X/Y/Z!
    shared_cx = shared_cy = shared_min_z = 0.0
    if keep_assembled_coords and named_shapes:
        all_bb = Compound(children=[s for _, s in named_shapes]).bounding_box()
        shared_cx = (all_bb.min.X + all_bb.max.X) / 2.0
        shared_cy = (all_bb.min.Y + all_bb.max.Y) / 2.0
        shared_min_z = all_bb.min.Z

    for name, raw_shape in named_shapes:
        if keep_assembled_coords:
            aligned = raw_shape.moved(Location((-shared_cx, -shared_cy, -shared_min_z)))
        else:
            bb = raw_shape.bounding_box()
            cx = (bb.min.X + bb.max.X) / 2.0
            cy = (bb.min.Y + bb.max.Y) / 2.0
            min_z = bb.min.Z
            aligned = raw_shape.moved(Location((-cx, -cy, -min_z)))
        bb2 = aligned.bounding_box()
        dims = {
            "widthMm": round(float(bb2.max.X - bb2.min.X), 2),
            "depthMm": round(float(bb2.max.Y - bb2.min.Y), 2),
            "heightMm": round(float(bb2.max.Z - bb2.min.Z), 2),
            "minZ": round(float(bb2.min.Z), 3),
            "maxZ": round(float(bb2.max.Z), 3),
        }
        vol_mm3 = float(getattr(aligned, "volume", 0.0) or 0.0)
        stl_name = f"{name}.stl"
        step_name = f"{name}.step"
        stl_path = out_dir / stl_name
        step_path = out_dir / step_name

        export_stl(aligned, str(stl_path), tolerance=0.05, angular_tolerance=0.15)
        if export_step_file:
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
                "stepFile": step_name if export_step_file else "",
                "stlPath": str(stl_path),
                "stepPath": str(step_path) if export_step_file else "",
                "widthMm": dims["widthMm"],
                "depthMm": dims["depthMm"],
                "heightMm": dims["heightMm"],
                "minZ": dims["minZ"],
                "maxZ": dims["maxZ"],
                "volumeCm3": round(vol_mm3 / 1000.0, 2),
                "facesCount": faces_count,
                "solidsCount": solids_count,
                "isValidBrep": is_valid,
                "plateOffsetY": 0.0,
            }
        )

    # Side-by-side layout along Y (unless keep_assembled_coords keeps multicolor inlays overlaid)
    if len(aligned_shapes) == 1:
        combined = aligned_shapes[0][1]
        combined_stl_path = out_dir / "assembly_plate.stl"
        combined_step_path = out_dir / "assembly_plate.step"
        shutil.copyfile(parts_meta[0]["stlPath"], combined_stl_path)
        if export_step_file:
            shutil.copyfile(parts_meta[0]["stepPath"], combined_step_path)
    elif keep_assembled_coords:
        combined = Compound(children=[shp for _, shp, _ in aligned_shapes])
        combined_stl_path = out_dir / "assembly_plate.stl"
        combined_step_path = out_dir / "assembly_plate.step"
        export_stl(combined, str(combined_stl_path), tolerance=0.05, angular_tolerance=0.15)
        if export_step_file:
            export_step(combined, str(combined_step_path))
    else:
        plate_shapes = []
        total_depth = sum(d["depthMm"] for _, _, d in aligned_shapes) + gap_mm * (len(aligned_shapes) - 1)
        cursor_y = -total_depth / 2.0
        for idx, (_name, shp, dims) in enumerate(aligned_shapes):
            center_y = cursor_y + dims["depthMm"] / 2.0
            plate_shapes.append(shp.moved(Location((0.0, center_y, 0.0))))
            parts_meta[idx]["plateOffsetY"] = round(center_y, 3)
            cursor_y += dims["depthMm"] + gap_mm
        combined = Compound(children=plate_shapes)
        combined_stl_path = out_dir / "assembly_plate.stl"
        combined_step_path = out_dir / "assembly_plate.step"
        export_stl(combined, str(combined_stl_path), tolerance=0.05, angular_tolerance=0.15)
        if export_step_file:
            export_step(combined, str(combined_step_path))

    cb_bb = combined.bounding_box()
    combined_meta = {
        "stlFile": "assembly_plate.stl",
        "stepFile": "assembly_plate.step" if export_step_file else "",
        "stlPath": str(combined_stl_path),
        "stepPath": str(combined_step_path) if export_step_file else "",
        "widthMm": round(float(cb_bb.max.X - cb_bb.min.X), 2),
        "depthMm": round(float(cb_bb.max.Y - cb_bb.min.Y), 2),
        "heightMm": round(float(cb_bb.max.Z - cb_bb.min.Z), 2),
    }
    return parts_meta, combined_meta


def convert_image_to_3d(
    image_path: Path,
    out_dir: Path,
    part_name: str = "Silhouette",
    target_width_mm: float = 160.0,
    target_height_mm: float | None = None,
    thickness_mm: float = 2.0,
    mode: str = "connected",
    art_style: str = "auto",
    detail_level: str = "normal",
    base_shape: str = "auto",
    base_thickness_mm: float = 0.8,
    base_margin_mm: float = 1.5,
    corner_radius_mm: float = 5.0,
    border_width_mm: float = 1.6,
    hole_diameter_mm: float = 0.0,
    bridge_width_mm: float = 1.2,
    min_island_area_mm2: float = 2.5,
    min_hole_area_mm2: float = 0.5,
    threshold: int | None = None,
    invert: bool | None = None,
    back_image_path: Path | None = None,
    double_sided_mode: str = "two_halves",
    export_step_file: bool = True,
) -> dict[str, Any]:
    from build123d import Compound

    out_dir.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_name(part_name, "Silhouette")

    # Resolve base_shape
    resolved_base = base_shape
    if resolved_base == "auto":
        if back_image_path is not None:
            resolved_base = "rect"
        elif mode == "relief":
            resolved_base = "contour"
        else:
            resolved_base = "none"

    named_solids: list[tuple[str, Any]] = []
    trace_stats: dict[str, Any] = {"mode": mode, "baseShape": resolved_base}

    if resolved_base == "rect":
        plate_w = float(target_width_mm)
        plate_h = float(target_height_mm) if (target_height_mm and target_height_mm > 0) else round(plate_w * 2.8, 1)
        hole_pad_top = (float(hole_diameter_mm) + 6.0) if hole_diameter_mm > 0.5 else 0.0
        inner_pad_x = max(3.0, border_width_mm * 2.0 + 2.5)
        inner_pad_y = max(3.0, border_width_mm * 2.0 + 2.5) + hole_pad_top
        fit_w = max(8.0, plate_w - inner_pad_x)
        fit_h = max(8.0, plate_h - inner_pad_y)
        art_y_offset = -hole_pad_top / 2.0

        front_polys, front_stats = trace_image_to_centered_polygons(
            image_path=image_path,
            fit_width_mm=fit_w,
            fit_height_mm=fit_h,
            mode="relief",
            art_style=art_style,
            detail_level=detail_level,
            min_island_area_mm2=0.35,
            min_hole_area_mm2=0.25,
            threshold=threshold,
            invert=invert,
            mirror_x=False,
        )
        trace_stats["front"] = front_stats

        if back_image_path is not None:
            is_deboss = double_sided_mode == "deboss_back"
            is_flush = double_sided_mode == "flush_inlay"
            back_polys, back_stats = trace_image_to_centered_polygons(
                image_path=back_image_path,
                fit_width_mm=fit_w,
                fit_height_mm=fit_h,
                mode="relief",
                art_style=art_style,
                detail_level=detail_level,
                min_island_area_mm2=0.35,
                min_hole_area_mm2=0.25,
                threshold=threshold,
                invert=invert,
                mirror_x=is_deboss or is_flush,  # Mirror bottom face so it reads right-side-up when flipped!
            )
            trace_stats["back"] = back_stats
            trace_stats["doubleSidedMode"] = double_sided_mode

            if is_flush:
                inlay_parts = build_flush_inlay_solids(
                    front_polys=front_polys,
                    back_polys=back_polys,
                    plate_w=plate_w,
                    plate_h=plate_h,
                    total_h=float(thickness_mm),
                    inlay_depth_mm=0.4,
                    corner_radius_mm=corner_radius_mm,
                    border_width_mm=border_width_mm,
                    hole_diameter_mm=hole_diameter_mm,
                    art_y_offset=art_y_offset,
                )
                for suffix, shp in inlay_parts:
                    named_solids.append((f"{safe_name}_{suffix}", shp))
            elif is_deboss:
                deboss_d = min(0.45, max(0.3, thickness_mm * 0.22))
                base_h = min(max(0.9, float(base_thickness_mm)), max(0.9, float(thickness_mm) - 0.45))
                relief_h = max(0.4, float(thickness_mm) - base_h)
                solid = build_rect_plaque_solid(
                    art_polys=front_polys,
                    plate_w=plate_w,
                    plate_h=plate_h,
                    base_h=base_h,
                    relief_h=relief_h,
                    corner_radius_mm=corner_radius_mm,
                    border_width_mm=border_width_mm,
                    hole_diameter_mm=hole_diameter_mm,
                    art_y_offset=art_y_offset,
                    back_deboss_polys=back_polys,
                    deboss_depth_mm=deboss_d,
                )
                named_solids.append((safe_name, solid))
            else:
                # two_halves: 2 flat-backed halves printed face-up on Z=0 for crisp relief on both sides!
                half_total = max(1.0, float(thickness_mm) / 2.0)
                half_base = min(max(0.6, half_total * 0.55), half_total - 0.35)
                half_relief = max(0.35, half_total - half_base)
                front_solid = build_rect_plaque_solid(
                    art_polys=front_polys,
                    plate_w=plate_w,
                    plate_h=plate_h,
                    base_h=half_base,
                    relief_h=half_relief,
                    corner_radius_mm=corner_radius_mm,
                    border_width_mm=border_width_mm,
                    hole_diameter_mm=hole_diameter_mm,
                    art_y_offset=art_y_offset,
                )
                back_solid = build_rect_plaque_solid(
                    art_polys=back_polys,
                    plate_w=plate_w,
                    plate_h=plate_h,
                    base_h=half_base,
                    relief_h=half_relief,
                    corner_radius_mm=corner_radius_mm,
                    border_width_mm=border_width_mm,
                    hole_diameter_mm=hole_diameter_mm,
                    art_y_offset=art_y_offset,
                )
                named_solids.append((f"{safe_name}_Fronte", front_solid))
                named_solids.append((f"{safe_name}_Retro", back_solid))
        else:
            base_h = min(max(0.6, float(base_thickness_mm)), max(0.6, float(thickness_mm) - 0.4))
            relief_h = max(0.4, float(thickness_mm) - base_h)
            solid = build_rect_plaque_solid(
                art_polys=front_polys,
                plate_w=plate_w,
                plate_h=plate_h,
                base_h=base_h,
                relief_h=relief_h,
                corner_radius_mm=corner_radius_mm,
                border_width_mm=border_width_mm,
                hole_diameter_mm=hole_diameter_mm,
                art_y_offset=art_y_offset,
            )
            named_solids.append((safe_name, solid))
    else:
        # Silhouette cutout (connected/raw) or contoured relief
        cleaned_polys, front_stats = trace_image_to_centered_polygons(
            image_path=image_path,
            fit_width_mm=float(target_width_mm),
            fit_height_mm=target_height_mm,
            mode="relief" if resolved_base == "contour" else mode,
            art_style=art_style,
            detail_level=detail_level,
            min_island_area_mm2=0.6 if resolved_base == "contour" else min_island_area_mm2,
            min_hole_area_mm2=min_hole_area_mm2,
            bridge_width_mm=bridge_width_mm,
            threshold=threshold,
            invert=invert,
            mirror_x=False,
        )
        trace_stats.update(front_stats)

        if resolved_base == "contour":
            base_h = min(max(0.4, float(base_thickness_mm)), max(0.4, float(thickness_mm) - 0.4))
            relief_h = max(0.4, float(thickness_mm) - base_h)
            outer_union = unary_union([Polygon(p.exterior) for p in cleaned_polys])
            base_geom = outer_union.buffer(float(base_margin_mm), join_style=1).simplify(0.12, preserve_topology=True)
            base_polys = _extract_polys(base_geom, 0.2)
            base_solid = shapely_polygons_to_b3d_solid(base_polys, thickness_mm=base_h, z_offset=0.0)
            relief_solid = shapely_polygons_to_b3d_solid(cleaned_polys, thickness_mm=relief_h, z_offset=base_h)
            named_solids.append((safe_name, Compound(children=[base_solid, relief_solid])))
        else:
            named_solids.append(
                (safe_name, shapely_polygons_to_b3d_solid(cleaned_polys, thickness_mm=float(thickness_mm), z_offset=0.0))
            )

    parts_meta, combined_meta = export_named_solids(
        named_solids,
        out_dir=out_dir,
        export_step_file=export_step_file,
        gap_mm=10.0,
        keep_assembled_coords=(resolved_base == "rect" and double_sided_mode == "flush_inlay" and back_image_path is not None),
    )

    manifest = {
        "ok": True,
        "engine": "image_to_stl (potrace + build123d)",
        "partCount": len(parts_meta),
        "parts": parts_meta,
        "combined": combined_meta,
        "traceStats": trace_stats,
    }

    manifest_path = out_dir / "build_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Trace 2D image(s) into 3D printable STL + STEP.")
    parser.add_argument("--image", required=True, help="Path to primary/front image (PNG/JPG/WEBP).")
    parser.add_argument("--back-image", default=None, help="Optional path to back image for double-sided bookmarks/plaques.")
    parser.add_argument("--out-dir", required=True, help="Output directory for STL, STEP, and manifest.")
    parser.add_argument("--name", default="Silhouette", help="Part name.")
    parser.add_argument("--width-mm", type=float, default=160.0, help="Target width (X) in mm.")
    parser.add_argument("--height-mm", type=float, default=None, help="Optional height/depth (Y) in mm.")
    parser.add_argument("--thickness-mm", type=float, default=2.0, help="Total thickness (Z) in mm.")
    parser.add_argument(
        "--mode",
        choices=["connected", "relief", "raw"],
        default="connected",
        help="connected=single-piece cutout, relief=backing plate + raised art, raw=as-is.",
    )
    parser.add_argument(
        "--art-style",
        choices=["auto", "silhouette", "lineart"],
        default="auto",
        help="auto=detect color illustration vs B&W stencil, silhouette=Otsu, lineart=adaptive outline extraction.",
    )
    parser.add_argument(
        "--detail-level",
        choices=["normal", "simplified"],
        default="normal",
        help="normal=preserve fine lines, simplified=heavier smoothing and thicker lines for 0.4mm FDM nozzles on detailed/scenic photos.",
    )
    parser.add_argument(
        "--base-shape",
        choices=["auto", "none", "contour", "rect"],
        default="auto",
        help="Base plate shape: none (cutout), contour (offset silhouette), rect (bookmark/plaque rounded rectangle).",
    )
    parser.add_argument(
        "--double-sided-mode",
        choices=["two_halves", "deboss_back", "flush_inlay"],
        default="two_halves",
        help="two_halves=two flat-backed halves, deboss_back=front relief + back engraving, flush_inlay=multicolor AMS flush base + front/back inlays.",
    )
    parser.add_argument("--base-thickness-mm", type=float, default=0.8, help="Base thickness in mm.")
    parser.add_argument("--base-margin-mm", type=float, default=1.5, help="Contour base margin in mm.")
    parser.add_argument("--corner-radius-mm", type=float, default=5.0, help="Corner radius for rect base in mm.")
    parser.add_argument("--border-width-mm", type=float, default=1.6, help="Raised border width for rect base in mm (0 to disable).")
    parser.add_argument("--hole-diameter-mm", type=float, default=0.0, help="Optional top hole diameter in mm (e.g. 4.0 for bookmark tassel).")
    parser.add_argument("--bridge-width-mm", type=float, default=1.2, help="Bridge width in connected mode.")
    parser.add_argument("--min-island-area-mm2", type=float, default=2.5, help="Minimum island area in mm².")
    parser.add_argument("--min-hole-area-mm2", type=float, default=0.5, help="Minimum hole area in mm².")
    parser.add_argument("--threshold", type=int, default=None, help="Manual grayscale threshold (1-254).")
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
            back_image_path=Path(args.back_image).resolve() if args.back_image else None,
            out_dir=Path(args.out_dir).resolve(),
            part_name=args.name,
            target_width_mm=args.width_mm,
            target_height_mm=args.height_mm,
            thickness_mm=args.thickness_mm,
            mode=args.mode,
            art_style=args.art_style,
            detail_level=args.detail_level,
            base_shape=args.base_shape,
            double_sided_mode=args.double_sided_mode,
            base_thickness_mm=args.base_thickness_mm,
            base_margin_mm=args.base_margin_mm,
            corner_radius_mm=args.corner_radius_mm,
            border_width_mm=args.border_width_mm,
            hole_diameter_mm=args.hole_diameter_mm,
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
