// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";

import { IconButton } from "./Button";
import { Icon, type IconName } from "../icon";
import { useOverlayEscape } from "../hooks";
import { easings, springs } from "../motion";
import { cx, focusableElements } from "../utils";

export function Collapsible({
  open,
  children,
  className,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="content"
          initial={{ height: 0, opacity: 0, y: -4 }}
          animate={{ height: "auto", opacity: 1, y: 0 }}
          exit={{ height: 0, opacity: 0, y: -4 }}
          transition={{
            height: { duration: 0.28, ease: easings.smooth },
            opacity: { duration: 0.2, ease: easings.smooth },
            y: { duration: 0.22, ease: easings.out },
          }}
          className="overflow-hidden"
        >
          <div className={className}>{children}</div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export const Popover = forwardRef<
  HTMLDivElement,
  {
    open: boolean;
    direction?: "down" | "up";
    className?: string;
    children: ReactNode;
  }
>(function Popover({ open, direction = "down", className, children }, ref) {
  const offsetY = direction === "up" ? 6 : -6;
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          ref={ref}
          data-native-overlay=""
          initial={{ opacity: 0, scale: 0.95, y: offsetY }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: offsetY * 0.5 }}
          transition={springs.popover}
          style={{
            transformOrigin: direction === "up" ? "bottom center" : "top center",
          }}
          className={cx("glass-panel overflow-hidden rounded-[12px] p-1", className)}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
});

export function MenuItem({
  icon,
  label,
  onClick,
  active,
  danger,
  disabled,
  shortcut,
  className,
}: {
  icon?: IconName;
  label: ReactNode;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.985 }}
      transition={springs.tactile}
      onClick={onClick}
      className={cx(
        "flex h-[31px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[12px] transition-colors duration-100 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
        disabled
          ? "cursor-not-allowed text-ink3/45"
          : danger
            ? "text-bad hover:bg-[color-mix(in_oklab,var(--bad)_10%,transparent)]"
            : active
              ? "bg-accent-soft font-medium text-ink"
              : "text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_6.5%,transparent)] hover:text-ink",
        className,
      )}
    >
      {icon ? (
        <Icon
          name={icon}
          size={13.5}
          className={cx(
            "shrink-0",
            danger ? "text-bad" : active ? "text-accent" : "text-ink3",
          )}
        />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active ? (
        <motion.span
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={springs.bouncy}
          className="inline-flex shrink-0 text-accent"
        >
          <Icon name="check" size={12} strokeWidth={2.2} />
        </motion.span>
      ) : null}
      {shortcut ? (
        <kbd className="kbd-cap shrink-0 rounded-[5px] px-1.5 py-[1px] font-mono text-[10px] leading-none text-ink3">
          {shortcut}
        </kbd>
      ) : null}
    </motion.button>
  );
}

export function MenuDivider() {
  return <div className="mx-1.5 my-1 h-px bg-line" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 py-1 text-[10.5px] font-medium tracking-[0.03em] text-ink3">
      {children}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
  closeLabel = "Close",
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  closeLabel?: string;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isTop = useOverlayEscape(open, onClose);

  // 记录触发打开模态框的元素，关闭时将焦点归还。
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    previousFocusRef.current =
      active instanceof HTMLElement && !dialogRef.current?.contains(active)
        ? active
        : null;
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = previousFocusRef.current;
    if (!dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true });
    }
    return () => {
      const active = document.activeElement;
      if (
        previous?.isConnected &&
        (!active || active === document.body || dialog.contains(active))
      ) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  // 键盘焦点陷阱：阻止焦点逃逸到最上层模态框之外。
  useEffect(() => {
    if (!open) return;
    const onFocusIn = (event: FocusEvent) => {
      if (!isTop()) return;
      const dialog = dialogRef.current;
      const target = event.target;
      if (!dialog || !(target instanceof Node) || dialog.contains(target)) return;
      dialog.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [open, isTop]);

  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || event.nativeEvent.isComposing) return;
    const dialog = dialogRef.current;
    const target = event.target;
    if (!dialog || !(target instanceof HTMLElement)) return;
    if (target.closest('[role="dialog"]') !== dialog) return;
    const items = focusableElements(dialog);
    if (items.length === 0) {
      event.preventDefault();
      dialog.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === dialog || active === first || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
          <motion.div
            key="scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="glass-scrim absolute inset-0"
            onClick={onClose}
          />
          <motion.div
            key="dialog"
            ref={dialogRef}
            tabIndex={-1}
            onKeyDown={trapTab}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={springs.gentle}
            className="relative flex max-h-[82vh] w-full flex-col overflow-hidden rounded-[18px] border border-line bg-surface shadow-[var(--shadow-float)] outline-none"
            style={{ maxWidth: width }}
            role="dialog"
            aria-modal="true"
          >
            {title ? (
              <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-line px-5">
                <div className="text-[14.5px] font-semibold tracking-[-0.015em] text-ink">
                  {title}
                </div>
                <IconButton icon="close" label={closeLabel} onClick={onClose} />
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-auto p-5">{children}</div>
            {footer ? (
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-well/55 px-5 py-3.5">
                {footer}
              </div>
            ) : null}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

export type TooltipSide = "top" | "bottom" | "left" | "right";

const tooltipPos: Record<TooltipSide, { className: string; x: number; y: number }> = {
  top: { className: "bottom-[calc(100%+7px)] left-1/2 -translate-x-1/2", x: 0, y: 4 },
  bottom: { className: "top-[calc(100%+7px)] left-1/2 -translate-x-1/2", x: 0, y: -4 },
  left: { className: "right-[calc(100%+7px)] top-1/2 -translate-y-1/2", x: 4, y: 0 },
  right: { className: "left-[calc(100%+7px)] top-1/2 -translate-y-1/2", x: -4, y: 0 },
};

/**
 * 轻量悬浮提示：支持上下左右四方向与可选快捷键徽标，带弹簧入场。
 */
export function Tooltip({
  content,
  shortcut,
  side = "top",
  delay = 180,
  disabled,
  className,
  children,
}: {
  content: ReactNode;
  shortcut?: string;
  side?: TooltipSide;
  delay?: number;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const show = () => {
    if (disabled) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(true), delay);
  };

  const hide = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setOpen(false);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const pos = tooltipPos[side];

  return (
    <span
      className={cx("relative inline-flex", className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      <AnimatePresence>
        {open && !disabled ? (
          <motion.span
            role="tooltip"
            initial={{ opacity: 0, scale: 0.92, x: pos.x, y: pos.y }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, x: pos.x * 0.6, y: pos.y * 0.6 }}
            transition={springs.popover}
            className={cx(
              "glass-panel pointer-events-none absolute z-50 inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap text-ink",
              pos.className,
            )}
          >
            <span>{content}</span>
            {shortcut ? (
              <kbd className="kbd-cap rounded-[4px] px-1 py-[1px] font-mono text-[9.5px] leading-none text-ink3">
                {shortcut}
              </kbd>
            ) : null}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}

export function Empty({
  icon = "spark",
  title,
  detail,
  action,
  className,
}: {
  icon?: IconName;
  title: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.gentle}
      className={cx("flex flex-col items-center justify-center px-6 py-16 text-center", className)}
    >
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] border border-line bg-well/80 text-accent shadow-[var(--shadow-inset)]">
        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-surface shadow-[var(--shadow-control)]">
          <Icon name={icon} size={18} />
        </div>
      </div>
      <div className="text-[14px] font-semibold tracking-[-0.01em] text-ink">{title}</div>
      {detail ? (
        <div className="mt-1.5 max-w-[380px] text-[12.5px] leading-5 text-ink3">{detail}</div>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </motion.div>
  );
}

export type DrawerSide = "right" | "left" | "bottom";
export type DrawerSize = "sm" | "md" | "lg" | number;

function resolveDrawerSize(side: DrawerSide, size: DrawerSize): number {
  if (typeof size === "number") return size;
  if (side === "bottom") {
    return size === "sm" ? 260 : size === "lg" ? 480 : 360;
  }
  return size === "sm" ? 320 : size === "lg" ? 560 : 420;
}

/**
 * 侧边 / 底部抽屉浮层：复用 glass-scrim、Escape 层级栈与焦点陷阱，
 * 适合参数检查器、日志详情、模型配置等大信息密度面板。
 */
export function Drawer({
  open,
  onClose,
  side = "right",
  size = "md",
  title,
  description,
  children,
  footer,
  closeLabel = "Close",
}: {
  open: boolean;
  onClose: () => void;
  side?: DrawerSide;
  size?: DrawerSize;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isTop = useOverlayEscape(open, onClose);
  const pxSize = resolveDrawerSize(side, size);

  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    previousFocusRef.current =
      active instanceof HTMLElement && !panelRef.current?.contains(active)
        ? active
        : null;
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previous = previousFocusRef.current;
    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
    return () => {
      const active = document.activeElement;
      if (
        previous?.isConnected &&
        (!active || active === document.body || panel.contains(active))
      ) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onFocusIn = (event: FocusEvent) => {
      if (!isTop()) return;
      const panel = panelRef.current;
      const target = event.target;
      if (!panel || !(target instanceof Node) || panel.contains(target)) return;
      panel.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [open, isTop]);

  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || event.nativeEvent.isComposing) return;
    const panel = panelRef.current;
    const target = event.target;
    if (!panel || !(target instanceof HTMLElement)) return;
    if (target.closest('[role="dialog"]') !== panel) return;
    const items = focusableElements(panel);
    if (items.length === 0) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === panel || active === first || !panel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  const motionOffset =
    side === "right"
      ? { x: "100%", y: 0 }
      : side === "left"
        ? { x: "-100%", y: 0 }
        : { x: 0, y: "100%" };

  const layoutClass =
    side === "right"
      ? "inset-y-0 right-0 h-full max-w-[92vw] border-l"
      : side === "left"
        ? "inset-y-0 left-0 h-full max-w-[92vw] border-r"
        : "inset-x-0 bottom-0 w-full max-h-[85vh] border-t rounded-t-[18px]";

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50">
          <motion.div
            key="scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="glass-scrim absolute inset-0"
            onClick={onClose}
          />
          <motion.div
            key="drawer"
            ref={panelRef}
            tabIndex={-1}
            onKeyDown={trapTab}
            role="dialog"
            aria-modal="true"
            initial={motionOffset}
            animate={{ x: 0, y: 0 }}
            exit={motionOffset}
            transition={springs.gentle}
            style={side === "bottom" ? { height: pxSize } : { width: pxSize }}
            className={cx(
              "fixed flex flex-col overflow-hidden border-line bg-surface shadow-[var(--shadow-float)] outline-none",
              layoutClass,
            )}
          >
            {title || description ? (
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div className="min-w-0">
                  {title ? (
                    <div className="text-[14.5px] font-semibold tracking-[-0.015em] text-ink">
                      {title}
                    </div>
                  ) : null}
                  {description ? (
                    <div className="mt-0.5 text-[12px] leading-[1.45] text-ink3">
                      {description}
                    </div>
                  ) : null}
                </div>
                <IconButton icon="close" label={closeLabel} onClick={onClose} />
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-auto p-5">{children}</div>
            {footer ? (
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-well/55 px-5 py-3.5">
                {footer}
              </div>
            ) : null}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
