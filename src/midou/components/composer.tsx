// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { Icon, type IconName } from "../icon";
import { useClickOutside, useOverlayEscape } from "../hooks";
import { easings, springs } from "../motion";
import { cx } from "../utils";
import { Spinner } from "./Button";
import { MarqueeText } from "./display";
import { Popover, Tooltip } from "./overlays";

/* ——— 1. SendButton：MIMI / MINA 多态发送与停止按钮 ——— */

export type SendButtonState = "idle" | "ready" | "streaming" | "loading";
export type SendButtonSize = "sm" | "md" | "lg";

const sendHeights: Record<SendButtonSize, string> = {
  sm: "h-[30px]",
  md: "h-[34px]",
  lg: "h-[38px]",
};

const sendWidths: Record<SendButtonSize, string> = {
  sm: "w-[30px]",
  md: "w-[34px]",
  lg: "w-[38px]",
};

const sendIconPx: Record<SendButtonSize, number> = {
  sm: 14,
  md: 15.5,
  lg: 17,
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
        "group/send relative inline-flex shrink-0 items-center justify-center rounded-full font-medium transition-[background-color,border-color,color,box-shadow,opacity] duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-accent-ring",
        sendHeights[size],
        isPill ? "gap-1.5 px-3.5 text-[12px]" : sendWidths[size],
        isIdle &&
          "cursor-not-allowed border border-line bg-well text-ink3/65 shadow-[var(--shadow-inset)]",
        isReady && "btn-primary cursor-pointer border border-transparent text-on-accent",
        isStreaming &&
          "cursor-pointer border border-transparent bg-ink text-canvas shadow-[0_2px_8px_rgba(0,0,0,0.2)] hover:opacity-90 dark:bg-ink dark:text-canvas",
        isLoading &&
          "cursor-wait border border-accent-line/60 bg-accent-soft text-accent",
        className,
      )}
    >
      {isStreaming && !isPill ? (
        <span
          aria-hidden="true"
          className="working-orbit pointer-events-none absolute -inset-[3px] rounded-full border-[1.5px] border-accent-fill/25 border-t-accent-fill"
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
              className="block rounded-[2.5px] bg-current"
              style={{
                width: Math.max(9, iconSize - 5),
                height: Math.max(9, iconSize - 5),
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
  const dim = size === "sm" ? "h-[30px] w-[30px]" : "h-[34px] w-[34px]";
  const iconPx = size === "sm" ? 15 : 16.5;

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
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color,box-shadow] duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-45",
        dim,
        open
          ? "border-accent-line bg-accent-soft text-accent shadow-[0_0_0_2px_var(--accent-soft)]"
          : "border-line-strong/75 bg-well/75 text-ink2 shadow-[var(--shadow-control)] hover:border-line-strong hover:bg-surface hover:text-ink dark:bg-white/[0.06] dark:border-white/[0.12] dark:hover:bg-white/[0.11]",
        className,
      )}
    >
      <motion.span
        animate={{ rotate: icon === "plus" && open ? 45 : 0 }}
        transition={springs.bouncy}
        className="inline-flex items-center justify-center"
      >
        <Icon name={icon} size={iconPx} weight={icon === "plus" ? "bold" : "regular"} />
      </motion.span>
      <AnimatePresence>
        {count > 0 ? (
          <motion.span
            key="count"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={springs.bouncy}
            className="num pointer-events-none absolute -right-1 -top-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-on-accent ring-[1.5px] ring-surface shadow-[0_1px_3px_rgba(0,0,0,0.22)]"
          >
            {count > 9 ? "9+" : count}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </motion.button>
  );

  if (tooltip && !disabled && !open) {
    return (
      <Tooltip content={tooltip} side="top">
        {button}
      </Tooltip>
    );
  }
  return button;
}

/* ——— 3. VoiceButton：语音输入按钮（聆听时展开为实时波形胶囊） ——— */

export type VoiceButtonState = "idle" | "listening" | "processing";

export function VoiceButton({
  state = "idle",
  duration,
  size = "md",
  label = "语音输入",
  stopLabel = "结束录音",
  onClick,
  disabled,
  className,
}: {
  state?: VoiceButtonState;
  duration?: string;
  size?: "sm" | "md";
  label?: string;
  stopLabel?: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const isListening = state === "listening";
  const isProcessing = state === "processing";
  const heightCls = size === "sm" ? "h-[30px]" : "h-[34px]";
  const idleWidthCls = size === "sm" ? "w-[30px]" : "w-[34px]";

  return (
    <motion.button
      layout
      type="button"
      disabled={disabled || isProcessing}
      aria-label={isListening ? stopLabel : label}
      onClick={onClick}
      whileTap={disabled || isProcessing ? undefined : { scale: 0.94 }}
      transition={springs.smooth}
      className={cx(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-full border transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-45",
        heightCls,
        isListening
          ? "border-accent-line bg-accent-soft px-3 text-accent shadow-[0_0_0_2px_var(--accent-soft)]"
          : isProcessing
            ? cx(idleWidthCls, "border-line bg-well text-ink2")
            : cx(
                idleWidthCls,
                "border-transparent bg-transparent text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink",
              ),
        className,
      )}
    >
      {isProcessing ? (
        <Spinner size={14} />
      ) : isListening ? (
        <>
          <span className="flex h-3.5 items-center gap-[2.5px]" aria-hidden="true">
            {[0, 0.14, 0.28, 0.4].map((delay, idx) => (
              <span
                key={idx}
                className="block h-3 w-[2.5px] rounded-full bg-accent-fill"
                style={{
                  animation: "wave-bar 0.88s ease-in-out infinite",
                  animationDelay: `${delay}s`,
                }}
              />
            ))}
          </span>
          {duration ? (
            <span className="num font-mono text-[11px] font-medium">{duration}</span>
          ) : null}
        </>
      ) : (
        <Icon name="microphone" size={size === "sm" ? 15 : 16.5} />
      )}
    </motion.button>
  );
}

/* ——— 4. ComposerToggle：输入框能力开关胶囊（联网 / MCP / 视觉 / 深度思考） ——— */

export function ComposerToggle({
  icon,
  label,
  active,
  onChange,
  badge,
  disabled,
  className,
}: {
  icon?: IconName;
  label: ReactNode;
  active: boolean;
  onChange: (next: boolean) => void;
  badge?: ReactNode;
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
        "inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-45",
        active
          ? "border-accent-line/75 bg-accent-soft text-accent"
          : "border-line bg-transparent text-ink2 hover:border-line-strong hover:bg-well/70 hover:text-ink",
        className,
      )}
    >
      {icon ? <Icon name={icon} size={13.5} weight={active ? "fill" : "duotone"} /> : null}
      <span>{label}</span>
      {badge !== undefined ? (
        <span
          className={cx(
            "num rounded-full px-1.5 py-px text-[10px] leading-none font-medium",
            active ? "bg-surface/80 text-accent" : "bg-well text-ink3",
          )}
        >
          {badge}
        </span>
      ) : null}
    </motion.button>
  );
}

/* ——— 5. ReasoningPicker：推理强度选择器（极高 / 高 / 中 / 低 / 关闭） ——— */

export interface ReasoningOption<T extends string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  /** 0-4，控制信号强度柱点亮数量与强调色浓度。 */
  level?: 0 | 1 | 2 | 3 | 4;
}

function EffortBars({ level = 2 }: { level?: 0 | 1 | 2 | 3 | 4 }) {
  const heights = [4, 7, 10, 12];
  return (
    <span className="inline-flex h-3 items-end gap-[1.8px]" aria-hidden="true">
      {heights.map((h, idx) => {
        const lit = level > idx;
        return (
          <span
            key={idx}
            className={cx(
              "block w-[2px] rounded-full transition-colors duration-150",
              lit ? "bg-current" : "bg-current opacity-22",
            )}
            style={{ height: h }}
          />
        );
      })}
    </span>
  );
}

export function ReasoningPicker<T extends string>({
  value,
  options,
  onChange,
  direction = "up",
  className,
}: {
  value: T;
  options: Array<ReasoningOption<T>>;
  onChange: (value: T) => void;
  direction?: "up" | "down";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside<HTMLDivElement>(close);
  useOverlayEscape(open, close);

  const selected = options.find((opt) => opt.value === value) ?? options[0];
  const level = selected?.level ?? 0;

  return (
    <div ref={ref} className={cx("relative inline-flex", className)}>
      <motion.button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        whileTap={{ scale: 0.95 }}
        transition={springs.tactile}
        onClick={() => setOpen((prev) => !prev)}
        className={cx(
          "inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-[background-color,border-color,color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
          level >= 3
            ? "border-accent-line/65 bg-accent-soft text-accent hover:bg-accent-soft-hover"
            : level >= 1
              ? "border-line-strong/70 bg-well/65 text-ink hover:bg-well"
              : "border-transparent bg-transparent text-ink3 hover:bg-well/70 hover:text-ink2",
        )}
      >
        <EffortBars level={level} />
        <span>{selected?.label}</span>
      </motion.button>

      <Popover
        open={open}
        direction={direction}
        className={cx(
          "absolute right-0 z-40 w-[216px]",
          direction === "up" ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]",
        )}
      >
        <div role="listbox" className="flex flex-col gap-0.5 p-0.5">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  close();
                }}
                className={cx(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors duration-100",
                  active
                    ? "bg-accent-soft text-ink"
                    : "text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink",
                )}
              >
                <span className={cx("shrink-0", active ? "text-accent" : "text-ink3")}>
                  <EffortBars level={opt.level ?? 0} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium leading-tight">
                    {opt.label}
                  </span>
                  {opt.description ? (
                    <span className="mt-0.5 block text-[10.5px] leading-tight text-ink3">
                      {opt.description}
                    </span>
                  ) : null}
                </span>
                {active ? (
                  <Icon name="check" size={12} weight="bold" className="shrink-0 text-accent" />
                ) : null}
              </button>
            );
          })}
        </div>
      </Popover>
    </div>
  );
}

/* ——— 6. ModelTrigger：紧凑模型切换触发器（带状态点与悬浮滚动全名） ——— */

export function ModelTrigger({
  name,
  badge,
  status = "ready",
  open = false,
  onClick,
  maxWidth = 210,
  className,
}: {
  name: string;
  badge?: ReactNode;
  status?: "ready" | "loading" | "offline";
  open?: boolean;
  onClick?: () => void;
  maxWidth?: number;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-expanded={open}
      aria-haspopup="listbox"
      whileTap={{ scale: 0.97 }}
      transition={springs.tactile}
      onClick={onClick}
      className={cx(
        "inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-[background-color,border-color,color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
        open
          ? "border-accent-line bg-accent-soft text-ink"
          : "border-transparent bg-transparent text-ink2 hover:border-line hover:bg-well/75 hover:text-ink",
        className,
      )}
    >
      {status === "loading" ? (
        <Spinner size={11} className="text-accent" />
      ) : (
        <span
          className={cx(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            status === "ready" ? "bg-good" : "bg-ink3/50",
          )}
        />
      )}
      <span className="min-w-0" style={{ maxWidth }}>
        <MarqueeText text={name} className="block text-[11.5px]" />
      </span>
      {badge ? (
        <span className="shrink-0 rounded-[4px] bg-well px-1 py-px font-mono text-[9.5px] text-ink3">
          {badge}
        </span>
      ) : null}
      <motion.span
        animate={{ rotate: open ? 180 : 0 }}
        transition={springs.snappy}
        className="inline-flex shrink-0 text-ink3"
      >
        <Icon name="chevronDown" size={11} />
      </motion.span>
    </motion.button>
  );
}

/* ——— 7. AttachmentChip：已添加附件胶囊/缩略卡 ——— */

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
  loading,
  onRemove,
  className,
}: {
  name: string;
  meta?: string;
  kind?: AttachmentKind;
  thumbnail?: string;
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
      {thumbnail ? (
        <img
          src={thumbnail}
          alt={name}
          className="h-7 w-7 shrink-0 rounded-[7px] border border-line object-cover"
        />
      ) : (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-line bg-surface text-accent">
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

/* ——— 8. Composer：MIMI / MINA 统一对话输入容器 ——— */

export function Composer({
  attachments,
  left,
  right,
  streaming = false,
  dragging = false,
  dropLabel = "松开以添加附件",
  className,
  children,
}: {
  attachments?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  streaming?: boolean;
  dragging?: boolean;
  dropLabel?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "relative w-full rounded-[20px] p-[1.5px] transition-[box-shadow] duration-200 focus-within:shadow-[0_0_0_3px_var(--accent-ring),var(--shadow-card)]",
        "shadow-[var(--shadow-card)]",
        className,
      )}
    >
      {/* 底边框与流光层（独立 overflow-hidden，不裁剪向上弹出的 Popover 菜单） */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[20px] bg-line-strong/80 transition-colors duration-200"
      >
        <motion.span
          initial={false}
          animate={{ opacity: streaming ? 1 : 0 }}
          transition={{ duration: 0.3, ease: easings.smooth }}
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <span
            className="animate-beam-spin block aspect-square w-[220%] shrink-0"
            style={{
              background:
                "conic-gradient(from 0deg, transparent 0deg, transparent 210deg, var(--accent-line) 270deg, var(--accent-fill) 315deg, transparent 360deg)",
            }}
          />
        </motion.span>
      </span>

      {/* 实体输入壳层 */}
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
              <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-3.5 py-2.5">
                {attachments}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div className="px-4 pb-2 pt-3">{children}</div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">{left}</div>
          <div className="flex flex-wrap items-center gap-1.5">{right}</div>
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
  );
}
