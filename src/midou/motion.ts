// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";
import type { Transition } from "motion/react";

import { isReducedMotion } from "./utils";

/**
 * Midou 统一物理弹簧预设：
 * - tactile: 按钮与微交互按压回弹
 * - snappy:  开关、勾选、徽章切换
 * - smooth:  Segmented / Tabs / SwitcherList 滑动指示器
 * - popover: 菜单、Tooltip、下拉弹层进出场
 * - gentle:  模态框、卡片展开、面板过渡
 * - bouncy:  复制成功、状态确认等点缀性回弹
 */
export const springs = {
  tactile: { type: "spring", stiffness: 560, damping: 34, mass: 0.7 } satisfies Transition,
  snappy: { type: "spring", stiffness: 520, damping: 32, mass: 0.8 } satisfies Transition,
  smooth: { type: "spring", stiffness: 420, damping: 34, mass: 0.9 } satisfies Transition,
  popover: { type: "spring", stiffness: 480, damping: 32, mass: 0.75 } satisfies Transition,
  gentle: { type: "spring", stiffness: 320, damping: 30, mass: 0.95 } satisfies Transition,
  bouncy: { type: "spring", stiffness: 460, damping: 22, mass: 0.7 } satisfies Transition,
} as const;

export const easings = {
  smooth: [0.22, 1, 0.36, 1] as const,
  out: [0.16, 1, 0.3, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
};

export const durations = {
  instant: 0.12,
  fast: 0.18,
  normal: 0.24,
  slow: 0.36,
} as const;

/**
 * 响应式监听减少动效偏好：同时追踪系统 prefers-reduced-motion
 * 与根节点上的 .reduce-motion 类。
 */
export function useReducedMotionPreference(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => isReducedMotion());

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const sync = () => setReduced(isReducedMotion());
    sync();

    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    mql.addEventListener("change", sync);

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => {
      mql.removeEventListener("change", sync);
      observer.disconnect();
    };
  }, []);

  return reduced;
}

/**
 * 过滤掉与 motion/react HTMLMotionProps 签名冲突的原生事件属性，
 * 让公开组件继续保留 100% 兼容的标准 HTMLAttributes 类型。
 */
const CONFLICT_KEYS = [
  "onDrag",
  "onDragStart",
  "onDragEnd",
  "onAnimationStart",
  "onAnimationEnd",
  "onAnimationIteration",
] as const;

export function omitMotionConflicts<T extends Record<string, unknown>>(
  props: T,
): Omit<T, (typeof CONFLICT_KEYS)[number]> {
  const next: Record<string, unknown> = { ...props };
  for (const key of CONFLICT_KEYS) {
    if (key in next) delete next[key];
  }
  return next as Omit<T, (typeof CONFLICT_KEYS)[number]>;
}
