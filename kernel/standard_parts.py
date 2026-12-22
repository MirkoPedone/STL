#!/usr/bin/env python3
"""
Standard mechanical & FDM 3D-printing reference lookup tool (ISO fasteners, heat-set inserts,
common bearings, FDM fit clearances, Bambu Lab build plates).
"""

from __future__ import annotations

import argparse
import json

ENGINEERING_DB = {
    "iso_metric_fasteners": {
        "M2": {"clearance_close_mm": 2.2, "clearance_normal_mm": 2.4, "tap_drill_mm": 1.6, "shcs_head_dia_mm": 3.8, "shcs_head_h_mm": 2.0, "hex_nut_af_mm": 4.0, "heatset_hole_mm": 3.2, "heatset_depth_mm": 4.0},
        "M2.5": {"clearance_close_mm": 2.7, "clearance_normal_mm": 2.9, "tap_drill_mm": 2.05, "shcs_head_dia_mm": 4.5, "shcs_head_h_mm": 2.5, "hex_nut_af_mm": 5.0, "heatset_hole_mm": 3.8, "heatset_depth_mm": 4.5},
        "M3": {"clearance_close_mm": 3.2, "clearance_normal_mm": 3.4, "tap_drill_mm": 2.5, "shcs_head_dia_mm": 5.5, "shcs_head_h_mm": 3.0, "hex_nut_af_mm": 5.5, "heatset_hole_mm": 4.0, "heatset_depth_mm": 5.7},
        "M4": {"clearance_close_mm": 4.3, "clearance_normal_mm": 4.5, "tap_drill_mm": 3.3, "shcs_head_dia_mm": 7.0, "shcs_head_h_mm": 4.0, "hex_nut_af_mm": 7.0, "heatset_hole_mm": 5.6, "heatset_depth_mm": 8.1},
        "M5": {"clearance_close_mm": 5.3, "clearance_normal_mm": 5.5, "tap_drill_mm": 4.2, "shcs_head_dia_mm": 8.5, "shcs_head_h_mm": 5.0, "hex_nut_af_mm": 8.0, "heatset_hole_mm": 6.4, "heatset_depth_mm": 9.5},
        "M6": {"clearance_close_mm": 6.4, "clearance_normal_mm": 6.6, "tap_drill_mm": 5.0, "shcs_head_dia_mm": 10.0, "shcs_head_h_mm": 6.0, "hex_nut_af_mm": 10.0, "heatset_hole_mm": 8.0, "heatset_depth_mm": 12.7},
        "M8": {"clearance_close_mm": 8.4, "clearance_normal_mm": 9.0, "tap_drill_mm": 6.8, "shcs_head_dia_mm": 13.0, "shcs_head_h_mm": 8.0, "hex_nut_af_mm": 13.0, "heatset_hole_mm": 9.6, "heatset_depth_mm": 12.7},
    },
    "bearings": {
        "608": {"inner_dia_mm": 8.0, "outer_dia_mm": 22.0, "width_mm": 7.0, "fdm_seat_od_mm": 22.15},
        "625": {"inner_dia_mm": 5.0, "outer_dia_mm": 16.0, "width_mm": 5.0, "fdm_seat_od_mm": 16.15},
        "6000": {"inner_dia_mm": 10.0, "outer_dia_mm": 26.0, "width_mm": 8.0, "fdm_seat_od_mm": 26.15},
        "6800": {"inner_dia_mm": 10.0, "outer_dia_mm": 19.0, "width_mm": 5.0, "fdm_seat_od_mm": 19.15},
        "MR105": {"inner_dia_mm": 5.0, "outer_dia_mm": 10.0, "width_mm": 4.0, "fdm_seat_od_mm": 10.15},
    },
    "fdm_clearances": {
        "press_fit_per_side_mm": 0.10,
        "snug_fit_per_side_mm": 0.20,
        "sliding_fit_per_side_mm": 0.35,
        "loose_lid_or_rail_per_side_mm": 0.50,
        "food_dough_tool_clearance_per_side_mm": 1.00,
        "min_structural_wall_mm": 2.0,
        "recommended_chamfer_bottom_elephant_foot_mm": 0.6,
        "max_unsupported_overhang_deg": 45,
    },
    "bambu_build_plates": {
        "A1_mini": {"x": 180, "y": 180, "z": 180},
        "A1_P1S_X1C": {"x": 256, "y": 256, "z": 256},
        "H2D": {"x": 350, "y": 320, "z": 325},
        "Large_300": {"x": 300, "y": 300, "z": 300},
    },
}


def main() -> int:
    parser = argparse.ArgumentParser(description="Lookup mechanical & FDM standards.")
    parser.add_argument("--query", default="", help="Keyword query")
    args = parser.parse_args()

    q = args.query.lower().strip()
    if not q:
        print(json.dumps(ENGINEERING_DB, ensure_ascii=False))
        return 0

    matched = {}
    for section, data in ENGINEERING_DB.items():
        if q in section.lower():
            matched[section] = data
            continue
        sub = {k: v for k, v in data.items() if q in k.lower() or q in json.dumps(v).lower()}
        if sub:
            matched[section] = sub

    print(json.dumps(matched if matched else ENGINEERING_DB, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
