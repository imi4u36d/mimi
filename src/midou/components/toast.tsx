// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { Icon, type IconName } from "../icon";
import { springs } from "../motion";
import { cx } from "../utils";
import type { Tone } from "./display";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  tone?: Tone;
  /** 毫秒；设 0 则不自动消失。 */
  duration?: number;
  icon?: IconName;
  action?: ToastAction;
}

interface ToastItem extends ToastOptions {
  id: string;
  duration: number;
  tone: Tone;
}

let toastSeq = 0;
let toastItems: ToastItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return toastItems;
}

function pushToast(options: ToastOptions): string {
  const id = options.id ?? `midou-toast-${(toastSeq += 1)}`;
  const item: ToastItem = {
    ...options,
    id,
    tone: options.tone ?? "neutral",
    duration: options.duration ?? 3600,
  };
  toastItems = [...toastItems.filter((t) => t.id !== id), item].slice(-5);
  emit();
  return id;
}

function dismissToast(id?: string) {
  if (!id) {
    toastItems = [];
  } else {
    toastItems = toastItems.filter((t) => t.id !== id);
  }
  emit();
}

export const toast = Object.assign(pushToast, {
  info: (title: ReactNode, description?: ReactNode) =>
    pushToast({ title, description, tone: "info", icon: "info" }),
  success: (title: ReactNode, description?: ReactNode) =>
    pushToast({ title, description, tone: "good", icon: "checkCircle" }),
  warning: (title: ReactNode, description?: ReactNode) =>
    pushToast({ title, description, tone: "warn", icon: "warning" }),
  error: (title: ReactNode, description?: ReactNode) =>
    pushToast({ title, description, tone: "bad", icon: "alertCircle" }),
  accent: (title: ReactNode, description?: ReactNode) =>
    pushToast({ title, description, tone: "accent", icon: "sparkles" }),
  dismiss: dismissToast,
});

export function useToast() {
  return { toast, dismiss: dismissToast };
}

const toneIcon: Record<Tone, IconName> = {
  neutral: "info",
  accent: "sparkles",
  good: "checkCircle",
  bad: "alertCircle",
  warn: "warning",
  info: "info",
};

const toneColor: Record<Tone, string> = {
  neutral: "text-ink2",
  accent: "text-accent",
  good: "text-good",
  bad: "text-bad",
  warn: "text-warn",
  info: "text-info",
};

const toneBar: Record<Tone, string> = {
  neutral: "bg-ink3/50",
  accent: "bg-accent-fill",
  good: "bg-good",
  bad: "bg-bad",
  warn: "bg-warn",
  info: "bg-info",
};

function ToastCard({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (item.duration <= 0 || paused) return;
    const timer = window.setTimeout(() => dismissToast(item.id), item.duration);
    return () => window.clearTimeout(timer);
  }, [item.id, item.duration, paused]);

  const iconName = item.icon ?? toneIcon[item.tone];

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.94, transition: { duration: 0.16 } }}
      transition={springs.popover}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      role="status"
      aria-live="polite"
      className="glass-panel pointer-events-auto relative flex w-[340px] max-w-[calc(100vw-32px)] items-start gap-3 overflow-hidden rounded-[13px] px-3.5 py-3"
    >
      <span className={cx("mt-0.5 inline-flex shrink-0", toneColor[item.tone])}>
        <Icon name={iconName} size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] font-semibold leading-snug text-ink">
          {item.title}
        </div>
        {item.description ? (
          <div className="mt-0.5 text-[11.5px] leading-[1.45] text-ink2">
            {item.description}
          </div>
        ) : null}
        {item.action ? (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              dismissToast(item.id);
            }}
            className="mt-2 inline-flex cursor-pointer items-center rounded-[6px] bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft-hover"
          >
            {item.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Close notification"
        onClick={() => dismissToast(item.id)}
        className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink3 transition-colors hover:bg-well hover:text-ink"
      >
        <Icon name="close" size={12} />
      </button>
      {item.duration > 0 ? (
        <motion.span
          key={paused ? "paused" : "running"}
          aria-hidden="true"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: paused ? 1 : 0 }}
          transition={{
            duration: paused ? 0 : item.duration / 1000,
            ease: "linear",
          }}
          style={{ transformOrigin: "left center" }}
          className={cx("absolute inset-x-0 bottom-0 h-[2px] opacity-65", toneBar[item.tone])}
        />
      ) : null}
    </motion.div>
  );
}

export type ToasterPosition = "bottom-right" | "bottom-center" | "top-right" | "top-center";

const toasterPositions: Record<ToasterPosition, string> = {
  "bottom-right": "bottom-5 right-5 items-end",
  "bottom-center": "bottom-5 left-1/2 -translate-x-1/2 items-center",
  "top-right": "top-5 right-5 items-end",
  "top-center": "top-5 left-1/2 -translate-x-1/2 items-center",
};

export function Toaster({
  position = "bottom-right",
  className,
}: {
  position?: ToasterPosition;
  className?: string;
}) {
  const items = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  return (
    <div
      className={cx(
        "pointer-events-none fixed z-[80] flex flex-col gap-2.5",
        toasterPositions[position],
        className,
      )}
    >
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </AnimatePresence>
    </div>
  );
}
