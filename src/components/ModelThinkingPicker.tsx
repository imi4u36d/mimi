// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  IconButton,
  ModelTrigger,
  Popover,
  ReasoningPicker,
  SearchInput,
  SwitcherList,
  useClickOutside,
  useOverlayEscape,
  type ReasoningOption,
} from "midou";
import { isImageModel, isSpeechModel } from "../lib/capabilities";
import { shortModel } from "../lib/format";
import {
  THINKING_LEVELS,
  thinkingLevelFromSettings,
  thinkingLevelToSettings,
  type ThinkingLevel,
} from "../lib/thinking";
import type { EngineView, ModelRow, Settings } from "../lib/types";
import { EngineMark } from "./Brand";

export function ModelThinkingPicker({
  open,
  onOpenChange,
  engines,
  engineId,
  value,
  status,
  quantization,
  onPick,
  onGoModels,
  onOpenParams,
  thinkingMode,
  reasoningEffort,
  onThinkingChange,
  switchingModel = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  engines: EngineView[];
  engineId?: string | null;
  value?: string | null;
  status?: "ready" | "loading" | "offline";
  quantization?: string | null;
  onPick: (engine: EngineView, model: ModelRow) => void;
  onGoModels?: () => void;
  onOpenParams: () => void;
  thinkingMode: Settings["thinkingMode"];
  reasoningEffort: Settings["reasoningEffort"];
  onThinkingChange: (
    mode: Settings["thinkingMode"],
    effort?: Settings["reasoningEffort"],
  ) => void;
  switchingModel?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const wasOpenRef = useRef(false);

  // 关闭后把焦点还给触发按钮：Escape 与选中模型时 restoreFocusRef 为真；
  // 点外部或跳去设置页交给目标控件接管焦点，不抢回来。
  useEffect(() => {
    if (wasOpenRef.current && !open && restoreFocusRef.current) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    if (!open) restoreFocusRef.current = false;
    wasOpenRef.current = open;
  }, [open]);

  const close = useCallback(
    (restoreFocus = false) => {
      restoreFocusRef.current = restoreFocus;
      if (open) onOpenChange(false);
    },
    [open, onOpenChange],
  );
  const closeByOutside = useCallback(() => close(false), [close]);
  const closeByEscape = useCallback(() => close(true), [close]);

  const pickerRef = useClickOutside<HTMLDivElement>(closeByOutside);
  useOverlayEscape(open, closeByEscape);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const currentLevel = thinkingLevelFromSettings(thinkingMode, reasoningEffort);
  const modelText = value ? shortModel(value) : t("chat.pickModel");
  const resolvedStatus: "ready" | "loading" | "offline" = switchingModel
    ? "loading"
    : (status ?? "offline");

  const modelGroups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return engines
      .map((engine) => ({
        engine,
        models: engine.models
          .filter(
            (model) =>
              !isImageModel(model) &&
              !isSpeechModel(model) &&
              (!needle ||
                [model.id, model.name, engine.id, engine.name].some((field) =>
                  field.toLowerCase().includes(needle),
                )),
          )
          .map((model) => ({
            model,
            loaded:
              engine.runtime.model === model.id ||
              engine.runtime.loadedModels.includes(model.id),
          })),
      }))
      .filter((group) => group.models.length > 0);
  }, [engines, query]);

  const reasoningOptions = useMemo<Array<ReasoningOption<ThinkingLevel>>>(
    () =>
      THINKING_LEVELS.map((lv) => ({
        value: lv.id,
        label: lv.label,
        description: lv.detail,
        level: lv.index as 0 | 1 | 2 | 3 | 4,
      })),
    [],
  );

  const noModels = modelGroups.length === 0 && !query.trim();

  const handleSelectModel = (engine: EngineView, model: ModelRow) => {
    const selected = value === model.id && (!engineId || engine.id === engineId);
    restoreFocusRef.current = true;
    onOpenChange(false);
    if (!selected) {
      onPick(engine, model);
    }
  };

  return (
    <div className="inline-flex min-w-0 items-center gap-1.5">
      <div ref={pickerRef} className="relative inline-flex min-w-0">
        <ModelTrigger
          name={modelText}
          badge={quantization ?? undefined}
          status={resolvedStatus}
          open={open}
          triggerRef={triggerRef}
          maxWidth={200}
          onClick={() => onOpenChange(!open)}
        />
        <Popover
          open={open}
          direction="up"
          className="absolute bottom-[calc(100%+8px)] right-0 z-40 w-[304px] p-1.5"
        >
          <div className="mb-1.5 flex items-center gap-1.5 px-0.5">
            <SearchInput
              size="sm"
              autoFocus
              value={query}
              onChange={setQuery}
              placeholder={t("models.searchLocalWeights")}
              clearLabel={t("common.clearSearch")}
              containerClassName="min-w-0 flex-1"
            />
            <IconButton
              size="iconSm"
              variant="ghost"
              icon="sliders"
              label={t("chat.generationParams")}
              onClick={() => {
                onOpenChange(false);
                onOpenParams();
              }}
            />
          </div>
          <SwitcherList
            label={t("overview.switchTo")}
            groups={modelGroups.map((group) => ({
              key: group.engine.id,
              icon: (
                <EngineMark
                  engine={group.engine.id}
                  accent={group.engine.accent}
                  size={13}
                />
              ),
              name: group.engine.name,
              badge:
                group.engine.id === engineId
                  ? t("overview.current")
                  : undefined,
              rows: group.models.map(({ model, loaded }) => {
                const metaParts = [
                  model.quantization ?? model.family ?? null,
                  loaded ? t("models.resident") : null,
                ].filter(Boolean) as string[];
                return {
                  key: `${group.engine.id}:${model.id}`,
                  label: shortModel(model.id),
                  meta: metaParts.length ? (
                    <span className="num shrink-0 text-[10px] text-ink3">
                      {metaParts.join(" · ")}
                    </span>
                  ) : undefined,
                  selected:
                    value === model.id &&
                    (!engineId || group.engine.id === engineId),
                  onSelect: () => handleSelectModel(group.engine, model),
                };
              }),
            }))}
            empty={
              <div
                className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 px-4 py-5 text-center"
                role="status"
              >
                <div className="text-[12px] font-medium text-ink2">
                  {noModels
                    ? t("models.pickerNoWeights")
                    : t("models.pickerNoMatches")}
                </div>
                <div className="text-[10.5px] leading-4 text-ink3">
                  {noModels
                    ? t("models.pickerNoWeightsHint")
                    : t("models.pickerNoMatchesHint")}
                </div>
                {onGoModels ? (
                  <Button
                    size="xs"
                    variant="soft"
                    className="mt-1.5"
                    onClick={() => {
                      onOpenChange(false);
                      onGoModels();
                    }}
                  >
                    {t("models.goDownloadModels")}
                  </Button>
                ) : null}
              </div>
            }
          />
        </Popover>
      </div>

      <ReasoningPicker
        value={currentLevel}
        options={reasoningOptions}
        direction="up"
        onChange={(next) => {
          const settings = thinkingLevelToSettings(next);
          onThinkingChange(settings.mode, settings.effort);
        }}
      />
    </div>
  );
}
