// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// bowfin 自持的面板托盘（Tray*）组件，全部用 midou-ui 导出的通用原子/图表组装。
/// 忠实复刻此前由 midou-ui menubar 家族提供的 UI，渲染与迁移前逐像素一致；
/// midou-ui 不再下发这些业务复合组件。

import { Children, useEffect, useId, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  cx,
  easings,
  GlowFrame,
  Icon,
  type IconName,
  MarqueeText,
  MiniRing,
  type GaugeTone,
  Pill,
  PulseDot,
  Spinner,
  springs,
  type Tone,
} from "midou-ui";

/* ——— 1. MenuBarPanel：macOS / Tauri 菜单栏浮窗容器 ——— */

export function MenuBarPanel({
  width = 372,
  maxHeight = "min(82vh, 680px)",
  caret = true,
  glow = false,
  open = true,
  className,
  children,
}: {
  width?: number | string;
  maxHeight?: number | string;
  caret?: boolean;
  glow?: boolean;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const inner = (
    <div
      style={{ maxHeight }}
      className="tray-scroll relative z-10 flex flex-col gap-2.5 overflow-x-hidden overflow-y-auto rounded-[18.5px] p-3.5"
    >
      {children}
    </div>
  );

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="menubar-panel"
          initial={{ opacity: 0, y: -8, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.97 }}
          transition={springs.popover}
          style={{ width, maxWidth: "100%", transformOrigin: "top center" }}
          className={cx("relative flex flex-col", className)}
        >
          {caret ? (
            <span
              aria-hidden="true"
              className="mx-auto -mb-[7px] block h-3 w-3 rotate-45 rounded-tl-[2px] border-l border-t border-[var(--glass-border)] bg-[var(--glass-bg)]"
              style={{ zIndex: 1 }}
            />
          ) : null}
          {/* 始终挂载 GlowFrame，仅过渡光束 opacity，彻底消除启停时的尺寸形变与子树重挂载 */}
          <GlowFrame
            active={glow}
            radius={20}
            innerClassName="glass-panel !border-transparent rounded-[18.5px]"
          >
            {inner}
          </GlowFrame>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/* ——— 2. TrayHeader：菜单栏顶部状态头（引擎徽标 + 状态 + 长模型名滚动） ——— */

const statusToneColor: Record<Tone, string> = {
  neutral: "var(--ink3)",
  accent: "var(--accent-fill)",
  good: "var(--good)",
  bad: "var(--bad)",
  warn: "var(--warn)",
  info: "var(--info)",
};

export function TrayHeader({
  brand,
  title,
  status,
  statusTone = "good",
  pulse = true,
  subtitle,
  actions,
  className,
}: {
  brand?: ReactNode;
  title: ReactNode;
  status?: ReactNode;
  statusTone?: Tone;
  pulse?: boolean;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-center gap-3 px-1 pb-0.5 pt-0.5", className)}>
      {brand ? <div className="shrink-0">{brand}</div> : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[14.5px] font-bold tracking-[-0.02em] text-ink">
            {title}
          </span>
          {status ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-ink2">
              <PulseDot
                size={6}
                color={statusToneColor[statusTone]}
                active={pulse && (statusTone === "good" || statusTone === "accent")}
                className="[&>span]:transition-colors [&>span]:duration-200"
              />
              <motion.span
                key={typeof status === "string" ? status : "status"}
                initial={{ y: 3 }}
                animate={{ y: 0 }}
                transition={{ duration: 0.16, ease: easings.out }}
              >
                {status}
              </motion.span>
            </span>
          ) : null}
        </div>
        {subtitle ? (
          <MarqueeText
            text={subtitle}
            className="mt-0.5 block font-mono text-[11px] leading-[1.4] text-ink3"
          />
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}

/* ——— 3. TrayActionGrid / TrayActionButton：统一质感的快捷操作网格 ——— */

export function TrayActionGrid({
  cols = 2,
  className,
  children,
}: {
  cols?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx("grid gap-2", className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  );
}

export function TrayActionButton({
  icon,
  label,
  variant = "default",
  active,
  loading = false,
  disabled,
  onClick,
  className,
}: {
  icon: IconName;
  label: ReactNode;
  variant?: "default" | "accent" | "danger";
  active?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <motion.button
      type="button"
      disabled={isDisabled}
      onClick={onClick}
      whileTap={isDisabled ? undefined : { scale: 0.97 }}
      transition={springs.tactile}
      className={cx(
        "flex h-[36px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[11px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-45",
        variant === "accent"
          ? "border-accent-line/70 bg-accent-soft text-accent hover:bg-accent-soft-hover"
          : variant === "danger"
            ? "border-line bg-surface/80 text-ink2 shadow-[var(--shadow-control)] hover:border-[color-mix(in_oklab,var(--bad)_30%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] hover:text-bad dark:bg-white/[0.04]"
            : active
              ? "border-[color-mix(in_oklab,var(--good)_34%,transparent)] bg-[color-mix(in_oklab,var(--good)_10%,transparent)] text-good"
              : "border-line-strong/65 bg-surface text-ink shadow-[var(--shadow-control)] hover:border-line-strong hover:bg-well/70 dark:bg-white/[0.05] dark:hover:bg-white/[0.09]",
        className,
      )}
    >
      {loading ? (
        <motion.span
          key="spinner"
          initial={{ y: 3 }}
          animate={{ y: 0 }}
          transition={springs.snappy}
          className="flex shrink-0 items-center justify-center"
        >
          <Spinner size={13} className="shrink-0" />
        </motion.span>
      ) : (
        <motion.span
          key={icon}
          // 面板失焦自动隐藏：异步完成（启停/复制）可能在隐藏窗口挂载图标，
          // 去 opacity 仅留 scale（冻结时仅缩小、仍可见）。
          initial={{ scale: 0.8 }}
          animate={{ scale: 1 }}
          transition={springs.snappy}
          className="flex shrink-0 items-center justify-center"
        >
          <Icon
            name={icon}
            size={14.5}
            className={cx(
              "shrink-0",
              variant === "accent"
                ? "text-accent"
                : active
                  ? "text-good"
                  : undefined,
            )}
          />
        </motion.span>
      )}
      <motion.span
        key={typeof label === "string" ? label : "label"}
        initial={{ y: 2 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.14, ease: easings.out }}
        className="truncate"
      >
        {label}
      </motion.span>
    </motion.button>
  );
}

/* ——— 4. TrayTrendCard：实时速率趋势卡（解码速率 + 流体面积波） ——— */

function buildWavePaths(
  data: number[],
  viewW: number,
  height: number,
  padTop = 6,
  padBottom = 4,
) {
  if (data.length === 0) {
    return { linePath: "", areaPath: "", last: null as { x: number; y: number } | null };
  }
  const max = Math.max(1, ...data);
  const pts = data.map((v, idx) => {
    const x = data.length <= 1 ? viewW : (idx / (data.length - 1)) * viewW;
    const y =
      padTop +
      (1 - Math.max(0, v) / max) * Math.max(8, height - padTop - padBottom);
    return { x, y };
  });

  let linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    linePath += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  const areaPath =
    pts.length > 1
      ? `${linePath} L ${last.x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`
      : "";
  return { linePath, areaPath, last };
}

export function TrayTrendCard({
  icon,
  title,
  badge,
  meta,
  live = true,
  value,
  valueMuted = false,
  unit,
  data,
  height = 54,
  compact = false,
  color = "var(--accent-fill)",
  className,
}: {
  icon?: IconName;
  title: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
  live?: boolean;
  value: ReactNode;
  valueMuted?: boolean;
  unit?: ReactNode;
  data: number[];
  height?: number;
  compact?: boolean;
  color?: string;
  className?: string;
}) {
  const gradId = useId();
  const viewW = 320;
  const { linePath, areaPath, last } = buildWavePaths(
    data,
    viewW,
    height,
    compact ? 4 : 6,
    compact ? 3 : 4,
  );

  return (
    <div
      className={cx(
        "rounded-[14px] border border-line bg-well/55 dark:bg-white/[0.03]",
        compact ? "p-2.5" : "p-3",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {icon ? (
            <Icon
              name={icon}
              size={compact ? 14 : 15}
              className="shrink-0 text-ink2"
            />
          ) : null}
          <span className={cx("truncate font-medium text-ink2", compact ? "text-[11.5px]" : "text-[12px]")}>
            {title}
          </span>
          {badge ? (
            <motion.span
              key="live-badge"
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="inline-flex shrink-0 items-center"
            >
              <Pill tone={live ? "accent" : "neutral"} dot={live} pulse={live} className="!h-[18px] !px-1.5 !text-[10px]">
                {badge}
              </Pill>
            </motion.span>
          ) : null}
          {meta ? (
            <span className="num min-w-0 truncate text-[10px] font-medium text-ink3">
              {meta}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-baseline gap-1">
          <span
            className={cx(
              "num leading-none font-bold tracking-[-0.03em] transition-colors duration-200",
              compact ? "text-[20px]" : "text-[22px]",
              valueMuted ? "text-ink3" : "text-ink",
            )}
          >
            {value}
          </span>
          {unit ? (
            <motion.span
              key="unit"
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="text-[11px] font-medium text-ink3"
            >
              {unit}
            </motion.span>
          ) : null}
        </div>
      </div>

      <div className={cx("relative w-full", compact ? "mt-1.5" : "mt-2.5")} style={{ height }}>
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${viewW} ${height}`}
          preserveAspectRatio="none"
          className="block overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line
            x1="0"
            y1={height - 1}
            x2={viewW}
            y2={height - 1}
            stroke="var(--line)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}
          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        {live && last ? (
          <motion.span
            key="trend-pulse"
            initial={{ y: 3 }}
            animate={{ y: 0 }}
            transition={springs.snappy}
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={{
              right: -3,
              top: Math.max(0, Math.min(height - 6, last.y - 3)),
            }}
          >
            <PulseDot size={6} color={color} active />
          </motion.span>
        ) : null}
      </div>
    </div>
  );
}

/* ——— 5. TrayMetricTile：紧凑 2 列遥测磁贴（支持右置清晰 MiniRing 或迷你面积波） ——— */

export function TrayMetricTile({
  icon,
  title,
  badge,
  live = false,
  value,
  valueMuted = false,
  unit,
  detail,
  ring,
  sparkline,
  compact = false,
  className,
}: {
  icon?: IconName;
  title: ReactNode;
  badge?: ReactNode;
  live?: boolean;
  value?: ReactNode;
  valueMuted?: boolean;
  unit?: ReactNode;
  detail?: ReactNode;
  ring?: {
    value: number;
    max?: number;
    tone?: GaugeTone;
    label?: ReactNode;
    muted?: boolean;
  };
  sparkline?: {
    data: number[];
    live?: boolean;
    color?: string;
    height?: number;
  };
  compact?: boolean;
  className?: string;
}) {
  const sparkGradId = useId();
  const sparkH = sparkline?.height ?? 24;
  const sparkColor = sparkline?.color ?? "var(--accent-fill)";
  const sparkViewW = 180;
  const sparkWave = sparkline
    ? buildWavePaths(sparkline.data, sparkViewW, sparkH, 3, 2)
    : null;

  return (
    <div
      className={cx(
        "flex flex-col justify-between rounded-[14px] border border-line bg-well/55 dark:bg-white/[0.03]",
        compact ? "gap-1.5 p-2.5" : "gap-2 p-3",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {icon ? (
            <Icon name={icon} size={14} className="shrink-0 text-ink2" />
          ) : null}
          <span className="truncate text-[11.5px] font-medium text-ink2">{title}</span>
        </div>
        {badge ? (
          live ? (
            <motion.span
              key="badge-pill"
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="inline-flex shrink-0 items-center"
            >
              <Pill
                tone="accent"
                dot
                pulse
                className="!h-[17px] shrink-0 !px-1.5 !text-[9.5px]"
              >
                {badge}
              </Pill>
            </motion.span>
          ) : (
            <motion.span
              key="badge-text"
              initial={{ y: 3 }}
              animate={{ y: 0 }}
              transition={{ duration: 0.14, ease: easings.out }}
              className="shrink-0 text-[10px] font-medium text-accent"
            >
              {badge}
            </motion.span>
          )
        ) : null}
      </div>

      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0 flex-1">
          {value !== undefined ? (
            <div className="flex items-baseline gap-1">
              <span
                className={cx(
                  "num truncate leading-none font-bold tracking-[-0.025em] transition-colors duration-200",
                  compact ? "text-[17.5px]" : "text-[19px]",
                  valueMuted ? "text-ink3" : "text-ink",
                )}
              >
                {value}
              </span>
              {unit ? (
                <motion.span
                  key="unit"
                  initial={{ y: 4 }}
                  animate={{ y: 0 }}
                  transition={springs.snappy}
                  className="shrink-0 text-[10.5px] font-medium text-ink3"
                >
                  {unit}
                </motion.span>
              ) : null}
            </div>
          ) : null}
          {detail ? (
            <div className="mt-1 truncate text-[10.5px] leading-tight text-ink3">
              {detail}
            </div>
          ) : null}
        </div>
        {ring ? (
          <MiniRing
            value={ring.value}
            max={ring.max}
            size={compact ? 40 : 44}
            thickness={4}
            tone={ring.tone ?? "auto"}
            label={ring.label}
            muted={ring.muted ?? valueMuted}
          />
        ) : null}
      </div>

      {!ring && sparkline && sparkWave ? (
        <div className="relative w-full" style={{ height: sparkH }}>
          <svg
            width="100%"
            height={sparkH}
            viewBox={`0 0 ${sparkViewW} ${sparkH}`}
            preserveAspectRatio="none"
            className="block overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={sparkGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={sparkColor} stopOpacity="0.26" />
                <stop offset="100%" stopColor={sparkColor} stopOpacity="0" />
              </linearGradient>
            </defs>
            <line
              x1="0"
              y1={sparkH - 1}
              x2={sparkViewW}
              y2={sparkH - 1}
              stroke="var(--line)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            {sparkWave.areaPath ? (
              <path d={sparkWave.areaPath} fill={`url(#${sparkGradId})`} />
            ) : null}
            {sparkWave.linePath ? (
              <path
                d={sparkWave.linePath}
                fill="none"
                stroke={sparkColor}
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          {sparkline.live && sparkWave.last ? (
            <motion.span
              key="spark-pulse"
              initial={{ y: 3 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              aria-hidden="true"
              className="pointer-events-none absolute"
              style={{
                right: -2.5,
                top: Math.max(0, Math.min(sparkH - 5, sparkWave.last.y - 2.5)),
              }}
            >
              <PulseDot size={5} color={sparkColor} active />
            </motion.span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ——— 6. TraySessionList / TraySessionRow：活跃会话列表 ——— */

export function TraySessionList({
  title = "活跃会话",
  countLabel,
  statusRight,
  emptyLabel = "当前无进行中的推理会话",
  emptyIcon,
  maxVisible = 3,
  maxHeight = 220,
  fill = false,
  expandLabel = (hiddenCount) => `展开其余 ${hiddenCount} 个会话`,
  collapseLabel = "收起列表",
  children,
  className,
}: {
  title?: ReactNode;
  countLabel?: ReactNode;
  statusRight?: ReactNode;
  emptyLabel?: ReactNode;
  emptyIcon?: IconName;
  /** 折叠态最多显示的会话数；传 Infinity 则始终全部渲染在滚动容器内。 */
  maxVisible?: number;
  /** 展开态内部滚动区域最大高度（px）。 */
  maxHeight?: number;
  /** 填满固定高度浮窗（如 Tauri 菜单栏弹窗）剩余空间并启用内部滚动。 */
  fill?: boolean;
  expandLabel?: (hiddenCount: number) => ReactNode;
  collapseLabel?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const items = Children.toArray(children);
  const total = items.length;
  const hasItems = total > 0;
  const canFold = Number.isFinite(maxVisible) && total > maxVisible;

  useEffect(() => {
    if (!canFold && expanded) setExpanded(false);
  }, [canFold, expanded]);

  const visibleItems = canFold && !expanded ? items.slice(0, maxVisible) : items;
  const hiddenCount = Math.max(0, total - maxVisible);
  const shouldScroll = fill || expanded || !Number.isFinite(maxVisible);
  const applyMaxHeight = shouldScroll && !(fill && !canFold);

  return (
    <div
      className={cx(
        "rounded-[14px] border border-line bg-well/55 dark:bg-white/[0.03]",
        fill ? "flex min-h-0 flex-1 flex-col p-2.5" : "p-3",
        className,
      )}
    >
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-0.5">
        <span className="text-[12px] font-semibold text-ink">{title}</span>
        {countLabel ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-good">
            <PulseDot size={5} color="var(--good)" active={hasItems} />
            {countLabel}
          </span>
        ) : statusRight ? (
          <span className="text-[10.5px] text-ink3">{statusRight}</span>
        ) : null}
      </div>
      {hasItems ? (
        <motion.div
          key="session-rows"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={springs.gentle}
          className={cx("flex flex-col", fill && "min-h-0 flex-1")}
        >
          <motion.div
            layout={canFold ? true : undefined}
            transition={springs.gentle}
            style={applyMaxHeight ? { maxHeight } : undefined}
            className={cx(
              "flex flex-col gap-1.5",
              fill && "min-h-0 flex-1",
              shouldScroll && "tray-scroll overflow-y-auto pr-0.5",
            )}
          >
            <AnimatePresence initial={false}>{visibleItems}</AnimatePresence>
          </motion.div>
          {canFold ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-2 flex h-[28px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border border-line/80 bg-surface/70 text-[11px] font-medium text-ink2 transition-colors hover:border-line-strong hover:bg-surface hover:text-ink dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
            >
              <motion.span
                key={expanded ? "collapse" : `expand:${hiddenCount}`}
                initial={{ y: 2 }}
                animate={{ y: 0 }}
                transition={{ duration: 0.14, ease: easings.out }}
              >
                {expanded ? collapseLabel : expandLabel(hiddenCount)}
              </motion.span>
              <motion.span
                animate={{ rotate: expanded ? 180 : 0 }}
                transition={springs.snappy}
                className="inline-flex text-ink3"
              >
                <Icon name="chevronDown" size={11} />
              </motion.span>
            </button>
          ) : null}
        </motion.div>
      ) : fill ? (
        <motion.div
          key="empty-fill"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={springs.gentle}
          className="flex min-h-0 flex-1 items-center justify-center gap-1.5 px-2 py-2 text-center text-[11px] text-ink3"
        >
          {emptyIcon ? (
            <Icon name={emptyIcon} size={13} className="shrink-0 text-ink3/60" />
          ) : null}
          <span className="truncate">{emptyLabel}</span>
        </motion.div>
      ) : (
        <motion.div
          key="empty-inline"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={springs.gentle}
          className="py-3 text-center text-[11.5px] text-ink3"
        >
          {emptyLabel}
        </motion.div>
      )}
    </div>
  );
}

export function TraySessionRow({
  phase,
  phaseTone = "info",
  model,
  metaLeft,
  metaRight,
  metaRightMuted,
  active = true,
  onStop,
  stopLabel = "停止会话",
}: {
  phase: ReactNode;
  phaseTone?: Tone;
  model: string;
  metaLeft?: ReactNode;
  metaRight?: ReactNode;
  metaRightMuted?: boolean;
  active?: boolean;
  onStop?: () => void;
  stopLabel?: string;
}) {
  const rightMuted = metaRightMuted ?? metaRight === "—";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, height: 0, scale: 0.96, transition: { duration: 0.16 } }}
      transition={springs.snappy}
      className="group/sess flex shrink-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-2.5 py-2 shadow-[var(--shadow-control)]"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <PulseDot
            size={5.5}
            color={statusToneColor[phaseTone]}
            active={active}
          />
          <Pill tone={phaseTone} className="!h-[18px] !px-1.5 !text-[10px]">
            {phase}
          </Pill>
          <MarqueeText
            text={model}
            className="min-w-0 flex-1 font-mono text-[11.5px] font-medium text-ink"
          />
        </div>
        {metaLeft || metaRight ? (
          <div className="mt-1 flex items-center justify-between gap-2 pl-3 text-[10.5px] text-ink3">
            <span className="truncate">{metaLeft}</span>
            <span
              className={cx(
                "num shrink-0 font-mono font-medium",
                rightMuted ? "text-ink3/65" : "text-ink2",
              )}
            >
              {metaRight}
            </span>
          </div>
        ) : null}
      </div>
      {onStop ? (
        <button
          type="button"
          aria-label={stopLabel}
          title={stopLabel}
          onClick={onStop}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-ink3 opacity-70 transition-all hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad hover:opacity-100"
        >
          <Icon name="stop" size={11} weight="fill" />
        </button>
      ) : null}
    </motion.div>
  );
}
