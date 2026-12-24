// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { HTMLAttributes, ReactNode } from "react";
import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";

import { Icon, type IconName } from "../icon";
import { easings, omitMotionConflicts, springs } from "../motion";
import { cx } from "../utils";
import { Metric, type Tone } from "./display";

export type CardVariant =
  | "default"
  | "well"
  | "glass"
  | "interactive"
  | "accent"
  | "dashed";
export type CardPadding = "none" | "sm" | "md" | "lg";

const cardVariants: Record<CardVariant, string> = {
  default: "surface-card",
  well: "bg-well border border-line shadow-[var(--shadow-inset)]",
  glass: "glass-panel",
  interactive: "surface-card-interactive cursor-pointer",
  accent: "surface-card-accent",
  dashed: "surface-card-dashed",
};

const cardPadding: Record<CardPadding, string> = {
  none: "",
  sm: "p-3.5",
  md: "p-5",
  lg: "p-6",
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  padding?: CardPadding;
  selected?: boolean;
}

export function Card({
  variant = "default",
  padding = "md",
  selected,
  className,
  children,
  ...rest
}: CardProps) {
  const classes = cx(
    "rounded-[var(--radius-card)]",
    cardVariants[variant],
    cardPadding[padding],
    selected && "!border-accent-line ring-2 ring-accent-ring",
    className,
  );

  if (variant === "interactive") {
    const safeProps = omitMotionConflicts(rest as Record<string, unknown>);
    return (
      <motion.div
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.992, y: 0 }}
        transition={springs.tactile}
        className={classes}
        {...(safeProps as HTMLMotionProps<"div">)}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <div className={classes} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-start justify-between gap-4 border-b border-line px-5 py-4", className)}>
      <div className="min-w-0">
        <div className="text-[14px] font-semibold tracking-[-0.015em] text-ink">
          {title}
        </div>
        {description ? (
          <div className="mt-0.5 text-[12px] leading-[1.45] text-ink3">
            {description}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

export function CardContent({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cx("p-5", className)}>{children}</div>;
}

export function CardFooter({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "flex items-center justify-end gap-2 border-t border-line bg-well/45 px-5 py-3.5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  delta?: ReactNode;
  deltaTone?: "good" | "bad" | "neutral";
  live?: boolean;
  sparkline?: ReactNode;
  icon?: IconName;
  footer?: ReactNode;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}

/**
 * 指标卡片：组合精密卡片表面、可选图标徽章、等宽 Metric 读数与趋势线。
 */
export function StatCard({
  label,
  value,
  unit,
  delta,
  deltaTone,
  live,
  sparkline,
  icon,
  footer,
  selected,
  onClick,
  className,
}: StatCardProps) {
  return (
    <Card
      variant={onClick ? "interactive" : "default"}
      padding="md"
      selected={selected}
      onClick={onClick}
      className={cx("flex h-full flex-col gap-3", className)}
    >
      <div className="flex items-start gap-3">
        {icon ? (
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-line bg-well/80 text-accent">
            <Icon name={icon} size={17} />
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <Metric
            label={label}
            value={value}
            unit={unit}
            delta={delta}
            deltaTone={deltaTone}
            live={live}
            sparkline={sparkline}
          />
        </div>
      </div>
      {footer ? (
        <div className="mt-auto border-t border-line/80 pt-2.5 text-[11.5px] text-ink3">
          {footer}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * 分组设置卡：macOS / mimi 风格分组标题 + 高质感内阴影分割行容器，配合 <Row> 使用。
 */
export function SettingsGroup({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("w-full", className)}>
      {title || description || actions ? (
        <div className="mb-2.5 flex items-end justify-between gap-4 px-0.5">
          <div className="min-w-0">
            {title ? (
              <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
                {title}
              </h3>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-[11.5px] leading-[1.45] text-ink3">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
      ) : null}
      <Card variant="default" padding="none" className="px-5 py-1">
        {children}
      </Card>
    </section>
  );
}

const calloutSurface: Record<Tone, string> = {
  neutral: "bg-well/75 border-line text-ink",
  accent: "bg-accent-soft/75 border-accent-line/65 text-ink",
  good: "bg-[color-mix(in_oklab,var(--good)_10%,transparent)] border-[color-mix(in_oklab,var(--good)_28%,transparent)] text-ink",
  bad: "bg-[color-mix(in_oklab,var(--bad)_9%,transparent)] border-[color-mix(in_oklab,var(--bad)_26%,transparent)] text-ink",
  warn: "bg-[color-mix(in_oklab,var(--warn)_11%,transparent)] border-[color-mix(in_oklab,var(--warn)_28%,transparent)] text-ink",
  info: "bg-[color-mix(in_oklab,var(--info)_9%,transparent)] border-[color-mix(in_oklab,var(--info)_26%,transparent)] text-ink",
};

const calloutIconColor: Record<Tone, string> = {
  neutral: "text-ink2",
  accent: "text-accent",
  good: "text-good",
  bad: "text-bad",
  warn: "text-warn",
  info: "text-info",
};

const calloutDefaultIcon: Record<Tone, IconName> = {
  neutral: "info",
  accent: "sparkles",
  good: "checkCircle",
  bad: "alertCircle",
  warn: "warning",
  info: "info",
};

/**
 * 语义提示横幅：用于模型警示、显存阈值提示或环境说明，支持平滑折叠关闭。
 */
export function Callout({
  tone = "info",
  icon,
  title,
  description,
  action,
  onDismiss,
  open = true,
  className,
}: {
  tone?: Tone;
  icon?: IconName;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  open?: boolean;
  className?: string;
}) {
  const iconName = icon ?? calloutDefaultIcon[tone];
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="callout"
          initial={{ opacity: 0, height: 0, y: -4 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -4 }}
          transition={{
            height: { duration: 0.24, ease: easings.smooth },
            opacity: { duration: 0.18, ease: easings.smooth },
            y: { duration: 0.18, ease: easings.out },
          }}
          className="overflow-hidden"
        >
          <div
            role="note"
            className={cx(
              "flex items-start gap-3 rounded-[12px] border px-4 py-3",
              calloutSurface[tone],
              className,
            )}
          >
            <span className={cx("mt-0.5 inline-flex shrink-0", calloutIconColor[tone])}>
              <Icon name={iconName} size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold leading-snug text-ink">
                {title}
              </div>
              {description ? (
                <div className="mt-0.5 text-[12px] leading-[1.5] text-ink2">
                  {description}
                </div>
              ) : null}
              {action ? <div className="mt-2.5">{action}</div> : null}
            </div>
            {onDismiss ? (
              <button
                type="button"
                aria-label="Dismiss"
                onClick={onDismiss}
                className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink3 transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] hover:text-ink"
              >
                <Icon name="close" size={12} />
              </button>
            ) : null}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
