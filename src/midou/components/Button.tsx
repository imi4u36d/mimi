// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useState, type ButtonHTMLAttributes } from "react";
import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";

import { Icon, type IconName } from "../icon";
import { omitMotionConflicts, springs } from "../motion";
import { copyText, cx } from "../utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "soft" | "danger";
export type ButtonSize = "xs" | "sm" | "md" | "icon" | "iconMd" | "iconSm" | "iconXs";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  loading?: boolean;
  pill?: boolean;
}

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "btn-primary text-on-accent border border-transparent",
  secondary:
    "bg-surface text-ink border border-line-strong/80 shadow-[var(--shadow-control)] hover:bg-well/75 hover:border-line-strong dark:bg-white/[0.05] dark:border-white/[0.11] dark:hover:bg-white/[0.09] dark:hover:border-white/[0.18]",
  ghost:
    "bg-transparent text-ink2 border border-transparent hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink",
  soft:
    "bg-accent-soft text-accent border border-accent-line/70 hover:bg-accent-soft-hover hover:border-accent-line",
  danger:
    "bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] text-bad border border-[color-mix(in_oklab,var(--bad)_24%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)] hover:border-[color-mix(in_oklab,var(--bad)_34%,transparent)]",
};

const buttonSizes: Record<ButtonSize, string> = {
  xs: "h-[26px] px-2.5 text-[11.5px] rounded-[7px] gap-1",
  sm: "h-[30px] px-3 text-[12px] rounded-[8px] gap-1.5",
  md: "h-[34px] px-3.5 text-[13px] rounded-[9px] gap-1.5",
  icon: "h-[34px] w-[34px] rounded-[9px] justify-center",
  // 30px 方形：与 sm 档文字按钮同高，图标按钮不再被 px 撑成扁矩形。
  iconMd: "h-[30px] w-[30px] rounded-[8px] justify-center",
  iconSm: "h-[28px] w-[28px] rounded-[8px] justify-center",
  iconXs: "h-[24px] w-[24px] rounded-[7px] justify-center",
};

function buttonIconSize(size: ButtonSize): number {
  if (size === "xs" || size === "iconXs") return 12;
  if (size === "sm" || size === "iconMd" || size === "iconSm") return 13.5;
  return 15;
}

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cx("working-orbit shrink-0", className)}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeWidth="2.4"
      />
      <path
        d="M12 3a9 9 0 0 1 9 9"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  loading,
  pill,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  const iconPx = buttonIconSize(size);
  const isDisabled = Boolean(disabled || loading);
  const safeProps = omitMotionConflicts(rest as Record<string, unknown>);
  return (
    <motion.button
      whileTap={isDisabled ? undefined : { scale: 0.965 }}
      transition={springs.tactile}
      className={cx(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,opacity] duration-150 outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent-ring disabled:opacity-45 disabled:pointer-events-none",
        buttonVariants[variant],
        buttonSizes[size],
        pill && "!rounded-full",
        className,
      )}
      disabled={isDisabled}
      {...(safeProps as HTMLMotionProps<"button">)}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {loading ? (
          <motion.span
            key="spinner"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={springs.snappy}
            className="inline-flex shrink-0"
          >
            <Spinner size={Math.max(11, iconPx)} />
          </motion.span>
        ) : icon ? (
          <motion.span
            key={`icon-${icon}`}
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={springs.snappy}
            className="inline-flex shrink-0"
          >
            <Icon name={icon} size={iconPx} />
          </motion.span>
        ) : null}
      </AnimatePresence>
      {children}
    </motion.button>
  );
}

export function IconButton({
  icon,
  label,
  size = "iconSm",
  variant = "ghost",
  ...rest
}: Omit<ButtonProps, "children" | "icon"> & { icon: IconName; label: string }) {
  return (
    <Button
      size={size}
      variant={variant}
      icon={icon}
      title={label}
      aria-label={label}
      {...rest}
    />
  );
}

export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  size = "iconSm",
  className,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  size?: ButtonSize;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const iconPx = buttonIconSize(size);
  const hasLabel = size === "xs" || size === "sm" || size === "md";
  return (
    <Button
      variant="ghost"
      size={size}
      title={label}
      aria-label={label}
      className={cx(
        copied &&
          "bg-[color-mix(in_oklab,var(--good)_10%,transparent)] text-good hover:bg-[color-mix(in_oklab,var(--good)_14%,transparent)] hover:text-good",
        className,
      )}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        }
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="check"
            initial={{ opacity: 0, scale: 0.55, rotate: -18 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.55, rotate: 12 }}
            transition={springs.bouncy}
            className="inline-flex shrink-0"
          >
            <Icon name="check" size={iconPx} strokeWidth={2.2} />
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={springs.snappy}
            className="inline-flex shrink-0"
          >
            <Icon name="copy" size={iconPx} />
          </motion.span>
        )}
      </AnimatePresence>
      {hasLabel ? (
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={copied ? "copied-lbl" : "copy-lbl"}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.14 }}
          >
            {copied ? copiedLabel : label}
          </motion.span>
        </AnimatePresence>
      ) : null}
    </Button>
  );
}
