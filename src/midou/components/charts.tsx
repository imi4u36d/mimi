// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";

import { easings, springs, useReducedMotionPreference } from "../motion";
import { cx } from "../utils";
import { AnimatedNumber } from "./Motion";

const DEFAULT_PALETTE = [
  "var(--accent-fill)",
  "var(--warn)",
  "var(--good)",
  "var(--info)",
  "var(--bad)",
];

function useContainerSize(fallbackWidth = 520, fallbackHeight = 210) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: fallbackWidth, height: fallbackHeight });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      setSize((prev) => {
        const w = nextW > 0 ? nextW : prev.width;
        const h = nextH > 0 ? nextH : prev.height;
        return w === prev.width && h === prev.height ? prev : { width: w, height: h };
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, width: size.width, height: size.height };
}

function niceMax(raw: number): number {
  if (raw <= 0) return 10;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const scaled = raw / pow;
  if (scaled <= 1) return pow;
  if (scaled <= 2) return 2 * pow;
  if (scaled <= 5) return 5 * pow;
  return 10 * pow;
}

function smoothPath(points: Array<{ x: number; y: number }>, curved: boolean): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (curved) {
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    } else {
      d += ` L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
  }
  return d;
}

function shortAxisNum(value: number): string {
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(0)}K`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}K`;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

/* ——— 1. AreaChart：多系列平滑面积 / 折线图 ——— */

export interface ChartSeries {
  key: string;
  label: string;
  data: number[];
  color?: string;
}

export function AreaChart({
  labels,
  series,
  height = 210,
  unit = "",
  curved = true,
  showArea = true,
  showGrid = true,
  showLegend = true,
  formatValue,
  className,
}: {
  labels: string[];
  series: ChartSeries[];
  height?: number | "auto";
  unit?: string;
  curved?: boolean;
  showArea?: boolean;
  showGrid?: boolean;
  showLegend?: boolean;
  formatValue?: (v: number) => string;
  className?: string;
}) {
  const uid = useId();
  const reduced = useReducedMotionPreference();
  const isAutoHeight = height === "auto";
  const { ref, width, height: measuredHeight } = useContainerSize(540, isAutoHeight ? 140 : height);
  const chartH = isAutoHeight ? Math.max(72, measuredHeight) : height;
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = useMemo(
    () =>
      series
        .map((s, idx) => ({ ...s, color: s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length] }))
        .filter((s) => !hidden.has(s.key)),
    [series, hidden],
  );

  const pad = showGrid
    ? { top: 14, right: 14, bottom: 26, left: 42 }
    : { top: 8, right: 6, bottom: 20, left: 6 };
  const innerW = Math.max(80, width - pad.left - pad.right);
  const innerH = Math.max(40, chartH - pad.top - pad.bottom);

  const maxVal = useMemo(() => {
    const all = visibleSeries.flatMap((s) => s.data);
    return niceMax(Math.max(0, ...all) * 1.12);
  }, [visibleSeries]);

  const count = labels.length;
  const xAt = (idx: number) =>
    count <= 1 ? pad.left + innerW / 2 : pad.left + (idx / (count - 1)) * innerW;
  const yAt = (val: number) => pad.top + innerH - (Math.max(0, val) / maxVal) * innerH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxVal * t);
  const labelStride = count > 10 ? Math.ceil(count / 7) : 1;

  const fmt = (v: number) => (formatValue ? formatValue(v) : `${shortAxisNum(v)}${unit ? ` ${unit}` : ""}`);

  const toggleSeries = (key: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else if (series.length - next.size > 1) next.add(key);
      return next;
    });
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = event.clientX - rect.left - pad.left;
    if (count <= 0) return;
    const raw = count <= 1 ? 0 : Math.round((relX / innerW) * (count - 1));
    setHoverIdx(Math.max(0, Math.min(count - 1, raw)));
  };

  const hoverX = hoverIdx !== null ? xAt(hoverIdx) : 0;
  const flipTooltip = hoverX > width * 0.62;

  return (
    <div className={cx("w-full", isAutoHeight && "flex h-full min-h-0 flex-col", className)}>
      {showLegend && series.length > 0 ? (
        <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
          {series.map((s, idx) => {
            const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
            const isHidden = hidden.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => toggleSeries(s.key)}
                className={cx(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all duration-150",
                  isHidden
                    ? "border-line bg-transparent text-ink3/55 line-through"
                    : "border-line bg-well/75 text-ink2 hover:border-line-strong hover:text-ink",
                )}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: color, opacity: isHidden ? 0.35 : 1 }}
                />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        ref={ref}
        className={cx("relative w-full select-none", isAutoHeight && "min-h-0 flex-1")}
        style={isAutoHeight ? undefined : { height: chartH }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <svg width={width} height={chartH} className="block overflow-visible">
          <defs>
            {visibleSeries.map((s) => (
              <linearGradient
                key={s.key}
                id={`${uid}-grad-${s.key}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>

          {showGrid
            ? yTicks.map((tick, idx) => {
                const y = yAt(tick);
                return (
                  <g key={idx}>
                    <line
                      x1={pad.left}
                      y1={y}
                      x2={width - pad.right}
                      y2={y}
                      stroke="var(--line)"
                      strokeDasharray={idx === 0 ? undefined : "3 3"}
                    />
                    <text
                      x={pad.left - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="var(--ink3)"
                      fontSize="10"
                      className="num"
                    >
                      {shortAxisNum(tick)}
                    </text>
                  </g>
                );
              })
            : null}

          {labels.map((lbl, idx) => {
            if (idx % labelStride !== 0 && idx !== count - 1) return null;
            return (
              <text
                key={`${lbl}-${idx}`}
                x={xAt(idx)}
                y={chartH - 6}
                textAnchor="middle"
                fill="var(--ink3)"
                fontSize="10"
                className="num"
              >
                {lbl}
              </text>
            );
          })}

          {visibleSeries.map((s) => {
            const pts = s.data.slice(0, count).map((val, idx) => ({
              x: xAt(idx),
              y: yAt(val),
            }));
            const line = smoothPath(pts, curved);
            const area =
              pts.length > 0
                ? `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`
                : "";
            return (
              <g key={s.key}>
                {showArea && area ? (
                  <motion.path
                    d={area}
                    fill={`url(#${uid}-grad-${s.key})`}
                    initial={reduced ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.45, ease: easings.smooth }}
                  />
                ) : null}
                <motion.path
                  d={line}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={reduced ? false : { pathLength: 0, opacity: 0.25 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{
                    pathLength: { duration: 0.72, ease: easings.smooth },
                    opacity: { duration: 0.25 },
                  }}
                />
              </g>
            );
          })}

          {hoverIdx !== null ? (
            <g>
              <line
                x1={hoverX}
                y1={pad.top}
                x2={hoverX}
                y2={pad.top + innerH}
                stroke="var(--line-strong)"
                strokeDasharray="3 3"
              />
              {visibleSeries.map((s) => {
                const val = s.data[hoverIdx];
                if (val === undefined) return null;
                const cy = yAt(val);
                return (
                  <g key={s.key}>
                    <circle cx={hoverX} cy={cy} r="6.5" fill={s.color} opacity="0.22" />
                    <circle
                      cx={hoverX}
                      cy={cy}
                      r="3.5"
                      fill={s.color}
                      stroke="var(--surface)"
                      strokeWidth="1.75"
                    />
                  </g>
                );
              })}
            </g>
          ) : null}
        </svg>

        <AnimatePresence>
          {hoverIdx !== null ? (
            <motion.div
              key="tooltip"
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={springs.popover}
              className="glass-panel pointer-events-none absolute top-2 z-20 min-w-[144px] rounded-[11px] px-3 py-2 text-[11.5px]"
              style={
                flipTooltip
                  ? { right: Math.max(8, width - hoverX + 12) }
                  : { left: Math.min(width - 150, hoverX + 12) }
              }
            >
              <div className="mb-1.5 border-b border-line pb-1 font-mono text-[10.5px] font-medium text-ink3">
                {labels[hoverIdx]}
              </div>
              <div className="flex flex-col gap-1">
                {visibleSeries.map((s) => (
                  <div key={s.key} className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1.5 text-ink2">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: s.color }}
                      />
                      {s.label}
                    </span>
                    <span className="num font-mono font-semibold text-ink">
                      {fmt(s.data[hoverIdx] ?? 0)}
                    </span>
                  </div>
                ))}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ——— 2. BarChart：分组 / 堆叠柱状图 ——— */

export function BarChart({
  labels,
  series,
  height = 210,
  stacked = false,
  unit = "",
  showGrid = true,
  showLegend = true,
  formatValue,
  className,
}: {
  labels: string[];
  series: ChartSeries[];
  height?: number | "auto";
  stacked?: boolean;
  unit?: string;
  showGrid?: boolean;
  showLegend?: boolean;
  formatValue?: (v: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotionPreference();
  const isAutoHeight = height === "auto";
  const { ref, width, height: measuredHeight } = useContainerSize(540, isAutoHeight ? 140 : height);
  const chartH = isAutoHeight ? Math.max(72, measuredHeight) : height;
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = useMemo(
    () =>
      series
        .map((s, idx) => ({ ...s, color: s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length] }))
        .filter((s) => !hidden.has(s.key)),
    [series, hidden],
  );

  const pad = showGrid
    ? { top: 14, right: 14, bottom: 26, left: 42 }
    : { top: 8, right: 6, bottom: 20, left: 6 };
  const innerW = Math.max(80, width - pad.left - pad.right);
  const innerH = Math.max(40, chartH - pad.top - pad.bottom);

  const maxVal = useMemo(() => {
    if (labels.length === 0 || visibleSeries.length === 0) return 10;
    let max = 0;
    for (let i = 0; i < labels.length; i += 1) {
      if (stacked) {
        const sum = visibleSeries.reduce((acc, s) => acc + Math.max(0, s.data[i] ?? 0), 0);
        if (sum > max) max = sum;
      } else {
        for (const s of visibleSeries) {
          const val = Math.max(0, s.data[i] ?? 0);
          if (val > max) max = val;
        }
      }
    }
    return niceMax(max * 1.12);
  }, [labels.length, visibleSeries, stacked]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxVal * t);
  const yAt = (val: number) => pad.top + innerH - (Math.max(0, val) / maxVal) * innerH;
  const groupW = labels.length > 0 ? innerW / labels.length : innerW;
  const fmt = (v: number) => (formatValue ? formatValue(v) : `${shortAxisNum(v)}${unit ? ` ${unit}` : ""}`);

  const toggleSeries = (key: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else if (series.length - next.size > 1) next.add(key);
      return next;
    });
  };

  const hoverCenter = hoverIdx !== null ? pad.left + hoverIdx * groupW + groupW / 2 : 0;
  const flipTooltip = hoverCenter > width * 0.62;

  return (
    <div className={cx("w-full", isAutoHeight && "flex h-full min-h-0 flex-col", className)}>
      {showLegend && series.length > 0 ? (
        <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
          {series.map((s, idx) => {
            const color = s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
            const isHidden = hidden.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => toggleSeries(s.key)}
                className={cx(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all duration-150",
                  isHidden
                    ? "border-line bg-transparent text-ink3/55 line-through"
                    : "border-line bg-well/75 text-ink2 hover:border-line-strong hover:text-ink",
                )}
              >
                <span
                  className="h-2 w-2 rounded-[3px]"
                  style={{ backgroundColor: color, opacity: isHidden ? 0.35 : 1 }}
                />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        ref={ref}
        className={cx("relative w-full select-none", isAutoHeight && "min-h-0 flex-1")}
        style={isAutoHeight ? undefined : { height: chartH }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <svg width={width} height={chartH} className="block overflow-visible">
          {showGrid
            ? yTicks.map((tick, idx) => {
                const y = yAt(tick);
                return (
                  <g key={idx}>
                    <line
                      x1={pad.left}
                      y1={y}
                      x2={width - pad.right}
                      y2={y}
                      stroke="var(--line)"
                      strokeDasharray={idx === 0 ? undefined : "3 3"}
                    />
                    <text
                      x={pad.left - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="var(--ink3)"
                      fontSize="10"
                      className="num"
                    >
                      {shortAxisNum(tick)}
                    </text>
                  </g>
                );
              })
            : (
              <line
                x1={pad.left}
                y1={pad.top + innerH}
                x2={width - pad.right}
                y2={pad.top + innerH}
                stroke="var(--line)"
              />
            )}

          {labels.map((lbl, idx) => {
            const gx = pad.left + idx * groupW;
            const isHovered = hoverIdx === idx;
            const dimmed = hoverIdx !== null && !isHovered;
            const barZone = Math.min(groupW * 0.66, stacked ? 44 : Math.max(24, visibleSeries.length * 22));
            const startX = gx + (groupW - barZone) / 2;

            let stackAcc = 0;

            return (
              <g
                key={`${lbl}-${idx}`}
                onMouseEnter={() => setHoverIdx(idx)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={gx}
                  y={pad.top}
                  width={groupW}
                  height={innerH}
                  rx="8"
                  fill={isHovered ? "color-mix(in oklab, var(--ink) 4.5%, transparent)" : "transparent"}
                />

                {visibleSeries.map((s, sIdx) => {
                  const val = Math.max(0, s.data[idx] ?? 0);
                  const h = val > 0 ? Math.max(3, (val / maxVal) * innerH) : 0;
                  if (stacked) {
                    const y = pad.top + innerH - stackAcc - h;
                    stackAcc += h;
                    return (
                      <motion.rect
                        key={s.key}
                        x={startX}
                        width={barZone}
                        rx={sIdx === visibleSeries.length - 1 ? 5 : 2}
                        fill={s.color}
                        initial={reduced ? false : { y: pad.top + innerH, height: 0 }}
                        animate={{
                          y,
                          height: Math.max(0, h),
                          opacity: dimmed ? 0.38 : 1,
                        }}
                        transition={springs.gentle}
                      />
                    );
                  }
                  const gap = 4;
                  const bw = Math.max(
                    6,
                    (barZone - gap * (visibleSeries.length - 1)) / Math.max(1, visibleSeries.length),
                  );
                  const bx = startX + sIdx * (bw + gap);
                  const y = pad.top + innerH - h;
                  return (
                    <motion.rect
                      key={s.key}
                      x={bx}
                      width={bw}
                      rx="5"
                      fill={s.color}
                      initial={reduced ? false : { y: pad.top + innerH, height: 0 }}
                      animate={{
                        y,
                        height: Math.max(0, h),
                        opacity: dimmed ? 0.38 : 1,
                      }}
                      transition={springs.gentle}
                    />
                  );
                })}

                <text
                  x={gx + groupW / 2}
                  y={chartH - 6}
                  textAnchor="middle"
                  fill={isHovered ? "var(--ink)" : "var(--ink3)"}
                  fontSize="10.5"
                  fontWeight={isHovered ? 600 : 400}
                >
                  {lbl}
                </text>
              </g>
            );
          })}
        </svg>

        <AnimatePresence>
          {hoverIdx !== null ? (
            <motion.div
              key="tooltip"
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={springs.popover}
              className="glass-panel pointer-events-none absolute top-2 z-20 min-w-[152px] rounded-[11px] px-3 py-2 text-[11.5px]"
              style={
                flipTooltip
                  ? { right: Math.max(8, width - hoverCenter + 14) }
                  : { left: Math.min(width - 160, hoverCenter + 14) }
              }
            >
              <div className="mb-1.5 border-b border-line pb-1 text-[11px] font-semibold text-ink">
                {labels[hoverIdx]}
              </div>
              <div className="flex flex-col gap-1">
                {visibleSeries.map((s) => (
                  <div key={s.key} className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1.5 text-ink2">
                      <span
                        className="h-2 w-2 rounded-[3px]"
                        style={{ backgroundColor: s.color }}
                      />
                      {s.label}
                    </span>
                    <span className="num font-mono font-semibold text-ink">
                      {fmt(s.data[hoverIdx] ?? 0)}
                    </span>
                  </div>
                ))}
                {stacked && visibleSeries.length > 1 ? (
                  <div className="mt-1 flex items-center justify-between gap-4 border-t border-line pt-1 text-ink3">
                    <span>合计</span>
                    <span className="num font-mono font-semibold text-ink">
                      {fmt(visibleSeries.reduce((acc, s) => acc + (s.data[hoverIdx] ?? 0), 0))}
                    </span>
                  </div>
                ) : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ——— 3. DonutChart：交互式环形分布图 ——— */

export interface DonutSlice {
  key: string;
  label: string;
  value: number;
  color?: string;
}

export function DonutChart({
  data,
  size = 168,
  thickness = 18,
  centerLabel,
  centerValue,
  unit = "",
  showLegend = true,
  className,
}: {
  data: DonutSlice[];
  size?: number;
  thickness?: number;
  centerLabel?: ReactNode;
  centerValue?: ReactNode;
  unit?: string;
  showLegend?: boolean;
  className?: string;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const total = data.reduce((acc, item) => acc + Math.max(0, item.value), 0) || 1;
  const r = (size - thickness - 6) / 2;
  const cxPos = size / 2;
  const cyPos = size / 2;
  const circum = 2 * Math.PI * r;

  const slices = useMemo(() => {
    let offsetAcc = 0;
    return data.map((item, idx) => {
      const ratio = Math.max(0, item.value) / total;
      const len = ratio * circum;
      const startOffset = offsetAcc;
      offsetAcc += len;
      return {
        ...item,
        color: item.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length],
        ratio,
        len,
        startOffset,
      };
    });
  }, [data, total, circum]);

  const activeSlice = slices.find((s) => s.key === hoverKey) ?? null;

  return (
    <div className={cx("flex flex-wrap items-center gap-6", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={cxPos}
            cy={cyPos}
            r={r}
            fill="none"
            stroke="var(--well)"
            strokeWidth={thickness}
          />
          {slices.map((slice) => {
            const isActive = hoverKey === slice.key;
            const dimmed = hoverKey !== null && !isActive;
            const gap = slices.length > 1 ? 2.5 : 0;
            const drawLen = Math.max(0, slice.len - gap);
            return (
              <motion.circle
                key={slice.key}
                cx={cxPos}
                cy={cyPos}
                r={r}
                fill="none"
                stroke={slice.color}
                strokeLinecap="butt"
                initial={false}
                animate={{
                  strokeDasharray: `${drawLen} ${circum}`,
                  strokeDashoffset: -slice.startOffset,
                  strokeWidth: isActive ? thickness + 4 : thickness,
                  opacity: dimmed ? 0.35 : 1,
                }}
                transition={springs.smooth}
                onMouseEnter={() => setHoverKey(slice.key)}
                onMouseLeave={() => setHoverKey(null)}
                style={{ cursor: "pointer" }}
              />
            );
          })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          <AnimatePresence mode="wait" initial={false}>
            {activeSlice ? (
              <motion.div
                key={activeSlice.key}
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.14 }}
                className="flex flex-col items-center"
              >
                <span className="max-w-[96px] truncate text-[11px] font-medium text-ink3">
                  {activeSlice.label}
                </span>
                <span className="num mt-0.5 text-[20px] leading-none font-bold tracking-[-0.02em] text-ink">
                  {activeSlice.value.toFixed(activeSlice.value % 1 === 0 ? 0 : 1)}
                  {unit ? <span className="ml-0.5 text-[11px] font-medium text-ink3">{unit}</span> : null}
                </span>
                <span className="num mt-1 font-mono text-[10.5px] font-medium text-accent">
                  {Math.round(activeSlice.ratio * 100)}%
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="default"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.14 }}
                className="flex flex-col items-center"
              >
                {centerLabel ? (
                  <span className="text-[11px] font-medium text-ink3">{centerLabel}</span>
                ) : null}
                <span className="num mt-0.5 text-[21px] leading-none font-bold tracking-[-0.025em] text-ink">
                  {centerValue ?? `${total.toFixed(total % 1 === 0 ? 0 : 1)}${unit ? ` ${unit}` : ""}`}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {showLegend ? (
        <div className="flex min-w-[160px] flex-1 flex-col gap-1.5">
          {slices.map((slice) => {
            const isActive = hoverKey === slice.key;
            return (
              <div
                key={slice.key}
                onMouseEnter={() => setHoverKey(slice.key)}
                onMouseLeave={() => setHoverKey(null)}
                className={cx(
                  "flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5 text-[12px] transition-colors duration-150",
                  isActive ? "bg-well text-ink" : "text-ink2 hover:bg-well/60",
                )}
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="truncate font-medium">{slice.label}</span>
                </span>
                <span className="num shrink-0 font-mono text-[11.5px] text-ink3">
                  <span className="font-semibold text-ink">
                    {slice.value.toFixed(slice.value % 1 === 0 ? 0 : 1)}
                  </span>
                  {unit ? ` ${unit}` : ""}
                  <span className="ml-1.5 opacity-75">{Math.round(slice.ratio * 100)}%</span>
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ——— 4. RadialGauge：硬件负载仪表盘（270° 环形 / 180° 半圆） ——— */

export type GaugeTone = "accent" | "good" | "warn" | "bad" | "auto";

function resolveToneColor(ratio: number, tone: GaugeTone): string {
  if (tone === "accent") return "var(--accent-fill)";
  if (tone === "good") return "var(--good)";
  if (tone === "warn") return "var(--warn)";
  if (tone === "bad") return "var(--bad)";
  if (ratio >= 0.9) return "var(--bad)";
  if (ratio >= 0.75) return "var(--warn)";
  return "var(--accent-fill)";
}

export function RadialGauge({
  value,
  max = 100,
  label,
  unit = "%",
  size = 136,
  thickness = 11,
  arc = "ring",
  tone = "auto",
  className,
}: {
  value: number;
  max?: number;
  label?: ReactNode;
  unit?: string;
  size?: number;
  thickness?: number;
  arc?: "ring" | "semi";
  tone?: GaugeTone;
  className?: string;
}) {
  const ratio = Math.min(1, Math.max(0, value / (max || 1)));
  const color = resolveToneColor(ratio, tone);
  const sweepDeg = arc === "semi" ? 180 : 270;
  const startRotate = arc === "semi" ? 180 : 135;
  const r = (size - thickness - 6) / 2;
  const circum = 2 * Math.PI * r;
  const arcLen = circum * (sweepDeg / 360);
  const activeLen = arcLen * ratio;
  const svgHeight = arc === "semi" ? size * 0.62 : size;

  return (
    <div className={cx("inline-flex flex-col items-center", className)}>
      <div className="relative" style={{ width: size, height: svgHeight }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="block overflow-visible"
        >
          <g transform={`rotate(${startRotate} ${size / 2} ${size / 2})`}>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--well)"
              strokeWidth={thickness}
              strokeLinecap="round"
              strokeDasharray={`${arcLen} ${circum}`}
            />
            <motion.circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={thickness}
              strokeLinecap="round"
              initial={false}
              animate={{
                strokeDasharray: `${activeLen} ${circum}`,
                opacity: ratio > 0 ? 1 : 0,
              }}
              transition={springs.smooth}
              style={{ transition: "stroke 240ms ease" }}
            />
          </g>
        </svg>

        <div
          className={cx(
            "pointer-events-none absolute inset-0 flex flex-col items-center text-center",
            arc === "semi" ? "justify-end pb-1" : "justify-center",
          )}
        >
          <div className="flex items-baseline gap-0.5">
            <span className="num text-[24px] leading-none font-bold tracking-[-0.03em] text-ink">
              <AnimatedNumber value={value} decimals={value % 1 === 0 ? 0 : 1} />
            </span>
            {unit ? (
              <span className="text-[11px] font-medium text-ink3">{unit}</span>
            ) : null}
          </div>
          {label && arc === "ring" ? (
            <span className="mt-1 text-[11px] font-medium text-ink3">{label}</span>
          ) : null}
        </div>
      </div>
      {label && arc === "semi" ? (
        <span className="mt-1.5 text-[11.5px] font-medium text-ink3">{label}</span>
      ) : null}
    </div>
  );
}

/* ——— 5. MiniRing：超紧凑状态进度环（适配菜单栏弹窗，内部充足留白） ——— */

export function MiniRing({
  value,
  max = 100,
  size = 44,
  thickness = 4,
  tone = "auto",
  showValue = true,
  label,
  muted = false,
  className,
}: {
  value: number;
  max?: number;
  size?: number;
  thickness?: number;
  tone?: GaugeTone;
  showValue?: boolean;
  label?: ReactNode;
  muted?: boolean;
  className?: string;
}) {
  const ratio = Math.min(1, Math.max(0, value / (max || 1)));
  const pct = Math.round(ratio * 100);
  const color = resolveToneColor(ratio, tone);
  const r = (size - thickness - 2) / 2;
  const circum = 2 * Math.PI * r;
  const drawLen = circum * ratio;

  return (
    <span
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--line-strong)"
          strokeOpacity="0.45"
          strokeWidth={thickness}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={thickness}
          strokeLinecap="round"
          initial={false}
          animate={{
            strokeDasharray: `${drawLen} ${circum}`,
            opacity: ratio > 0 ? 1 : 0,
          }}
          transition={springs.smooth}
          style={{ transition: "stroke 240ms ease" }}
        />
      </svg>
      {showValue ? (
        <span
          className={cx(
            "num pointer-events-none absolute text-[10px] leading-none font-semibold tracking-[-0.02em]",
            muted ? "text-ink3" : "text-ink",
          )}
        >
          {label ?? `${pct}%`}
        </span>
      ) : null}
    </span>
  );
}

/* ——— 6. HeatmapChart：推理活跃热力矩阵 ——— */

export interface HeatmapCell {
  label: string;
  value: number;
}

export function HeatmapChart({
  data,
  rows = 7,
  cellSize = 14,
  gap = 4,
  unit = "",
  showLegend = true,
  className,
}: {
  data: HeatmapCell[];
  rows?: number;
  cellSize?: number;
  gap?: number;
  unit?: string;
  showLegend?: boolean;
  className?: string;
}) {
  const [hovered, setHovered] = useState<{ cell: HeatmapCell; x: number; y: number } | null>(null);
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  const cols = Math.ceil(data.length / rows);

  const cellColor = (value: number): string => {
    if (value <= 0) return "var(--well)";
    const ratio = value / maxVal;
    if (ratio < 0.25) return "color-mix(in oklab, var(--accent-fill) 24%, var(--well))";
    if (ratio < 0.5) return "color-mix(in oklab, var(--accent-fill) 48%, var(--well))";
    if (ratio < 0.78) return "color-mix(in oklab, var(--accent-fill) 74%, var(--well))";
    return "var(--accent-fill)";
  };

  return (
    <div className={cx("relative w-full", className)}>
      <div className="overflow-x-auto pb-1">
        <div
          className="inline-grid"
          style={{
            gridAutoFlow: "column",
            gridTemplateRows: `repeat(${rows}, ${cellSize}px)`,
            gridTemplateColumns: `repeat(${cols}, ${cellSize}px)`,
            gap,
          }}
        >
          {data.map((cell, idx) => (
            <motion.button
              key={`${cell.label}-${idx}`}
              type="button"
              aria-label={`${cell.label}: ${cell.value}${unit ? ` ${unit}` : ""}`}
              whileHover={{ scale: 1.24 }}
              transition={springs.snappy}
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const parent = e.currentTarget.closest(".relative")?.getBoundingClientRect();
                if (!parent) return;
                setHovered({
                  cell,
                  x: rect.left - parent.left + rect.width / 2,
                  y: rect.top - parent.top,
                });
              }}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer rounded-[3.5px] border border-line/40 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring"
              style={{
                width: cellSize,
                height: cellSize,
                backgroundColor: cellColor(cell.value),
              }}
            />
          ))}
        </div>
      </div>

      {showLegend ? (
        <div className="mt-2.5 flex items-center justify-end gap-1.5 text-[10.5px] text-ink3">
          <span>少</span>
          {[0, 0.2, 0.45, 0.7, 1].map((t) => (
            <span
              key={t}
              className="block rounded-[3px] border border-line/40"
              style={{
                width: Math.max(9, cellSize - 3),
                height: Math.max(9, cellSize - 3),
                backgroundColor:
                  t === 0
                    ? "var(--well)"
                    : `color-mix(in oklab, var(--accent-fill) ${Math.round(t * 100)}%, var(--well))`,
              }}
            />
          ))}
          <span>多</span>
        </div>
      ) : null}

      <AnimatePresence>
        {hovered ? (
          <motion.div
            key="heat-tip"
            initial={{ opacity: 0, y: 3, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={springs.popover}
            className="glass-panel pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full rounded-[8px] px-2.5 py-1 text-[11px] whitespace-nowrap"
            style={{ left: hovered.x, top: Math.max(0, hovered.y - 8) }}
          >
            <span className="text-ink3">{hovered.cell.label}</span>
            <span className="mx-1.5 text-line-strong">·</span>
            <span className="num font-mono font-semibold text-ink">
              {hovered.cell.value}
              {unit ? ` ${unit}` : ""}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
