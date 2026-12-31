// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 顶栏灵动岛消息通知的状态与调度层（零运行时依赖，可直接在 esbuild 内存脚本中单测）。
//
// 为什么自持而非沿用 midou-ui 的 Toaster：
// 1. 灵动岛需要单槽抢占队列、同文合并（×N）与队列轮转（+M），midou-ui 只提供扁平追加列表；
// 2. 报错/带操作/短确认需要分级时长与悬停精确剩余时长暂停；
// 3. 保持 toast / toast.success / toast.info / toast.warning / toast.error / toast.accent / toast.dismiss
//    与 midou-ui 同名签名，业务层只需改导入路径。

import type { ReactNode } from "react";
import type { IconName, Tone } from "midou-ui";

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

export interface ToastItem extends ToastOptions {
  id: string;
  tone: Tone;
  duration: number;
  /** 当前剩余展示时长（毫秒）；duration <= 0 时固定为 0。 */
  remaining: number;
  /** 当前轮次开始计时的时间戳；暂停或位于后台队列时为 null。 */
  startedAt: number | null;
  /** 同文合并计数。 */
  count: number;
  /** 每次合并递增，驱动 ×N 徽章重新弹跳。 */
  bumpSeq: number;
  /** 用于同文去重的键；含不透明 JSX 时为空串，避免误合并。 */
  dedupKey: string;
}

export type ToastIslandMode = "compact" | "inline-action" | "expanded";

export interface ToastClock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  clearTimeout: (handle: ReturnType<typeof globalThis.setTimeout>) => void;
}

const MAX_TOASTS = 5;
const MIN_RESUME_MS = 1000;
const COMPACT_MAX_CHARS = 28;
const INLINE_ACTION_MAX_CHARS = 24;

const defaultClock: ToastClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
};

let clock: ToastClock = defaultClock;
let seq = 0;
let items: ToastItem[] = [];
let paused = false;
let activeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
const listeners = new Set<() => void>();

export function extractToastText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  return "";
}

function isPlainTextNode(node: ReactNode | undefined): boolean {
  return node === undefined || node === null || typeof node === "string" || typeof node === "number";
}

function makeDedupKey(tone: Tone, title: ReactNode, description?: ReactNode): string {
  const titleText = extractToastText(title);
  if (!titleText || !isPlainTextNode(description)) return "";
  const descText = extractToastText(description);
  return `${tone}\0${titleText}\0${descText}`;
}

/** 决定灵动岛三种渲染形态：顶栏紧凑胶囊 / 带行内按钮胶囊 / 向下展开详情卡。 */
export function toastIslandMode(
  item: Pick<ToastItem, "tone" | "title" | "description" | "action">,
): ToastIslandMode {
  const descText = extractToastText(item.description);
  const hasDescription =
    item.description !== undefined &&
    item.description !== null &&
    (typeof item.description === "string" || typeof item.description === "number"
      ? descText.trim().length > 0
      : true);

  if (hasDescription) return "expanded";
  if (item.tone === "bad") return "expanded";

  const titleText = extractToastText(item.title);
  if (titleText.includes("\n")) return "expanded";

  if (item.action) {
    return titleText.length > 0 && titleText.length <= INLINE_ACTION_MAX_CHARS
      ? "inline-action"
      : "expanded";
  }

  return titleText.length > COMPACT_MAX_CHARS ? "expanded" : "compact";
}

/** 按语义与信息密度分级停留时长：报错更久，短确认干脆收起。 */
export function defaultToastDuration(
  options: Pick<ToastOptions, "title" | "description" | "action"> & { tone: Tone },
): number {
  if (options.tone === "bad") return 7000;
  if (options.action) return 6500;
  if (options.tone === "warn") return 5000;
  return toastIslandMode(options) === "expanded" ? 4800 : 3200;
}

function clearActiveTimer() {
  if (activeTimer !== null) {
    clock.clearTimeout(activeTimer);
    activeTimer = null;
  }
}

function emit() {
  listeners.forEach((listener) => listener());
}

function freezeActiveRemaining() {
  if (items.length === 0) return;
  const topIndex = items.length - 1;
  const top = items[topIndex];
  if (top.startedAt === null || top.duration <= 0) return;
  const elapsed = Math.max(0, clock.now() - top.startedAt);
  const remaining = Math.max(MIN_RESUME_MS, top.remaining - elapsed);
  items = [...items.slice(0, topIndex), { ...top, remaining, startedAt: null }];
}

function syncTimer() {
  clearActiveTimer();
  if (paused || items.length === 0) return;
  const topIndex = items.length - 1;
  const top = items[topIndex];
  if (top.duration <= 0) return;
  items = [...items.slice(0, topIndex), { ...top, startedAt: clock.now() }];
  const targetId = top.id;
  activeTimer = clock.setTimeout(() => {
    activeTimer = null;
    dismissToast(targetId);
  }, top.remaining);
}

function pushToast(options: ToastOptions): string {
  const tone: Tone = options.tone ?? "neutral";
  const duration =
    options.duration ??
    defaultToastDuration({
      tone,
      title: options.title,
      description: options.description,
      action: options.action,
    });
  const dedupKey = makeDedupKey(tone, options.title, options.description);

  clearActiveTimer();
  freezeActiveRemaining();

  let id: string;
  const existingByIdIndex = options.id ? items.findIndex((item) => item.id === options.id) : -1;
  const existingByKeyIndex =
    existingByIdIndex < 0 && dedupKey ? items.findIndex((item) => item.dedupKey === dedupKey) : -1;

  if (existingByIdIndex >= 0) {
    id = options.id!;
    const replacement: ToastItem = {
      ...options,
      id,
      tone,
      duration,
      remaining: duration,
      startedAt: null,
      count: 1,
      bumpSeq: 0,
      dedupKey,
    };
    items = [
      ...items.slice(0, existingByIdIndex),
      ...items.slice(existingByIdIndex + 1),
      replacement,
    ];
  } else if (existingByKeyIndex >= 0) {
    const prev = items[existingByKeyIndex];
    id = prev.id;
    const merged: ToastItem = {
      ...prev,
      title: options.title,
      description: options.description,
      icon: options.icon ?? prev.icon,
      action: options.action ?? prev.action,
      duration,
      remaining: duration,
      startedAt: null,
      count: prev.count + 1,
      bumpSeq: prev.bumpSeq + 1,
    };
    items = [
      ...items.slice(0, existingByKeyIndex),
      ...items.slice(existingByKeyIndex + 1),
      merged,
    ];
  } else {
    id = options.id ?? `mimi-toast-${(seq += 1)}`;
    const nextItem: ToastItem = {
      ...options,
      id,
      tone,
      duration,
      remaining: duration,
      startedAt: null,
      count: 1,
      bumpSeq: 0,
      dedupKey,
    };
    items = [...items, nextItem].slice(-MAX_TOASTS);
  }

  syncTimer();
  emit();
  return id;
}

export function dismissToast(id?: string): void {
  if (!id) {
    clearActiveTimer();
    items = [];
    paused = false;
    emit();
    return;
  }

  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return;

  const removingActive = index === items.length - 1;
  if (removingActive) clearActiveTimer();

  items = [...items.slice(0, index), ...items.slice(index + 1)];
  // 最后一条在悬停中被关闭时必须复位 paused，避免下一条新通知永远不自动消失。
  if (items.length === 0) paused = false;
  if (removingActive) syncTimer();
  emit();
}

export function rotateToasts(): void {
  if (items.length < 2) return;
  clearActiveTimer();
  freezeActiveRemaining();
  const top = items[items.length - 1];
  items = [top, ...items.slice(0, items.length - 1)];
  syncTimer();
  emit();
}

export function pauseToasts(): void {
  if (paused) return;
  paused = true;
  clearActiveTimer();
  freezeActiveRemaining();
  emit();
}

export function resumeToasts(): void {
  if (!paused) return;
  paused = false;
  syncTimer();
  emit();
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToastSnapshot(): ToastItem[] {
  return items;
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

/** 仅供 scripts/toast-selftest.mjs 注入伪时钟使用。 */
export function setToastClockForTests(nextClock?: ToastClock): void {
  clearActiveTimer();
  items = [];
  paused = false;
  seq = 0;
  clock = nextClock ?? defaultClock;
}
