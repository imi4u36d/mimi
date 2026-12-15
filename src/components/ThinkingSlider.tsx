// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { cx } from "../lib/format";
import { useApp } from "../store";
import {
  THINKING_LEVELS,
  THINKING_MAX_INDEX,
  thinkingLevelFromIndex,
  thinkingLevelFromSettings,
  thinkingLevelIndex,
  thinkingLevelToSettings,
} from "../lib/thinking";
import type { Settings } from "../lib/types";
import { Icon } from "./Icon";
import { MenuDivider, Popover, useClickOutside, useOverlayEscape } from "./ui";

const EDGE_PAD = 7;

export function ThinkingSlider({
  mode,
  effort,
  onChange,
  onOpenParams,
}: {
  mode: Settings["thinkingMode"];
  effort: Settings["reasoningEffort"];
  onChange: (
    mode: Settings["thinkingMode"],
    effort?: Settings["reasoningEffort"],
  ) => void;
  onOpenParams: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const [dragPos, setDragPos] = useState<number | null>(null);

  const closePopover = useCallback(() => setOpen(false), []);
  const containerRef = useClickOutside<HTMLDivElement>(closePopover);

  useEffect(() => {
    if (!open) {
      activePointerIdRef.current = null;
      setDragPos(null);
    }
  }, [open]);
  // 对话页常驻后，键盘快捷键切走页面也要收起思考档位弹层。
  useEffect(() => {
    let prev = useApp.getState().page;
    return useApp.subscribe((state) => {
      if (state.page === prev) return;
      const leftChat = prev === "chat" && state.page !== "chat";
      prev = state.page;
      if (leftChat) setOpen(false);
    });
  }, []);
  useOverlayEscape(open, closePopover);

  const committedLevel = thinkingLevelFromSettings(mode, effort);
  const committedIndex = thinkingLevelIndex(committedLevel);
  const committedMeta = THINKING_LEVELS[committedIndex];

  const dragging = dragPos !== null;
  const visualPos = dragPos ?? committedIndex;
  const displayIndex = Math.max(
    0,
    Math.min(THINKING_MAX_INDEX, Math.round(visualPos)),
  );
  const displayMeta = THINKING_LEVELS[displayIndex];
  const pct = (visualPos / THINKING_MAX_INDEX) * 100;

  const posFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return committedIndex;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - EDGE_PAD * 2);
    const ratio = (clientX - (rect.left + EDGE_PAD)) / usable;
    return Math.max(0, Math.min(1, ratio)) * THINKING_MAX_INDEX;
  };

  const commitIndex = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(THINKING_MAX_INDEX, nextIndex));
    if (clamped === committedIndex) return;
    const next = thinkingLevelToSettings(thinkingLevelFromIndex(clamped));
    onChange(next.mode, next.effort);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragPos(posFromClientX(event.clientX));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    setDragPos(posFromClientX(event.clientX));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    const finalPos = posFromClientX(event.clientX);
    setDragPos(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    commitIndex(Math.round(finalPos));
  };

  const clearDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    setDragPos(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      commitIndex(committedIndex - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      commitIndex(committedIndex + 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      commitIndex(THINKING_MAX_INDEX);
    }
  };

  const triggerLabel =
    committedMeta.id === "off" ? t("chat.thinkingOff") : committedMeta.label;

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t("chat.thinkingLevelTitle", { label: committedMeta.label, detail: committedMeta.detail })}
        className={cx(
          "inline-flex h-[30px] items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-medium transition-colors duration-150 tactile",
          open
            ? "bg-[color-mix(in_oklab,var(--ink)_7%,transparent)]"
            : "hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]",
          open
            ? "text-ink"
            : committedMeta.id === "off"
              ? "text-ink3 hover:text-ink"
              : "text-ink2 hover:text-ink",
        )}
      >
        <Icon
          name="spark"
          size={11.5}
          className={committedMeta.id === "off" ? "opacity-55" : "text-accent"}
        />
        <span>{triggerLabel}</span>
      </button>

      <Popover
        open={open}
        direction="up"
        className="absolute bottom-[calc(100%+8px)] right-0 z-40 w-[240px] rounded-[12px] p-3"
      >
        <div className="mb-2 flex items-center justify-between px-0.5">
          <span className="text-[11.5px] text-ink3">{t("chat.thinkingLevel")}</span>
          <span className="text-[11.5px] font-medium text-ink">{displayMeta.label}</span>
        </div>

        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={t("chat.thinkingLevel")}
          aria-valuemin={0}
          aria-valuemax={THINKING_MAX_INDEX}
          aria-valuenow={displayIndex}
          aria-valuetext={displayMeta.label}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={clearDrag}
          onLostPointerCapture={clearDrag}
          onKeyDown={onKeyDown}
          className="relative flex h-[24px] w-full cursor-ew-resize touch-none select-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/25"
        >
          <div
            aria-hidden="true"
            className="relative h-[6px] w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]"
          >
            <div
              className={cx(
                "h-full rounded-full bg-accent-fill",
                dragging
                  ? "transition-none"
                  : "transition-[width] duration-150 ease-[var(--ease-spring-out)]",
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute top-1/2 h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-line-strong bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.16)]",
              dragging
                ? "transition-none"
                : "transition-[left] duration-150 ease-[var(--ease-spring-out)]",
            )}
            style={{ left: `clamp(${EDGE_PAD}px, ${pct}%, calc(100% - ${EDGE_PAD}px))` }}
          />
        </div>

        <div className="mt-1.5 grid grid-cols-5 gap-0.5">
          {THINKING_LEVELS.map((item, idx) => {
            const active = item.index === displayIndex;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => commitIndex(item.index)}
                className={cx(
                  "rounded-[5px] py-0.5 text-[11px] transition-colors",
                  idx === 0
                    ? "text-left"
                    : idx === THINKING_LEVELS.length - 1
                      ? "text-right"
                      : "text-center",
                  active ? "font-medium text-accent" : "text-ink3 hover:text-ink",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="mt-2">
          <MenuDivider />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenParams();
            }}
            className="mt-1 flex h-[28px] w-full items-center justify-between rounded-[7px] px-1.5 text-[11.5px] text-ink2 transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink"
          >
            <span className="flex items-center gap-1.5">
              <Icon name="sliders" size={12} className="text-ink3" />
              {t("chat.generationParamsEllipsis")}
            </span>
            <Icon name="chevronRight" size={11} className="text-ink3" />
          </button>
        </div>
      </Popover>
    </div>
  );
}
