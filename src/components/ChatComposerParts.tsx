// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// bowfin 自持的对话输入区控件，全部用 midou-ui 导出的通用原子组装。
/// 这里忠实复刻了此前由 midou-ui ai/composer 家族提供的 UI（按 bowfin 实际用量
/// 取舍），渲染与迁移前逐像素一致；midou-ui 不再下发这些业务复合组件。

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Icon,
  type IconName,
  Spinner,
  Tooltip,
  cx,
  easings,
  springs,
} from "midou-ui";

/* ——— 内部共享工具栏样式（Ghost-first + 克制着墨 + 同心圆角） ——— */

const TOOLBAR_GHOST =
  "border border-transparent bg-transparent text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink dark:hover:bg-white/[0.07]";

const TOOLBAR_ACTIVE =
  "border border-transparent bg-[color-mix(in_oklab,var(--accent-fill)_11%,transparent)] text-ink hover:bg-[color-mix(in_oklab,var(--accent-fill)_17%,transparent)] dark:bg-[color-mix(in_oklab,var(--accent-fill)_16%,transparent)] dark:hover:bg-[color-mix(in_oklab,var(--accent-fill)_23%,transparent)]";

const TOOLBAR_ACTIVE_ICON =
  "border border-transparent bg-[color-mix(in_oklab,var(--accent-fill)_12%,transparent)] text-accent";

const TOOLBAR_FOCUS =
  "outline-none focus-visible:ring-2 focus-visible:ring-accent-ring/65";


/* ——— 1. SendButton：MIMI / MINA 多态发送与停止按钮 ——— */

export type SendButtonState = "idle" | "ready" | "streaming" | "loading";
export type SendButtonSize = "sm" | "md" | "lg";

const sendHeights: Record<SendButtonSize, string> = {
  sm: "h-[28px]",
  md: "h-[30px]",
  lg: "h-[34px]",
};

const sendWidths: Record<SendButtonSize, string> = {
  sm: "w-[28px]",
  md: "w-[30px]",
  lg: "w-[34px]",
};

const sendIconPx: Record<SendButtonSize, number> = {
  sm: 13.5,
  md: 15,
  lg: 16.5,
};

export interface SendButtonProps {
  state?: SendButtonState;
  size?: SendButtonSize;
  shape?: "circle" | "pill";
  label?: string;
  stopLabel?: string;
  tooltip?: string;
  shortcut?: string;
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}

export function SendButton({
  state = "ready",
  size = "md",
  shape = "circle",
  label = "发送",
  stopLabel = "停止生成",
  tooltip,
  shortcut,
  disabled,
  onClick,
  className,
}: SendButtonProps) {
  const isIdle = state === "idle";
  const isReady = state === "ready";
  const isStreaming = state === "streaming";
  const isLoading = state === "loading";
  const isDisabled = Boolean(disabled || isIdle || isLoading);
  const isPill = shape === "pill";
  const iconSize = sendIconPx[size];

  const ariaLabel = isStreaming ? stopLabel : label;

  const button = (
    <motion.button
      type="button"
      disabled={isDisabled}
      aria-label={ariaLabel}
      onClick={onClick}
      whileHover={isDisabled ? undefined : { scale: 1.045 }}
      whileTap={isDisabled ? undefined : { scale: 0.92 }}
      transition={springs.tactile}
      className={cx(
        "group/send relative inline-flex shrink-0 items-center justify-center rounded-full font-medium transition-[background-color,border-color,color,box-shadow,opacity] duration-150",
        TOOLBAR_FOCUS,
        sendHeights[size],
        isPill ? "gap-1.5 px-3 text-[12px]" : sendWidths[size],
        isIdle &&
          "cursor-not-allowed border border-transparent bg-[color-mix(in_oklab,var(--ink)_6.5%,transparent)] text-ink3/55 dark:bg-white/[0.07] dark:text-ink3/50",
        isReady && "btn-primary cursor-pointer border border-transparent text-on-accent",
        isStreaming &&
          "cursor-pointer border border-transparent bg-[color-mix(in_oklab,var(--accent-fill)_58%,var(--ink))] text-canvas shadow-[0_2px_8px_rgba(0,0,0,0.2)] hover:opacity-90 dark:bg-[color-mix(in_oklab,var(--accent-fill)_85%,var(--ink))]",
        isLoading &&
          cx("cursor-wait", TOOLBAR_ACTIVE_ICON),
        className,
      )}
    >
      {isStreaming && !isPill ? (
        <span
          aria-hidden="true"
          className="working-orbit pointer-events-none absolute -inset-[2.5px] rounded-full border-[1.5px] border-accent-fill/75 border-t-accent-fill"
        />
      ) : null}

      <AnimatePresence mode="popLayout" initial={false}>
        {isLoading ? (
          <motion.span
            key="loading"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={springs.snappy}
            className="inline-flex items-center justify-center"
          >
            <Spinner size={iconSize} />
          </motion.span>
        ) : isStreaming ? (
          <motion.span
            key="stop"
            initial={{ opacity: 0, scale: 0.5, rotate: -15 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.5, rotate: 15 }}
            transition={springs.snappy}
            className="inline-flex items-center justify-center"
          >
            <span
              className="block rounded-[2px] bg-current"
              style={{
                width: Math.max(8, iconSize - 5.5),
                height: Math.max(8, iconSize - 5.5),
              }}
            />
          </motion.span>
        ) : (
          <motion.span
            key="arrow"
            initial={{ opacity: 0, y: 4, scale: 0.7 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.7 }}
            transition={springs.snappy}
            className={cx(
              "inline-flex items-center justify-center transition-transform duration-150",
              isReady && "group-hover/send:-translate-y-[1px]",
            )}
          >
            <Icon name="arrowUp" size={iconSize} weight="bold" />
          </motion.span>
        )}
      </AnimatePresence>

      {isPill ? (
        <span className="whitespace-nowrap">{isStreaming ? stopLabel : label}</span>
      ) : null}
    </motion.button>
  );

  if (tooltip && !isDisabled) {
    return (
      <Tooltip content={tooltip} shortcut={shortcut} side="top">
        {button}
      </Tooltip>
    );
  }
  return button;
}


/* ——— 2. AttachButton：附件按钮（打开时 + 旋转 45° + 数量徽标） ——— */

export interface AttachButtonProps {
  open?: boolean;
  count?: number;
  size?: "sm" | "md";
  icon?: "plus" | "paperclip";
  label?: string;
  tooltip?: string;
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}

export function AttachButton({
  open = false,
  count = 0,
  size = "md",
  icon = "plus",
  label = "添加附件",
  tooltip,
  disabled,
  onClick,
  className,
}: AttachButtonProps) {
  const dim =
    size === "sm"
      ? "h-[28px] w-[28px] rounded-[8px]"
      : "h-[30px] w-[30px] rounded-[9px]";
  const iconPx = size === "sm" ? 15 : 16;

  const button = (
    <motion.button
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-expanded={open}
      onClick={onClick}
      whileHover={disabled ? undefined : { scale: 1.04 }}
      whileTap={disabled ? undefined : { scale: 0.92 }}
      transition={springs.tactile}
      className={cx(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center transition-[background-color,border-color,color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-45",
        TOOLBAR_FOCUS,
        dim,
        open ? TOOLBAR_ACTIVE_ICON : TOOLBAR_GHOST,
        className,
      )}
    >
      <motion.span
        animate={{ rotate: icon === "plus" && open ? 45 : 0 }}
        transition={springs.bouncy}
        className="inline-flex items-center justify-center"
      >
        <Icon name={icon} size={iconPx} weight="regular" />
      </motion.span>
      <AnimatePresence>
        {count > 0 ? (
          <motion.span
            key="count"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={springs.bouncy}
            className="num pointer-events-none absolute -right-0.5 -top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-accent px-1 text-[9.5px] font-bold leading-none text-on-accent ring-[1.5px] ring-surface shadow-[0_1px_3px_rgba(0,0,0,0.18)]"
          >
            {count > 9 ? "9+" : count}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </motion.button>
  );

  if (tooltip) {
    return (
      <Tooltip content={tooltip} side="top" disabled={disabled || open}>
        {button}
      </Tooltip>
    );
  }
  return button;
}


/* ——— 4. ComposerToggle：输入框能力开关胶囊（联网 / MCP / 视觉 / 深度思考） ——— */

export function ComposerToggle({
  icon,
  label,
  active,
  onChange,
  badge,
  size = "md",
  disabled,
  className,
}: {
  icon?: IconName;
  label: ReactNode;
  active: boolean;
  onChange: (next: boolean) => void;
  badge?: ReactNode;
  /** sm=28px / md=30px（默认），与同档位 AttachButton / VoiceButton / ComposerAction / SendButton 严格等高。 */
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={() => onChange(!active)}
      whileTap={disabled ? undefined : { scale: 0.95 }}
      transition={springs.tactile}
      className={cx(
        "group/toggle inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-45",
        TOOLBAR_FOCUS,
        size === "sm"
          ? "h-[28px] rounded-[8px] px-2 text-[11.5px]"
          : "h-[30px] rounded-[9px] px-2.5 text-[12px]",
        active ? TOOLBAR_ACTIVE : TOOLBAR_GHOST,
        className,
      )}
    >
      {icon ? (
        <Icon
          name={icon}
          size={14.5}
          weight={active ? "bold" : "regular"}
          className={cx(
            "shrink-0 transition-colors",
            active ? "text-accent" : "text-ink2 group-hover/toggle:text-ink",
          )}
        />
      ) : null}
      <span>{label}</span>
      {badge !== undefined ? (
        <span
          className={cx(
            "num rounded-full px-1.5 py-px text-[10px] leading-none font-medium",
            active
              ? "bg-[color-mix(in_oklab,var(--accent-fill)_16%,transparent)] text-accent"
              : "bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] text-ink3",
          )}
        >
          {badge}
        </span>
      ) : null}
    </motion.button>
  );
}


export type AttachmentKind = "image" | "file" | "code" | "audio";

const attachmentIcon: Record<AttachmentKind, IconName> = {
  image: "image",
  file: "fileText",
  code: "code",
  audio: "waveform",
};

export function AttachmentChip({
  name,
  meta,
  kind = "file",
  thumbnail,
  preview,
  loading,
  onRemove,
  className,
}: {
  name: string;
  meta?: string;
  kind?: AttachmentKind;
  thumbnail?: string;
  preview?: ReactNode;
  loading?: boolean;
  onRemove?: () => void;
  className?: string;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.88, y: 2, transition: { duration: 0.14 } }}
      transition={springs.snappy}
      className={cx(
        "group/chip inline-flex max-w-[220px] items-center gap-2 rounded-[10px] border border-line bg-well/75 py-1.5 pl-1.5 pr-2 text-[11.5px] shadow-[var(--shadow-control)]",
        className,
      )}
    >
      {preview ? (
        <span className="shrink-0">{preview}</span>
      ) : thumbnail ? (
        <img
          src={thumbnail}
          alt={name}
          className="h-7 w-7 shrink-0 rounded-[7px] border border-line object-cover"
        />
      ) : (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-line bg-surface text-ink2">
          {loading ? (
            <Spinner size={13} />
          ) : (
            <Icon name={attachmentIcon[kind]} size={15} />
          )}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium leading-tight text-ink">{name}</div>
        {meta ? (
          <div className="mt-0.5 truncate font-mono text-[10px] leading-tight text-ink3">
            {meta}
          </div>
        ) : null}
      </div>
      {onRemove ? (
        <button
          type="button"
          aria-label={`移除 ${name}`}
          onClick={onRemove}
          className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink3 transition-colors hover:bg-surface hover:text-ink"
        >
          <Icon name="close" size={11} weight="bold" />
        </button>
      ) : null}
    </motion.div>
  );
}


/* ——— 8. Composer：MIMI / MINA 统一对话输入容器（复用 GlowFrame，无阴影扁平精密风） ——— */

export type ComposerGlowMode = "always" | "active" | "streaming" | "off";

export function Composer({
  attachments,
  left,
  right,
  streaming = false,
  glow = "always",
  dragging = false,
  dropLabel = "松开以添加附件",
  className,
  children,
}: {
  attachments?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  streaming?: boolean;
  /** 流光模式：always（常驻）/ active（聚焦或生成时）/ streaming（仅生成时）/ off（关闭）。 */
  glow?: ComposerGlowMode;
  dragging?: boolean;
  dropLabel?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [focused, setFocused] = useState(false);

  const glowActive =
    glow === "always"
      ? true
      : glow === "active"
        ? focused || streaming
        : glow === "streaming"
          ? streaming
          : false;

  return (
    <div
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
      className={cx("w-full", className)}
    >
      <div className="relative rounded-[20px] p-[1.5px]">
        {/* 轻量流式呼吸边框：静态渐变 + 纯 opacity 合成器动画，替代旋转
            conic-gradient 大图层，避免流式期间与本地推理争抢 GPU。 */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[20px] bg-line-strong/75"
        />
        <span
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute inset-0 rounded-[20px] transition-opacity duration-300",
            glowActive ? "mimi-streaming-border" : "opacity-0",
          )}
          style={{
            background:
              "linear-gradient(135deg, var(--accent-line), var(--accent-fill), var(--accent-line))",
          }}
        />
        <div className="relative z-10 flex flex-col rounded-[18.5px] bg-surface">
          <AnimatePresence initial={false}>
            {attachments ? (
              <motion.div
                key="attachments"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: easings.smooth }}
                className="overflow-hidden"
              >
                <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-3 py-2">
                  {/* chip 自带 AP：移除最后一个附件时容器在 exit 期间仍
                      挂载，chip 的出场动画得以播放（此前 chip 随外层三元
                      被连同卸载、exit 被吞）。 */}
                  <AnimatePresence initial={false}>
                    {attachments}
                  </AnimatePresence>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <div className="px-3.5 pb-1.5 pt-3">{children}</div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-2.5 pb-2.5 pt-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1">{left}</div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">{right}</div>
          </div>

          <AnimatePresence>
            {dragging ? (
              <motion.div
                key="drop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-[18.5px] border-2 border-dashed border-accent-line bg-[color-mix(in_oklab,var(--surface)_90%,var(--accent-soft))] text-[13px] font-semibold text-accent"
              >
                <Icon name="download" size={18} />
                <span>{dropLabel}</span>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
