// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  IconButton,
  ReasoningPicker,
  Select,
  type ReasoningOption,
  type SelectGroup,
} from "midou-ui";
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

/// 选项复合键：模型 id 只在引擎内唯一（同一权重可挂在多个引擎下），而
/// Select 的值必须全局唯一，用「引擎\u0000模型」拼键并登记索引，选中变化
/// 时还原回 (engine, model) 再交给 onPick，无需解析字符串。
function optionKey(engineId: string, modelId: string): string {
  return `${engineId}\u0000${modelId}`;
}

export function ModelThinkingPicker({
  engines,
  engineId,
  value,
  onPick,
  onGoModels,
  onOpenParams,
  thinkingMode,
  reasoningEffort,
  onThinkingChange,
}: {
  engines: EngineView[];
  engineId?: string | null;
  value?: string | null;
  onPick: (engine: EngineView, model: ModelRow) => void;
  onGoModels?: () => void;
  onOpenParams: () => void;
  thinkingMode: Settings["thinkingMode"];
  reasoningEffort: Settings["reasoningEffort"];
  onThinkingChange: (
    mode: Settings["thinkingMode"],
    effort?: Settings["reasoningEffort"],
  ) => void;
}) {
  const { t } = useTranslation();

  const { groups, pickMap } = useMemo(() => {
    const pickMap = new Map<string, { engine: EngineView; model: ModelRow }>();
    const groups: SelectGroup[] = engines
      .map((engine) => ({
        key: engine.id,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <EngineMark engine={engine.id} accent={engine.accent} size={12} />
            {engine.name}
            {engine.id === engineId ? (
              <span className="rounded-[5px] bg-well px-1.5 py-px text-[9.5px] font-normal">
                {t("overview.current")}
              </span>
            ) : null}
          </span>
        ),
        options: engine.models
          .filter((model) => !isImageModel(model) && !isSpeechModel(model))
          .map((model) => {
            const key = optionKey(engine.id, model.id);
            pickMap.set(key, { engine, model });
            const loaded =
              engine.runtime.model === model.id ||
              engine.runtime.loadedModels.includes(model.id);
            const metaParts = [
              model.quantization ?? model.family ?? null,
              loaded ? t("models.resident") : null,
            ].filter(Boolean) as string[];
            return {
              value: key,
              label: shortModel(model.id),
              meta: metaParts.length ? metaParts.join(" · ") : undefined,
            };
          }),
      }))
      .filter((group) => group.options.length > 0);
    return { groups, pickMap };
  }, [engines, engineId, t]);

  // 当前选中项的复合键，语义与旧列表一致：指定了引擎就只认该引擎下的同名
  // 模型，未指定引擎时取第一个命中的。选中模型不在可选列表里（例如权重被
  // 移走）时返回空串，触发器退回 placeholder 显示短名。
  const selectedValue = useMemo(() => {
    if (!value) return "";
    if (engineId) {
      const key = optionKey(engineId, value);
      return pickMap.has(key) ? key : "";
    }
    for (const [key, entry] of pickMap) {
      if (entry.model.id === value) return key;
    }
    return "";
  }, [pickMap, engineId, value]);

  const handlePick = (key: string) => {
    const entry = pickMap.get(key);
    if (!entry) return;
    // 点中当前已选项不重复触发切换（Select 自行收起弹层）。
    const alreadySelected =
      entry.model.id === value &&
      (!engineId || entry.engine.id === engineId);
    if (!alreadySelected) onPick(entry.engine, entry.model);
  };

  const currentLevel = thinkingLevelFromSettings(thinkingMode, reasoningEffort);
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

  return (
    <div className="inline-flex min-w-0 items-center gap-1.5">
      {groups.length > 0 ? (
        <Select
          value={selectedValue}
          groups={groups}
          onChange={handlePick}
          icon="models"
          size="sm"
          direction="up"
          align="right"
          menuWidth={280}
          className="w-[210px]"
          placeholder={value ? shortModel(value) : t("chat.pickModel")}
        />
      ) : (
        // 本机没有可用权重：下拉无处可列，退化为直达「设置 → 模型」的引导按钮；
        // 调用方未传 onGoModels 时不渲染，与旧实现缺失时不显示 CTA 一致。
        onGoModels ? (
          <Button
            size="sm"
            variant="ghost"
            icon="models"
            title={t("models.pickerNoWeightsHint")}
            onClick={onGoModels}
          >
            {t("models.pickerNoWeights")}
          </Button>
        ) : null
      )}
      <IconButton
        size="iconMd"
        variant="ghost"
        icon="sliders"
        label={t("chat.generationParams")}
        onClick={onOpenParams}
      />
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