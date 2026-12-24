// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useId, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { springs } from "../motion";
import { cx } from "../utils";
import { PulseDot } from "./display";

export type ThinkingVariant = "orbital" | "wave" | "shimmer";

/**
 * 本地 AI 推理 / 流式生成状态指示器：
 * - orbital: 精密旋转弧环 + 脉冲核心
 * - wave:    声波律动柱（适合语音/流式 token 吞吐）
 * - shimmer: 流光文字扫描（适合 Thinking / 深度思考折叠头）
 */
export function ThinkingIndicator({
  variant = "orbital",
  label = "Thinking…",
  meta,
  active = true,
  className,
}: {
  variant?: ThinkingVariant;
  label?: ReactNode;
  meta?: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div
        key={`${variant}-${active ? "on" : "off"}`}
        initial={{ opacity: 0, y: 2 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -2 }}
        transition={springs.snappy}
        className={cx(
          "inline-flex items-center gap-2.5 rounded-full border border-line bg-well/70 px-3 py-1.5 text-[12px]",
          className,
        )}
      >
        {variant === "orbital" ? (
          <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
            {active ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="working-orbit text-accent"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  strokeOpacity="0.18"
                  strokeWidth="2.4"
                />
                <path
                  d="M12 3a9 9 0 0 1 9 9"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            ) : null}
            <span
              className={cx(
                "absolute h-1.5 w-1.5 rounded-full",
                active ? "bg-accent-fill" : "bg-ink3/55",
              )}
            />
          </span>
        ) : variant === "wave" ? (
          <span className="flex h-3.5 items-center gap-[2.5px]" aria-hidden="true">
            {[0, 0.14, 0.28, 0.42].map((delay, idx) => (
              <span
                key={idx}
                className="block h-3 w-[2.5px] rounded-full bg-accent-fill"
                style={
                  active
                    ? {
                        animation: "wave-bar 0.95s ease-in-out infinite",
                        animationDelay: `${delay}s`,
                      }
                    : { transform: "scaleY(0.35)", opacity: 0.4 }
                }
              />
            ))}
          </span>
        ) : (
          <PulseDot size={6} color={active ? "var(--accent-fill)" : "var(--ink3)"} active={active} />
        )}

        <span
          className={cx(
            "font-medium whitespace-nowrap",
            variant === "shimmer" && active ? "ai-text-shimmer" : active ? "text-ink" : "text-ink3",
          )}
        >
          {label}
        </span>
        {meta ? (
          <span className="num border-l border-line pl-2 font-mono text-[11px] text-ink3">
            {meta}
          </span>
        ) : null}
      </motion.div>
    </AnimatePresence>
  );
}

export interface ResourceSegment {
  key: string;
  label: ReactNode;
  value: number;
  color?: string;
}

/**
 * 统一内存 / VRAM / KV-Cache 分段仪表条：
 * 弹簧驱动各分段宽度，高水位自动警示，附紧凑图例与总量读数。
 */
export function ResourceMeter({
  label,
  total,
  unit = "GB",
  value,
  segments,
  showLegend = true,
  className,
}: {
  label: ReactNode;
  total: number;
  unit?: string;
  value?: number;
  segments?: ResourceSegment[];
  showLegend?: boolean;
  className?: string;
}) {
  const safeTotal = total > 0 ? total : 1;
  const resolvedSegments: ResourceSegment[] =
    segments ??
    [
      {
        key: "used",
        label: "Used",
        value: value ?? 0,
        color:
          (value ?? 0) / safeTotal > 0.88
            ? "var(--bad)"
            : (value ?? 0) / safeTotal > 0.72
              ? "var(--warn)"
              : "var(--accent-fill)",
      },
    ];

  const defaultColors = [
    "var(--accent-fill)",
    "var(--info)",
    "var(--good)",
    "var(--warn)",
  ];

  const used = resolvedSegments.reduce((sum, seg) => sum + Math.max(0, seg.value), 0);
  const ratio = Math.min(1, used / safeTotal);

  return (
    <div className={cx("w-full", className)}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] font-medium text-ink">{label}</span>
        <span className="num font-mono text-[11.5px] text-ink3">
          <span className={cx("font-semibold", ratio > 0.88 ? "text-bad" : "text-ink")}>
            {used.toFixed(1)}
          </span>
          {" / "}
          {total.toFixed(total % 1 === 0 ? 0 : 1)} {unit}
          <span className="ml-1.5 text-ink3/80">({Math.round(ratio * 100)}%)</span>
        </span>
      </div>

      <div className="flex h-[8px] w-full gap-[2px] overflow-hidden rounded-full bg-well p-[1.5px] shadow-[var(--shadow-inset)]">
        {resolvedSegments.map((seg, idx) => {
          const pct = Math.min(100, Math.max(0, (seg.value / safeTotal) * 100));
          const color = seg.color ?? defaultColors[idx % defaultColors.length];
          return (
            <motion.div
              key={seg.key}
              initial={false}
              animate={{ width: `${pct}%` }}
              transition={springs.smooth}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{
                backgroundColor: color,
                minWidth: seg.value > 0 ? 4 : 0,
              }}
              title={`${typeof seg.label === "string" ? seg.label : seg.key}: ${seg.value.toFixed(1)} ${unit}`}
            />
          );
        })}
      </div>

      {showLegend && resolvedSegments.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {resolvedSegments.map((seg, idx) => {
            const color = seg.color ?? defaultColors[idx % defaultColors.length];
            return (
              <div key={seg.key} className="inline-flex items-center gap-1.5 text-[11px] text-ink2">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span>{seg.label}</span>
                <span className="num font-mono text-ink3">
                  {seg.value.toFixed(1)} {unit}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 轻量平滑趋势线（Sparkline）：用于 tok/s、延迟、GPU 利用率等实时指标卡。
 */
export function Sparkline({
  data,
  width = 112,
  height = 30,
  color = "var(--accent-fill)",
  live = true,
  className,
}: {
  data: number[];
  width?: number;
  height?: number;
  color?: string;
  live?: boolean;
  className?: string;
}) {
  const gradId = useId();
  if (data.length < 2) return null;

  const pad = 3;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;

  const points = data.map((val, idx) => {
    const x = pad + (idx / (data.length - 1)) * (width - pad * 2);
    const y = height - pad - ((val - min) / span) * (height - pad * 2);
    return { x, y };
  });

  // 平滑三次贝塞尔曲线路径
  let linePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const cxMid = ((prev.x + curr.x) / 2).toFixed(1);
    linePath += ` C ${cxMid} ${prev.y.toFixed(1)}, ${cxMid} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const last = points[points.length - 1];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cx("overflow-visible", className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {live ? (
        <>
          <circle
            cx={last.x}
            cy={last.y}
            r="4.5"
            fill={color}
            opacity="0.28"
          />
          <circle cx={last.x} cy={last.y} r="2.4" fill={color} />
        </>
      ) : null}
    </svg>
  );
}
