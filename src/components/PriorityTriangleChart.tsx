import React, { useCallback, useRef } from 'react';
import {
  PRIORITY_PRESETS,
  normalizePriorities,
  type PrintEstimate,
  type PrintPriorities,
  type RadarMetrics,
} from '../lib/printOptimizer';

export interface PriorityTriangleChartProps {
  priorities: PrintPriorities;
  radar: RadarMetrics;
  estimate: PrintEstimate;
  onChange: (next: PrintPriorities) => void;
}

// Equilateral triangle vertices inside SVG viewBox 0 0 260 226
const V_QUALITY = { x: 130, y: 24 }; // Top
const V_STRENGTH = { x: 26, y: 202 }; // Bottom-Left
const V_SPEED = { x: 234, y: 202 }; // Bottom-Right

function prioritiesToXY(p: PrintPriorities): { x: number; y: number } {
  const n = normalizePriorities(p);
  return {
    x: n.quality * V_QUALITY.x + n.strength * V_STRENGTH.x + n.speed * V_SPEED.x,
    y: n.quality * V_QUALITY.y + n.strength * V_STRENGTH.y + n.speed * V_SPEED.y,
  };
}

/**
 * Converts a point (px, py) in SVG coordinates to clamped barycentric weights (quality, strength, speed)
 * inside the equilateral triangle so dragging outside projects cleanly onto the nearest edge/vertex.
 */
function xyToPriorities(px: number, py: number): PrintPriorities {
  const x1 = V_QUALITY.x;
  const y1 = V_QUALITY.y;
  const x2 = V_STRENGTH.x;
  const y2 = V_STRENGTH.y;
  const x3 = V_SPEED.x;
  const y3 = V_SPEED.y;

  const detT = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
  let wQ = ((y2 - y3) * (px - x3) + (x3 - x2) * (py - y3)) / detT;
  let wR = ((y3 - y1) * (px - x3) + (x1 - x3) * (py - y3)) / detT;
  let wV = 1 - wQ - wR;

  // Project onto simplex (wQ >= 0, wR >= 0, wV >= 0, sum = 1)
  wQ = Math.max(0, wQ);
  wR = Math.max(0, wR);
  wV = Math.max(0, wV);
  const sum = wQ + wR + wV;
  if (sum <= 1e-6) {
    return { quality: 1 / 3, strength: 1 / 3, speed: 1 / 3 };
  }
  return {
    quality: wQ / sum,
    strength: wR / sum,
    speed: wV / sum,
  };
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `~${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `~${h}h ${m}m` : `~${h}h`;
}

// 5-axis radar chart helper
const RADAR_AXES: Array<{ key: keyof RadarMetrics; label: string; color: string }> = [
  { key: 'quality', label: 'Qualità', color: '#38bdf8' },
  { key: 'speed', label: 'Velocità', color: '#4ade80' },
  { key: 'efficiency', label: 'Risparmio', color: '#a78bfa' },
  { key: 'reliability', label: 'Affidabilità', color: '#fbbf24' },
  { key: 'strength', label: 'Resistenza', color: '#fb923c' },
];

function polarPoint(cx: number, cy: number, radius: number, index: number, total: number) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
  return {
    x: cx + radius * Math.cos(angle),
    y: cy + radius * Math.sin(angle),
  };
}

export const PriorityTriangleChart: React.FC<PriorityTriangleChartProps> = ({
  priorities,
  radar,
  estimate,
  onChange,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const norm = normalizePriorities(priorities);
  const handlePos = prioritiesToXY(norm);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const svgX = ((clientX - rect.left) / rect.width) * 260;
      const svgY = ((clientY - rect.top) / rect.height) * 226;
      onChange(xyToPriorities(svgX, svgY));
    },
    [onChange]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGCircleElement>) => {
    const step = 0.06;
    let next: PrintPriorities | null = null;
    if (e.key === 'ArrowUp') {
      next = { quality: norm.quality + step, strength: Math.max(0, norm.strength - step / 2), speed: Math.max(0, norm.speed - step / 2) };
    } else if (e.key === 'ArrowDown') {
      next = { quality: Math.max(0, norm.quality - step), strength: norm.strength + step / 2, speed: norm.speed + step / 2 };
    } else if (e.key === 'ArrowLeft') {
      next = { quality: norm.quality, strength: norm.strength + step, speed: Math.max(0, norm.speed - step) };
    } else if (e.key === 'ArrowRight') {
      next = { quality: norm.quality, strength: Math.max(0, norm.strength - step), speed: norm.speed + step };
    }
    if (next) {
      e.preventDefault();
      onChange(normalizePriorities(next));
    }
  };

  const qPct = Math.round(norm.quality * 100);
  const rPct = Math.round(norm.strength * 100);
  const vPct = Math.max(0, 100 - qPct - rPct);

  // Spider-web concentric rings inside the triangle (25%, 50%, 75%)
  const centroid = {
    x: (V_QUALITY.x + V_STRENGTH.x + V_SPEED.x) / 3,
    y: (V_QUALITY.y + V_STRENGTH.y + V_SPEED.y) / 3,
  };
  const webRings = [0.25, 0.5, 0.75, 1.0].map((scale) => {
    const pts = [V_QUALITY, V_STRENGTH, V_SPEED].map((v) => ({
      x: centroid.x + (v.x - centroid.x) * scale,
      y: centroid.y + (v.y - centroid.y) * scale,
    }));
    return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  });

  // 5-axis radar chart polygon
  const rCx = 105;
  const rCy = 92;
  const rMax = 60;
  const radarPolyPoints = RADAR_AXES.map((axis, idx) => {
    const val = Math.max(0.1, Math.min(1, radar[axis.key] / 100));
    const pt = polarPoint(rCx, rCy, rMax * val, idx, RADAR_AXES.length);
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
  }).join(' ');

  return (
    <div className="priority-widget">
      {/* Interactive Barycentric Spider Triangle */}
      <div className="triangle-stage">
        <svg
          ref={svgRef}
          viewBox="0 0 260 226"
          className="priority-triangle-svg"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          role="application"
          aria-label="Grafico a ragnatela interattivo per bilanciare Qualità, Resistenza e Velocità"
        >
          <defs>
            <linearGradient id="tri-glow" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
              <stop offset="50%" stopColor="#fb923c" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#4ade80" stopOpacity="0.22" />
            </linearGradient>
          </defs>

          {/* Outer fill */}
          <polygon
            points={`${V_QUALITY.x},${V_QUALITY.y} ${V_STRENGTH.x},${V_STRENGTH.y} ${V_SPEED.x},${V_SPEED.y}`}
            fill="url(#tri-glow)"
          />

          {/* Concentric spider-web triangles */}
          {webRings.map((pts, i) => (
            <polygon
              key={i}
              points={pts}
              fill="none"
              stroke={i === webRings.length - 1 ? '#526071' : '#2b3440'}
              strokeWidth={i === webRings.length - 1 ? 1.5 : 1}
              strokeDasharray={i < webRings.length - 1 ? '3 3' : undefined}
            />
          ))}

          {/* Spider-web spokes from centroid to vertices */}
          {[V_QUALITY, V_STRENGTH, V_SPEED].map((v, i) => (
            <line
              key={i}
              x1={centroid.x}
              y1={centroid.y}
              x2={v.x}
              y2={v.y}
              stroke="#334155"
              strokeWidth="1"
            />
          ))}

          {/* Dynamic connection lines from draggable handle to the 3 vertices */}
          <line
            x1={handlePos.x}
            y1={handlePos.y}
            x2={V_QUALITY.x}
            y2={V_QUALITY.y}
            stroke="#38bdf8"
            strokeWidth={1 + norm.quality * 2}
            strokeOpacity={0.25 + norm.quality * 0.7}
          />
          <line
            x1={handlePos.x}
            y1={handlePos.y}
            x2={V_STRENGTH.x}
            y2={V_STRENGTH.y}
            stroke="#fb923c"
            strokeWidth={1 + norm.strength * 2}
            strokeOpacity={0.25 + norm.strength * 0.7}
          />
          <line
            x1={handlePos.x}
            y1={handlePos.y}
            x2={V_SPEED.x}
            y2={V_SPEED.y}
            stroke="#4ade80"
            strokeWidth={1 + norm.speed * 2}
            strokeOpacity={0.25 + norm.speed * 0.7}
          />

          {/* Vertex dots */}
          <circle cx={V_QUALITY.x} cy={V_QUALITY.y} r="4.5" fill="#38bdf8" />
          <circle cx={V_STRENGTH.x} cy={V_STRENGTH.y} r="4.5" fill="#fb923c" />
          <circle cx={V_SPEED.x} cy={V_SPEED.y} r="4.5" fill="#4ade80" />

          {/* Vertex Labels + Percentages */}
          <text x={V_QUALITY.x} y="14" textAnchor="middle" className="tri-label tri-label-quality">
            Qualità {qPct}%
          </text>
          <text x="16" y="219" textAnchor="start" className="tri-label tri-label-strength">
            Resistenza {rPct}%
          </text>
          <text x="244" y="219" textAnchor="end" className="tri-label tri-label-speed">
            Velocità {vPct}%
          </text>

          {/* Draggable Indicator Handle */}
          <circle
            cx={handlePos.x}
            cy={handlePos.y}
            r="14"
            fill="#38bdf8"
            fillOpacity="0.18"
            className="tri-handle-halo"
          />
          <circle
            cx={handlePos.x}
            cy={handlePos.y}
            r="7.5"
            fill="#0f172a"
            stroke="#38bdf8"
            strokeWidth="2.8"
            className="tri-handle"
            tabIndex={0}
            role="slider"
            aria-label="Indicatore priorità stampa"
            aria-valuetext={`Qualità ${qPct}%, Resistenza ${rPct}%, Velocità ${vPct}%`}
            onKeyDown={handleKeyDown}
          />
        </svg>

        {/* Quick Preset Pills */}
        <div className="priority-presets-row" role="group" aria-label="Preset rapidi di stampa">
          {PRIORITY_PRESETS.map((preset) => {
            const dist =
              Math.abs(norm.strength - preset.priorities.strength) +
              Math.abs(norm.speed - preset.priorities.speed) +
              Math.abs(norm.quality - preset.priorities.quality);
            const isActive = dist < 0.08;
            return (
              <button
                key={preset.id}
                type="button"
                className={`btn-preset-chip ${isActive ? 'active' : ''}`}
                title={preset.shortDesc}
                onClick={() => onChange(preset.priorities)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live 5-Axis Spider Radar + KPI Readout */}
      <div className="radar-and-kpis">
        <svg
          viewBox="0 0 210 182"
          className="mini-radar-svg"
          aria-label="Profilo prestazionale a 5 assi"
        >
          {[0.33, 0.66, 1.0].map((ring, idx) => {
            const pts = RADAR_AXES.map((_, i) => {
              const pt = polarPoint(rCx, rCy, rMax * ring, i, RADAR_AXES.length);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            }).join(' ');
            return (
              <polygon
                key={idx}
                points={pts}
                fill="none"
                stroke="#2c3644"
                strokeWidth="1"
              />
            );
          })}
          {RADAR_AXES.map((axis, i) => {
            const outer = polarPoint(rCx, rCy, rMax, i, RADAR_AXES.length);
            const lbl = polarPoint(rCx, rCy, rMax + 17, i, RADAR_AXES.length);
            return (
              <g key={axis.key}>
                <line x1={rCx} y1={rCy} x2={outer.x} y2={outer.y} stroke="#2c3644" strokeWidth="1" />
                <text
                  x={lbl.x}
                  y={lbl.y + 3}
                  textAnchor="middle"
                  className="radar-axis-label"
                  fill={axis.color}
                >
                  {axis.label}
                </text>
              </g>
            );
          })}
          <polygon
            points={radarPolyPoints}
            fill="rgba(56, 189, 248, 0.24)"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {RADAR_AXES.map((axis, i) => {
            const val = Math.max(0.1, Math.min(1, radar[axis.key] / 100));
            const pt = polarPoint(rCx, rCy, rMax * val, i, RADAR_AXES.length);
            return <circle key={axis.key} cx={pt.x} cy={pt.y} r="3" fill={axis.color} />;
          })}
        </svg>

        <div className="estimate-kpi-grid" aria-label="Stime indicative di stampa">
          <div className="kpi-cell">
            <span className="kpi-label">Tempo stimato</span>
            <strong className="kpi-val">{formatDuration(estimate.estimatedMinutes)}</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Filamento tot.</span>
            <strong className="kpi-val">{estimate.totalGrams} g</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Costo stimato</span>
            <strong className="kpi-val">€ {estimate.estimatedCostEur.toFixed(2)}</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Layer / Cambi</span>
            <strong className="kpi-val">
              {estimate.layerCount} L{estimate.colorChanges > 0 ? ` · ${estimate.colorChanges} swaps` : ''}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
};
