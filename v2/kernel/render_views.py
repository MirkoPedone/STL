#!/usr/bin/env python3
"""
Headless 4-Panel Engineering Inspection Sheet renderer (PNG) using trimesh + matplotlib + numpy.
Generates:
  1. Shaded 3D Isometric view of all parts color-coded on Z=0
  2. Top-Down XY orthographic plan view with mm grid and part labels
  3. Exact Center Cross-Section XZ (trimesh.section) showing internal grooves, walls, thicknesses in mm
  4. Side YZ profile & cross-section showing length, handle alignment, and Z=0 grounding in mm
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import PolyCollection
from mpl_toolkits.mplot3d.art3d import Poly3DCollection
import numpy as np
import trimesh

PART_PALETTE = [
    ("#38bdf8", "#0c4a6e"),  # Cyan-Blue
    ("#fb923c", "#7c2d12"),  # Warm Amber
    ("#4ade80", "#14532d"),  # Emerald
    ("#c084fc", "#581c87"),  # Violet
    ("#f472b6", "#831843"),  # Pink
    ("#facc15", "#713f12"),  # Gold
]

BG_COLOR = "#0d1117"
PANEL_BG = "#111722"
GRID_COLOR = "#263142"
TEXT_COLOR = "#e6edf3"
MUTED_TEXT = "#94a3b8"


def hex_to_rgb01(hex_color: str) -> np.ndarray:
    h = hex_color.lstrip("#")
    return np.array([int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=float)


def compute_shaded_colors(normals: np.ndarray, base_hex: str) -> np.ndarray:
    base = hex_to_rgb01(base_hex)
    light1 = np.array([0.55, -0.55, 0.72])
    light1 /= np.linalg.norm(light1)
    light2 = np.array([-0.5, 0.45, 0.35])
    light2 /= np.linalg.norm(light2)

    d1 = np.clip(normals @ light1, 0.0, 1.0)
    d2 = np.clip(normals @ light2, 0.0, 1.0)
    intensity = np.clip(0.32 + 0.56 * d1 + 0.22 * d2, 0.2, 1.05)

    colors = np.zeros((len(normals), 4), dtype=float)
    colors[:, :3] = np.clip(base[None, :] * intensity[:, None], 0.0, 1.0)
    colors[:, 3] = 0.98
    return colors


def load_parts_for_render(manifest: dict[str, Any], target_part: str | None = None) -> list[dict[str, Any]]:
    loaded = []
    for idx, p in enumerate(manifest.get("parts", [])):
        if target_part and p["name"] != target_part:
            continue
        mesh = trimesh.load(str(p["stlPath"]), force="mesh")
        if not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0:
            continue
        fill_hex, edge_hex = PART_PALETTE[idx % len(PART_PALETTE)]
        loaded.append(
            {
                "name": p["name"],
                "mesh": mesh,
                "plateOffsetY": 0.0 if target_part else float(p.get("plateOffsetY", 0.0)),
                "fill": fill_hex,
                "edge": edge_hex,
                "widthMm": p["widthMm"],
                "depthMm": p["depthMm"],
                "heightMm": p["heightMm"],
            }
        )
    return loaded


def sample_triangles(mesh: trimesh.Trimesh, max_tris: int = 9000) -> tuple[np.ndarray, np.ndarray]:
    tris = mesh.triangles
    norms = mesh.face_normals
    if len(tris) <= max_tris:
        return tris, norms
    # Prioritize largest triangles plus uniform stride so silhouettes stay crisp
    areas = mesh.area_faces
    top_k = max_tris // 2
    top_idx = np.argpartition(areas, -top_k)[-top_k:]
    stride_idx = np.linspace(0, len(tris) - 1, max_tris - top_k, dtype=int)
    idx = np.unique(np.concatenate([top_idx, stride_idx]))
    return tris[idx], norms[idx]


def plot_section_xz(ax: plt.Axes, parts: list[dict[str, Any]]) -> None:
    """Plots exact XZ cross-sections (cut through Y=center of each part) stacked cleanly with mm rulers."""
    ax.set_facecolor(PANEL_BG)
    y_cursor = 0.0
    x_min_all = 1e9
    x_max_all = -1e9

    for item in parts:
        mesh: trimesh.Trimesh = item["mesh"]
        center_y = float((mesh.bounds[0][1] + mesh.bounds[1][1]) / 2.0)
        # Cut slightly offset from exact 0 if needed to avoid coplanar face edge cases
        sec = mesh.section(plane_origin=[0.0, center_y + 0.013, 0.0], plane_normal=[0.0, 1.0, 0.0])
        plotted = False

        if sec is not None and hasattr(sec, "discrete"):
            for loop in sec.discrete:
                if len(loop) < 2:
                    continue
                xs = loop[:, 0]
                zs = loop[:, 2] + y_cursor
                ax.plot(xs, zs, color=item["fill"], linewidth=1.8)
                ax.fill(xs, zs, color=item["fill"], alpha=0.22)
                x_min_all = min(x_min_all, float(xs.min()))
                x_max_all = max(x_max_all, float(xs.max()))
                plotted = True

        if not plotted:
            # Fallback to projected silhouette in XZ
            verts = mesh.vertices
            ax.scatter(verts[:, 0], verts[:, 2] + y_cursor, s=1.5, color=item["fill"], alpha=0.6)
            x_min_all = min(x_min_all, float(verts[:, 0].min()))
            x_max_all = max(x_max_all, float(verts[:, 0].max()))

        # Reference baseline Z=0 line for this part
        part_min_x = float(mesh.bounds[0][0])
        part_max_x = float(mesh.bounds[1][0])
        ax.axhline(y_cursor, color="#475569", linestyle="--", linewidth=0.8, alpha=0.7)
        ax.text(
            part_min_x,
            y_cursor + item["heightMm"] + 3.0,
            f"{item['name']}  (X={item['widthMm']:.1f} × Z={item['heightMm']:.1f} mm)",
            color=item["fill"],
            fontsize=8.5,
            fontweight="bold",
        )
        y_cursor += item["heightMm"] + 18.0

    ax.set_aspect("equal", adjustable="box")
    ax.grid(True, color=GRID_COLOR, linewidth=0.6, alpha=0.75)
    ax.set_xlabel("X (mm)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_ylabel("Z (mm, impilato per ispezione)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_title("3. Sezione Trasversale Centrale X–Z (scanalature, pareti, altezze)", color=TEXT_COLOR, fontsize=10, fontweight="bold", pad=8)
    ax.tick_params(colors=MUTED_TEXT, labelsize=8)
    if x_max_all > x_min_all:
        pad_x = max(10.0, (x_max_all - x_min_all) * 0.06)
        ax.set_xlim(x_min_all - pad_x, x_max_all + pad_x)
    ax.set_ylim(-6.0, max(y_cursor + 6.0, 20.0))


def plot_side_yz(ax: plt.Axes, parts: list[dict[str, Any]]) -> None:
    """Plots YZ side view (length Y vs height Z) for all parts on the plate."""
    ax.set_facecolor(PANEL_BG)
    y_min_all = 1e9
    y_max_all = -1e9
    z_max_all = 0.0

    for item in parts:
        mesh: trimesh.Trimesh = item["mesh"]
        offset_y = item["plateOffsetY"]
        tris, norms = sample_triangles(mesh, max_tris=6000)

        # Draw silhouette triangles facing +X or -X (painter's order by X)
        order = np.argsort(tris[:, :, 0].mean(axis=1))
        tris_ord = tris[order]
        norms_ord = norms[order]
        polys_2d = np.stack([tris_ord[:, :, 1] + offset_y, tris_ord[:, :, 2]], axis=-1)
        colors = compute_shaded_colors(norms_ord, item["fill"])
        coll = PolyCollection(polys_2d, facecolors=colors, edgecolors="none", antialiaseds=False)
        ax.add_collection(coll)

        # Overlay exact center YZ section for sharp internal profile
        center_x = float((mesh.bounds[0][0] + mesh.bounds[1][0]) / 2.0)
        sec = mesh.section(plane_origin=[center_x + 0.013, 0.0, 0.0], plane_normal=[1.0, 0.0, 0.0])
        if sec is not None and hasattr(sec, "discrete"):
            for loop in sec.discrete:
                if len(loop) >= 2:
                    ax.plot(loop[:, 1] + offset_y, loop[:, 2], color="#ffffff", linewidth=1.0, alpha=0.65)

        b_min_y = float(mesh.bounds[0][1]) + offset_y
        b_max_y = float(mesh.bounds[1][1]) + offset_y
        b_max_z = float(mesh.bounds[1][2])
        y_min_all = min(y_min_all, b_min_y)
        y_max_all = max(y_max_all, b_max_y)
        z_max_all = max(z_max_all, b_max_z)

        ax.text(
            (b_min_y + b_max_y) / 2.0,
            b_max_z + 3.5,
            f"{item['name']}\nY={item['depthMm']:.1f} · Z={item['heightMm']:.1f} mm",
            color=item["fill"],
            fontsize=8,
            fontweight="bold",
            ha="center",
        )

    ax.axhline(0.0, color="#ef4444", linewidth=1.1, linestyle="-", alpha=0.8)
    ax.set_aspect("equal", adjustable="box")
    ax.grid(True, color=GRID_COLOR, linewidth=0.6, alpha=0.75)
    ax.set_xlabel("Y (mm — piano di stampa Z=0 in rosso)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_ylabel("Z (mm)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_title("4. Vista Laterale Y–Z (lunghezza, centraggio maniglie, appoggio Z=0)", color=TEXT_COLOR, fontsize=10, fontweight="bold", pad=8)
    ax.tick_params(colors=MUTED_TEXT, labelsize=8)
    if y_max_all > y_min_all:
        pad_y = max(12.0, (y_max_all - y_min_all) * 0.08)
        ax.set_xlim(y_min_all - pad_y, y_max_all + pad_y)
    ax.set_ylim(-6.0, max(z_max_all * 1.45, 25.0))


def plot_top_xy(ax: plt.Axes, parts: list[dict[str, Any]]) -> None:
    """Plots Top-Down XY orthographic view with mm grid and dimension labels."""
    ax.set_facecolor(PANEL_BG)
    x_min_all, x_max_all = 1e9, -1e9
    y_min_all, y_max_all = 1e9, -1e9

    for item in parts:
        mesh: trimesh.Trimesh = item["mesh"]
        offset_y = item["plateOffsetY"]
        tris, norms = sample_triangles(mesh, max_tris=7000)
        # Painter's algorithm sorted by mean Z ascending (top faces painted last)
        order = np.argsort(tris[:, :, 2].mean(axis=1))
        tris_ord = tris[order]
        norms_ord = norms[order]
        polys_2d = np.stack([tris_ord[:, :, 0], tris_ord[:, :, 1] + offset_y], axis=-1)
        colors = compute_shaded_colors(norms_ord, item["fill"])
        coll = PolyCollection(polys_2d, facecolors=colors, edgecolors=item["edge"], linewidths=0.15)
        ax.add_collection(coll)

        b_min_x, b_max_x = float(mesh.bounds[0][0]), float(mesh.bounds[1][0])
        b_min_y, b_max_y = float(mesh.bounds[0][1]) + offset_y, float(mesh.bounds[1][1]) + offset_y
        x_min_all, x_max_all = min(x_min_all, b_min_x), max(x_max_all, b_max_x)
        y_min_all, y_max_all = min(y_min_all, b_min_y), max(y_max_all, b_max_y)

        ax.text(
            (b_min_x + b_max_x) / 2.0,
            b_max_y + 4.0,
            f"{item['name']}: {item['widthMm']:.1f} × {item['depthMm']:.1f} mm",
            color=item["fill"],
            fontsize=8.5,
            fontweight="bold",
            ha="center",
        )

    ax.set_aspect("equal", adjustable="box")
    ax.grid(True, color=GRID_COLOR, linewidth=0.6, alpha=0.75)
    ax.set_xlabel("X (mm)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_ylabel("Y (mm)", color=MUTED_TEXT, fontsize=8.5)
    ax.set_title("2. Vista Dall'Alto X–Y (pianta e ingombro sul piatto)", color=TEXT_COLOR, fontsize=10, fontweight="bold", pad=8)
    ax.tick_params(colors=MUTED_TEXT, labelsize=8)
    if x_max_all > x_min_all and y_max_all > y_min_all:
        pad_x = max(12.0, (x_max_all - x_min_all) * 0.08)
        pad_y = max(22.0, (y_max_all - y_min_all) * 0.14)
        ax.set_xlim(x_min_all - pad_x, x_max_all + pad_x)
        ax.set_ylim(y_min_all - pad_y, y_max_all + pad_y)


def plot_iso_3d(ax: Any, parts: list[dict[str, Any]]) -> None:
    """Plots shaded 3D isometric view of all parts resting on Z=0."""
    ax.set_facecolor(PANEL_BG)
    xs_all, ys_all, zs_all = [], [], []

    for item in parts:
        mesh: trimesh.Trimesh = item["mesh"]
        offset_y = item["plateOffsetY"]
        tris, norms = sample_triangles(mesh, max_tris=5500)
        # Backface cull pure downward-facing bottom faces (invisible from elev=30°) to prevent Poly3D painter overlap
        visible_mask = norms[:, 2] > -0.92
        if visible_mask.any():
            tris = tris[visible_mask]
            norms = norms[visible_mask]
        shifted = tris.copy()
        shifted[:, :, 1] += offset_y

        colors = compute_shaded_colors(norms, item["fill"])
        coll = Poly3DCollection(shifted, facecolors=colors, edgecolors=item["edge"], linewidths=0.12, zsort="average")
        ax.add_collection3d(coll)

        xs_all.extend([float(mesh.bounds[0][0]), float(mesh.bounds[1][0])])
        ys_all.extend([float(mesh.bounds[0][1]) + offset_y, float(mesh.bounds[1][1]) + offset_y])
        zs_all.extend([float(mesh.bounds[0][2]), float(mesh.bounds[1][2])])

    if xs_all:
        cx = (min(xs_all) + max(xs_all)) / 2.0
        cy = (min(ys_all) + max(ys_all)) / 2.0
        max_xy = max(max(xs_all) - min(xs_all), max(ys_all) - min(ys_all), 20.0)
        max_z = max(max(zs_all), 10.0)
        half = max(max_xy / 2.0, max_z) * 1.08
        ax.set_xlim(cx - half, cx + half)
        ax.set_ylim(cy - half, cy + half)
        ax.set_zlim(0.0, max(half * 1.15, max_z * 1.3))

    ax.view_init(elev=30, azim=-52)
    ax.set_xlabel("X (mm)", color=MUTED_TEXT, fontsize=8, labelpad=4)
    ax.set_ylabel("Y (mm)", color=MUTED_TEXT, fontsize=8, labelpad=4)
    ax.set_zlabel("Z (mm)", color=MUTED_TEXT, fontsize=8, labelpad=4)
    ax.set_title("1. Vista Isometrica 3D (parti su Z=0)", color=TEXT_COLOR, fontsize=10, fontweight="bold", pad=8)
    ax.tick_params(colors=MUTED_TEXT, labelsize=7)
    for pane in (ax.xaxis.pane, ax.yaxis.pane, ax.zaxis.pane):
        pane.set_facecolor((0.08, 0.11, 0.16, 0.6))
        pane.set_edgecolor(GRID_COLOR)


def main() -> int:
    parser = argparse.ArgumentParser(description="Render 4-panel engineering inspection sheet PNG.")
    parser.add_argument("--manifest", required=True, help="Path to build_manifest.json")
    parser.add_argument("--out", required=True, help="Output PNG path")
    parser.add_argument("--part", default="", help="Optional single part name to zoom in on")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    target_part = args.part.strip() or None
    parts = load_parts_for_render(manifest, target_part)
    if not parts:
        print(json.dumps({"ok": False, "error": "Nessuna parte trovata per il rendering."}))
        return 1

    fig = plt.figure(figsize=(15, 11), facecolor=BG_COLOR)
    part_label = "parte" if len(parts) == 1 else "parti"
    title_suffix = f" — Dettaglio: {target_part}" if target_part else f" — Assieme ({len(parts)} {part_label})"
    fig.suptitle(
        f"STL Workbench v2 · Scheda di Ispezione Ingegneristica{title_suffix}",
        color=TEXT_COLOR,
        fontsize=12.5,
        fontweight="bold",
        y=0.985,
    )

    ax1 = fig.add_subplot(2, 2, 1, projection="3d")
    plot_iso_3d(ax1, parts)

    ax2 = fig.add_subplot(2, 2, 2)
    plot_top_xy(ax2, parts)

    ax3 = fig.add_subplot(2, 2, 3)
    plot_section_xz(ax3, parts)

    ax4 = fig.add_subplot(2, 2, 4)
    plot_side_yz(ax4, parts)

    for ax in (ax2, ax3, ax4):
        for spine in ax.spines.values():
            spine.set_color(GRID_COLOR)

    plt.tight_layout(rect=(0.01, 0.01, 0.99, 0.955))
    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(str(out_path), dpi=120, facecolor=BG_COLOR)
    plt.close(fig)

    print(
        json.dumps(
            {
                "ok": True,
                "imagePath": str(out_path),
                "partsRendered": [p["name"] for p in parts],
                "bytes": out_path.stat().st_size,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
