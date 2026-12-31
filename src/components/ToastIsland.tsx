// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 顶栏灵动岛通知宿主（方案 B）：
// - 短确认与状态提示嵌在 52px 顶栏中央（h-[32px] top-[10px]），不遮挡正文；
// - 带短操作按钮的提醒仍维持 32px 单行胶囊；
// - 报错、长文案或多行说明原地丝滑向下展开为可读/可选中/可复制的深色卡片；
// - 入场只做 scale + y 位移，避免 WKWebView 隐藏窗口时 opacity 动画冻结在首帧。

import { useEffect, useRef, useState } from "react";
import { useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { copyText, cx, springs, type Tone } from "midou-ui";

import {
  dismissToast,
  extractToastText,
  getToastSnapshot,
  pauseToasts,
  resumeToasts,
  rotateToasts,
  subscribeToasts,
  toastIslandMode,
} from "../lib/toast";
import { useApp } from "../store";

function IslandGlyph({ tone }: { tone: Tone }) {
  if (tone === "good") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#4ade80] text-[#0b160e]"
      >
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
          <path
            d="M2.5 6.3 5 8.7 9.6 3.5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (tone === "bad") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#f87171] text-[#1c0b0b]"
      >
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
          <path
            d="M3 3l6 6M9 3l-6 6"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }
  if (tone === "warn") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center text-[#fbbf24]"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path
            d="M7.13 2.38a1 1 0 0 1 1.74 0l5.4 9.35A1 1 0 0 1 13.4 13.2H2.6a1 1 0 0 1-.87-1.47l5.4-9.35Z"
            fill="currentColor"
          />
          <path
            d="M8 5.9v3.1"
            stroke="#1b1407"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <circle cx="8" cy="11.15" r="0.88" fill="#1b1407" />
        </svg>
      </span>
    );
  }
  if (tone === "info") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#60a5fa] text-[#091326]"
      >
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
          <circle cx="6" cy="3.1" r="0.75" fill="currentColor" />
          <path
            d="M6 5.5v3.6"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }
  if (tone === "accent") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--accent-fill)_86%,white)] text-[#1a0f08]"
      >
        <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 1.2 9.9 6.1 14.8 8 9.9 9.9 8 14.8 6.1 9.9 1.2 8 6.1 6.1Z" />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-white/22 text-[#fafafa]"
    >
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
        <circle cx="6" cy="3.1" r="0.75" fill="currentColor" />
        <path
          d="M6 5.5v3.6"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

function CloseGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M3 3l6 6M9 3l-6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ToastIsland() {
  const { t } = useTranslation();
  const items = useSyncExternalStore(subscribeToasts, getToastSnapshot, getToastSnapshot);
  const reduceMotion = useApp((state) => state.snapshot?.settings.reduceMotion ?? false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const active = items.length > 0 ? items[items.length - 1] : null;
  const queuedCount = Math.max(0, items.length - 1);

  useEffect(() => {
    if (!active) resumeToasts();
  }, [active]);

  useEffect(() => {
    return () => {
      resumeToasts();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (copyTimerRef.current !== null && copiedId !== active?.id) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
      setCopiedId(null);
    }
  }, [active?.id, copiedId]);

  const mode = active ? toastIslandMode(active) : "compact";
  const titleText = active ? extractToastText(active.title) : "";
  const descText = active ? extractToastText(active.description) : "";
  const copyPayload =
    titleText && descText ? `${titleText}\n${descText}` : titleText || descText;
  const copied = active !== null && copiedId === active.id;

  const handleCopyError = () => {
    if (!active || !copyPayload) return;
    void copyText(copyPayload).then((ok) => {
      if (!ok) return;
      setCopiedId(active.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId(null);
      }, 1500);
    });
  };

  const countBadge =
    active && active.count > 1 ? (
      <motion.span
        key={`${active.id}-bump-${active.bumpSeq}`}
        initial={reduceMotion ? false : { scale: 0.78 }}
        animate={{ scale: 1 }}
        transition={springs.bouncy}
        className="num inline-flex h-[18px] shrink-0 items-center justify-center rounded-full bg-white/[0.15] px-1.5 text-[10px] font-semibold leading-none text-[#fafafa]"
      >
        ×{active.count}
      </motion.span>
    ) : null;

  const queueBadge =
    queuedCount > 0 ? (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          rotateToasts();
        }}
        title={t("common.queuedNotifications", { count: queuedCount })}
        aria-label={t("common.queuedNotifications", { count: queuedCount })}
        className="num inline-flex h-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/[0.15] px-1.5 text-[10px] font-semibold leading-none text-[#fafafa] transition-colors hover:bg-white/[0.25]"
      >
        +{queuedCount}
      </button>
    ) : null;

  const islandSurface = cx(
    "pointer-events-auto border backdrop-blur-xl transition-[border-radius,box-shadow] duration-200",
    "bg-[#18181b]/95 text-[#fafafa] border-white/10 shadow-[0_10px_28px_-6px_rgba(0,0,0,0.28),0_2px_8px_-2px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.1)]",
    "dark:bg-[#242429]/95 dark:text-[#f4f4f6] dark:border-white/[0.15] dark:shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65),0_2px_10px_-2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.14)]",
    active?.tone === "bad" && "ring-1 ring-[#f87171]/30",
  );

  return (
    <div
      role="region"
      aria-label={t("common.notifications")}
      className="pointer-events-none fixed left-1/2 top-[10px] z-[80] flex -translate-x-1/2 flex-col items-center"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {active ? (
          <motion.div
            key={active.id}
            layout={!reduceMotion}
            initial={reduceMotion ? false : { scale: 0.86, y: -12 }}
            animate={{ scale: 1, y: 0 }}
            exit={
              reduceMotion
                ? undefined
                : { opacity: 0, scale: 0.88, y: -10, transition: { duration: 0.15 } }
            }
            transition={springs.popover}
            onMouseEnter={pauseToasts}
            onMouseLeave={resumeToasts}
            role={active.tone === "bad" || active.tone === "warn" ? "alert" : "status"}
            aria-live={active.tone === "bad" ? "assertive" : "polite"}
            style={{ transformOrigin: "top center" }}
            className={cx(
              islandSurface,
              mode === "compact" &&
                "inline-flex h-[32px] max-w-[min(420px,calc(100vw-32px))] cursor-pointer items-center gap-2 rounded-full pl-2.5 pr-3.5",
              mode === "inline-action" &&
                "inline-flex h-[32px] max-w-[min(460px,calc(100vw-32px))] items-center gap-2 rounded-full pl-2.5 pr-1.5",
              mode === "expanded" &&
                "w-[min(400px,calc(100vw-32px))] rounded-[18px] px-3.5 py-3",
            )}
            title={mode === "compact" ? t("common.clickToDismiss") : undefined}
            onClick={mode === "compact" ? () => dismissToast(active.id) : undefined}
          >
            {mode === "compact" ? (
              <>
                <IslandGlyph tone={active.tone} />
                <span className="min-w-0 truncate text-[12px] font-medium tracking-[-0.01em]">
                  {active.title}
                </span>
                {countBadge}
                {queueBadge}
              </>
            ) : mode === "inline-action" ? (
              <>
                <IslandGlyph tone={active.tone} />
                <span className="min-w-0 truncate text-[12px] font-medium tracking-[-0.01em]">
                  {active.title}
                </span>
                {countBadge}
                {queueBadge}
                {active.action ? (
                  <button
                    type="button"
                    onClick={() => {
                      active.action?.onClick();
                      dismissToast(active.id);
                    }}
                    className="inline-flex h-[22px] shrink-0 cursor-pointer items-center rounded-full bg-accent-fill px-2.5 text-[11px] font-semibold text-on-accent-fill ring-1 ring-white/15 transition-opacity hover:opacity-90 tactile"
                  >
                    {active.action.label}
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={t("common.dismissNotification")}
                  onClick={() => dismissToast(active.id)}
                  className="inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white/55 transition-colors hover:bg-white/[0.12] hover:text-white"
                >
                  <CloseGlyph />
                </button>
              </>
            ) : (
              <>
                <div className="flex items-start gap-2.5">
                  <span className="mt-[2px] shrink-0">
                    <IslandGlyph tone={active.tone} />
                  </span>
                  <div className="max-h-[120px] min-w-0 flex-1 select-text overflow-y-auto break-words text-[12.5px] font-semibold leading-[1.45]">
                    {active.title}
                  </div>
                  <div className="-mr-1 -mt-0.5 flex shrink-0 items-center gap-1">
                    {countBadge}
                    {queueBadge}
                    <button
                      type="button"
                      aria-label={t("common.dismissNotification")}
                      onClick={() => dismissToast(active.id)}
                      className="inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white/55 transition-colors hover:bg-white/[0.12] hover:text-white"
                    >
                      <CloseGlyph />
                    </button>
                  </div>
                </div>
                {active.description ? (
                  <div className="mt-2 max-h-[120px] select-text overflow-y-auto break-words rounded-[10px] border border-white/[0.08] bg-white/[0.06] px-2.5 py-2 font-mono text-[11px] leading-[1.48] text-white/75">
                    {active.description}
                  </div>
                ) : null}
                {(active.tone === "bad" && copyPayload) || active.action ? (
                  <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    {active.tone === "bad" && copyPayload ? (
                      <button
                        type="button"
                        onClick={handleCopyError}
                        className={cx(
                          "inline-flex h-[24px] cursor-pointer items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                          copied
                            ? "border-[#4ade80]/35 bg-[#4ade80]/15 text-[#4ade80]"
                            : "border-white/[0.14] bg-white/[0.08] text-[#fafafa] hover:bg-white/[0.15]",
                        )}
                      >
                        {copied ? t("common.copied") : t("common.copyError")}
                      </button>
                    ) : null}
                    {active.action ? (
                      <button
                        type="button"
                        onClick={() => {
                          active.action?.onClick();
                          dismissToast(active.id);
                        }}
                        className="inline-flex h-[24px] cursor-pointer items-center rounded-full bg-accent-fill px-2.5 text-[11px] font-semibold text-on-accent-fill ring-1 ring-white/15 transition-opacity hover:opacity-90 tactile"
                      >
                        {active.action.label}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
