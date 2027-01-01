// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { RateSample } from "./types";
import { dateKey } from "./format";
import i18n from "../i18n";
import type { UsageDay } from "./types";

/// 三价折算（¥）：未命中输入按输入价、命中缓存按输入价×折扣、输出按输出价。
/// 与 src-tauri/src/metrics.rs 的 savings_yuan 是同一公式，改动需同步；
/// Rust 侧配了单元测试，这里是前端两处（已节省卡、近 7 日堆叠图）的唯一实现。
export function estimateSavings(
  promptTokens: number,
  cachedTokens: number,
  completionTokens: number,
  inputPrice: number,
  outputPrice: number,
  cacheDiscount: number,
): number {
  const cached = Math.min(cachedTokens, promptTokens);
  return (
    ((promptTokens - cached) / 1_000_000) * inputPrice +
    (cached / 1_000_000) * inputPrice * cacheDiscount +
    (completionTokens / 1_000_000) * outputPrice
  );
}

export interface DayActivityPoint {
  key: string;
  shortLabel: string;
  fullLabel: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  /// 前缀缓存命中的输入 token（包含在 promptTokens 里）。
  cachedTokens: number;
  totalTokens: number;
  isToday: boolean;
}

export interface StabilizedRate {
  value: number | null;
  isLive: boolean;
  isHolding: boolean;
  /// The engine::model::running scope this rate belongs to. The store's
  /// decode stabilizer stamps it so consumers can reject a reading that
  /// outlived a model or engine switch instead of adopting it.
  key?: string;
}

function prefersReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.classList.contains("reduce-motion") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Exponential moving average step with fast regime-switch bypass when a rate
 * jumps or drops by more than 2.5×, avoiding sluggish lag between phases.
 */
export function emaStep(
  prev: number | null,
  next: number,
  alpha = 0.35,
): number {
  if (!Number.isFinite(next) || next <= 0) return 0;
  if (prev === null || !Number.isFinite(prev) || prev <= 0) return next;
  const ratio = next / prev;
  if (ratio > 2.5 || ratio < 0.4) return next;
  return prev * (1 - alpha) + next * alpha;
}

/**
 * Append a point onto a rolling time-window series, replacing the tail if the
 * timestamp matches the previous reading.
 */
export function appendSeriesPoint(
  points: RateSample[],
  at: number,
  tps: number,
  windowSeconds = 60,
): RateSample[] {
  if (!Number.isFinite(tps) || tps < 0) return points;
  const cutoff = at - (windowSeconds + 5);
  const last = points[points.length - 1];
  if (last && Math.abs(last.at - at) < 0.05) {
    return [
      ...points.slice(0, -1).filter((point) => point.at >= cutoff),
      { at, tps },
    ];
  }
  return [...points.filter((point) => point.at >= cutoff), { at, tps }];
}

/**
 * Build a 7-day local-date sequence ending today from `UsageSummary.days`.
 */
export function buildSevenDayActivity(
  days: Record<string, UsageDay> | undefined,
  nowMs = Date.now(),
): DayActivityPoint[] {
  const result: DayActivityPoint[] = [];
  const today = new Date(nowMs);
  today.setHours(12, 0, 0, 0);

  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const key = dateKey(date.getTime() / 1000);
    const entry = days?.[key];
    const requests = entry?.requests ?? 0;
    const promptTokens = entry?.promptTokens ?? 0;
    const completionTokens = entry?.completionTokens ?? 0;
    const cachedTokens = Math.min(entry?.cachedTokens ?? 0, promptTokens);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    result.push({
      key,
      shortLabel: offset === 0 ? i18n.t("app.today") : `${month}/${day}`,
      fullLabel:
        offset === 0
          ? i18n.t("app.fullToday", { month, day })
          : i18n.t("app.fullDate", { month, day }),
      requests,
      promptTokens,
      completionTokens,
      cachedTokens,
      totalTokens: promptTokens + completionTokens,
      isToday: offset === 0,
    });
  }
  return result;
}

/**
 * Smooth noisy live throughput readings with EMA and hold the last reading for
 * `holdMs` across brief inter-chunk/tool pauses so badges and numbers don't flicker.
 */
export function useStabilizedLiveRate(
  raw: number | null,
  activeHint: boolean,
  resetKey: string,
  holdMs = 2000,
): StabilizedRate {
  const smoothedRef = useRef<number | null>(null);
  const lastLiveAtRef = useRef<number>(0);
  const prevResetKeyRef = useRef<string>(resetKey);
  const [state, setState] = useState<StabilizedRate>({
    value: null,
    isLive: false,
    isHolding: false,
  });

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      smoothedRef.current = null;
      lastLiveAtRef.current = 0;
    }

    if (!activeHint) {
      smoothedRef.current = null;
      lastLiveAtRef.current = 0;
      setState((prev) =>
        prev.value === null && !prev.isLive && !prev.isHolding
          ? prev
          : { value: null, isLive: false, isHolding: false },
      );
      return;
    }

    if (raw !== null && Number.isFinite(raw) && raw > 0.05) {
      const next = emaStep(smoothedRef.current, raw);
      smoothedRef.current = next;
      lastLiveAtRef.current = Date.now();
      setState({ value: next, isLive: true, isHolding: false });
      return;
    }

    const now = Date.now();
    const elapsed = now - lastLiveAtRef.current;
    const heldValue = smoothedRef.current;

    if (heldValue !== null && lastLiveAtRef.current > 0 && elapsed < holdMs) {
      setState({ value: heldValue, isLive: true, isHolding: true });
      const timer = window.setTimeout(() => {
        smoothedRef.current = null;
        lastLiveAtRef.current = 0;
        setState({ value: null, isLive: false, isHolding: false });
      }, holdMs - elapsed);
      return () => window.clearTimeout(timer);
    }

    smoothedRef.current = null;
    lastLiveAtRef.current = 0;
    setState((prev) =>
      prev.value === null && !prev.isLive && !prev.isHolding
        ? prev
        : { value: null, isLive: false, isHolding: false },
    );
  }, [raw, activeHint, resetKey, holdMs]);

  return state;
}

/**
 * Tween numeric readouts smoothly so speed and share transitions glide rather
 * than snap abruptly.
 */
export function useAnimatedNumber(
  target: number | null,
  durationMs = 280,
): number | null {
  const [display, setDisplay] = useState<number | null>(target);
  const currentRef = useRef<number | null>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (
      target === null ||
      !Number.isFinite(target) ||
      currentRef.current === null ||
      !Number.isFinite(currentRef.current) ||
      prefersReducedMotion() ||
      durationMs <= 0
    ) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const from = currentRef.current;
    const diff = target - from;
    if (Math.abs(diff) < 1e-4) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + diff * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [target, durationMs]);

  return display;
}

/**
 * True while the window is on screen. Hidden windows keep streaming through
 * IPC, but every second-by-second poll can wait until the user looks again.
 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/// True while this window holds keyboard focus (or the page has focus in a
/// plain browser). macOS keeps `document.hidden` false for a visible window
/// that sits behind another app, so visibility alone cannot tell that nobody
/// is looking. Repainting even one number every second keeps WebKit's GPU
/// layer pool resident (~190 MB on this machine); callers use this to go
/// quiet while another app is frontmost.
export function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(
    () => typeof document !== "undefined" && document.hasFocus(),
  );
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    let unlisten: Promise<() => void> | null = null;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const appWindow = getCurrentWindow();
      // The webview may already be focused when this mounts (no focus event
      // follows); seed from the native window instead of the DOM default.
      void appWindow
        .isFocused()
        .then((focusedNow) => setFocused(focusedNow))
        .catch(() => undefined);
      unlisten = appWindow.onFocusChanged(({ payload }) => setFocused(payload));
    }
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      void unlisten?.then((off) => off()).catch(() => undefined);
    };
  }, []);
  return focused;
}

/**
 * Lightweight wall-clock ticker for uptime and elapsed readouts while active.
 */
export function useNowTick(enabled: boolean, intervalMs = 1000): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const visible = useDocumentVisible();

  useEffect(() => {
    if (!enabled || !visible) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs, visible]);

  return nowMs;
}
