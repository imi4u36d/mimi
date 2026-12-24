// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { isReducedMotion } from "./utils";

/// 进出场 Presence：open 变 false 后保持挂载 exitMs 毫秒播放退场动画，
/// 减少动效偏好下立即卸载。返回 mounted/state 供组件挂退场类名。
export function usePresence(open: boolean, exitMs = 180) {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<"open" | "closing">(open ? "open" : "closing");

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState("open");
      return;
    }
    if (!mounted) return;
    if (isReducedMotion()) {
      setMounted(false);
      return;
    }
    setState("closing");
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return { mounted, state };
}

/// 点击容器外部时关闭：返回要挂到容器上的 ref。
export function useClickOutside<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);
  return ref;
}

// Overlay layers: Escape may only reach the topmost overlay, otherwise one
// press closes a whole stack of them (command palette over a modal, a select
// over a dialog, ...). Layers register while they are open and pop on unmount.
const overlayStack: string[] = [];
let overlaySeq = 0;

function useOverlayLayer(active: boolean): () => boolean {
  const idRef = useRef("");
  if (!idRef.current) idRef.current = `overlay-${(overlaySeq += 1)}`;
  useLayoutEffect(() => {
    if (!active) return;
    const id = idRef.current;
    overlayStack.push(id);
    return () => {
      const index = overlayStack.lastIndexOf(id);
      if (index !== -1) overlayStack.splice(index, 1);
    };
  }, [active]);
  return useCallback(
    () => overlayStack[overlayStack.length - 1] === idRef.current,
    [],
  );
}

/// Escape 关闭：只响应最上层 overlay，避免一次按键掀翻整叠浮层。
/// 返回 isTop()，供焦点陷阱判断当前对话框是否仍是最上层。
export function useOverlayEscape(
  active: boolean,
  onClose: () => void,
  options?: { preventDefault?: boolean },
): () => boolean {
  const isTop = useOverlayLayer(active);
  const preventDefault = options?.preventDefault ?? false;
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // An IME candidate window uses Escape to cancel the composition; that
      // keystroke must not bubble up as a dismiss gesture.
      if (event.isComposing || event.keyCode === 229) return;
      if (!isTop()) return;
      if (preventDefault) event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, isTop, onClose, preventDefault]);
  return isTop;
}