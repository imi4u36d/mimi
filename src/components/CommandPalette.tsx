// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import {
  CommandPalette as MidouCommandPalette,
  copyText,
  Icon,
  Pill,
  type CommandItem,
  type IconName,
} from "midou-ui";
import { toast } from "../lib/toast";
import { api, errorMessage } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import { shortModel } from "../lib/format";
import type { EngineView, ModelRow, PageId } from "../lib/types";
import { useApp } from "../store";
import { EngineMark } from "./Brand";

interface PaletteItem {
  id: string;
  group: "页面导航" | "快捷操作" | "切换本机模型";
  label: string;
  subtitle?: string;
  keywords?: string;
  icon?: IconName;
  engine?: EngineView;
  model?: ModelRow;
  loaded?: boolean;
  active?: boolean;
  shortcut?: string;
  run: () => void | Promise<void>;
}

const pageShortcuts: Array<{
  id: PageId;
  labelKey: string;
  icon: IconName;
  shortcut: string;
  keywords: string;
}> = [
  { id: "chat", labelKey: "palette.pageChat", icon: "chat", shortcut: "⌘1", keywords: "chat 对话 聊天" },
  { id: "overview", labelKey: "palette.pageOverview", icon: "overview", shortcut: "⌘2", keywords: "overview 概览 遥测 监控" },
  { id: "settings", labelKey: "palette.pageSettings", icon: "settings", shortcut: "⌘,", keywords: "settings 设置 偏好 外观" },
];

/// 画廊、模型、引擎、日志都是设置页里的分区，入口放在「页面导航」组里直达。
const sectionShortcuts: Array<{
  id: string;
  labelKey: string;
  icon: IconName;
  keywords: string;
}> = [
  { id: "gallery", labelKey: "palette.sectionGallery", icon: "image", keywords: "gallery 画廊 图片 视频" },
  { id: "models", labelKey: "palette.sectionModels", icon: "models", keywords: "models 模型 权重 广场" },
  { id: "engines", labelKey: "palette.sectionEngines", icon: "engines", keywords: "engines 引擎 运行时" },
  { id: "logs", labelKey: "palette.sectionLogs", icon: "logs", keywords: "logs 日志 终端" },
];

export function CommandPalette() {
  const { t } = useTranslation();
  const open = useApp((state) => state.commandPaletteOpen);
  const setOpen = useApp((state) => state.setCommandPaletteOpen);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const gatewayPort = useApp((state) => state.snapshot?.settings.gatewayPort ?? 9000);
  const appearance = useApp((state) => state.snapshot?.settings.appearance ?? "system");
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const switchModel = useApp((state) => state.switchModel);
  const selectedModel = useApp((state) => state.selectedModel);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);
  const setSettingsSection = useApp((state) => state.setSettingsSection);
  const settingsSection = useApp((state) => state.settingsSection);
  const updateSettings = useApp((state) => state.updateSettings);
  const startNewChat = useApp((state) => state.startNewChat);

  const [query, setQuery] = useState("");

  // 打开时重置搜索词；输入框自动聚焦、Esc 顶层 overlay 语义（⌘K 叠在 Modal
  // 上不会连带撕掉 Modal）与键盘导航均由库 CommandPalette 内部处理。
  useEffect(() => {
    if (!open) return;
    setQuery("");
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const running = engines.find((engine) => engine.runtime.state === "ready");
    const starting = engines.find(
      (engine) =>
        engine.runtime.state === "starting" || engine.runtime.state === "loading",
    );
    const powerTarget =
      running ??
      starting ??
      engines.find((engine) => engine.active) ??
      engines.find((engine) => engine.installed) ??
      null;

    const gatewayBase =
      gateway?.baseUrl || `http://127.0.0.1:${gatewayPort}/v1`;

    const navItems: PaletteItem[] = [
      ...pageShortcuts.map((item) => ({
        id: `nav:${item.id}`,
        group: "页面导航" as const,
        label: t(item.labelKey),
        subtitle: page === item.id ? t("palette.currentSubtitle") : undefined,
        keywords: item.keywords,
        icon: item.icon,
        active: page === item.id,
        shortcut: item.shortcut || undefined,
        run: () => setPage(item.id),
      })),
      ...sectionShortcuts.map((item) => {
        const active = page === "settings" && settingsSection === item.id;
        return {
          id: `nav:settings:${item.id}`,
          group: "页面导航" as const,
          label: t(item.labelKey),
          subtitle: active ? t("palette.currentSubtitle") : t("palette.pageSettings"),
          keywords: `${item.keywords} 设置`,
          icon: item.icon,
          active,
          run: () => {
            setSettingsSection(item.id);
            setPage("settings");
          },
        };
      }),
    ];

    const actions: PaletteItem[] = [
      {
        id: "action:new-chat",
        group: "快捷操作",
        label: t("palette.newChat"),
        subtitle: t("palette.newChatSubtitle"),
        keywords: "new chat 新建 对话",
        icon: "compose",
        shortcut: "⌘N",
        run: () => startNewChat(),
      },
      {
        id: "action:hub",
        group: "快捷操作",
        label: t("palette.openHub"),
        subtitle: t("palette.openHubSubtitle"),
        keywords: "hub market 模型广场 搜索 下载",
        icon: "search",
        run: () => {
          setSettingsSection("models");
          setPage("settings");
          setModelSquareOpen(true);
        },
      },
      {
        id: "action:copy-gateway",
        group: "快捷操作",
        label: t("palette.copyGateway"),
        subtitle: gatewayBase,
        keywords: "gateway copy url openai claude 接口",
        icon: "copy",
        run: async () => {
          if (await copyText(gatewayBase)) {
            toast.success(t("palette.gatewayCopied"));
          }
        },
      },
    ];

    if (powerTarget) {
      const isStopped =
        powerTarget.runtime.state === "stopped" ||
        powerTarget.runtime.state === "failed";
      actions.push({
        id: "action:power",
        group: "快捷操作",
        label: isStopped ? t("palette.engineStart", { name: powerTarget.name }) : t("palette.engineStop", { name: powerTarget.name }),
        subtitle: powerTarget.lastModel ?? powerTarget.runtime.model ?? undefined,
        keywords: `engine power start stop 启动 停止 ${powerTarget.name}`,
        icon: "power",
        run: async () => {
          try {
            if (isStopped) {
              await api.startEngine(
                powerTarget.id,
                powerTarget.lastModel ?? powerTarget.runtime.model ?? null,
              );
              toast.info(t("palette.engineStarting", { name: powerTarget.name }));
            } else {
              await api.stopEngine(powerTarget.id);
              toast.success(t("palette.engineStopped", { name: powerTarget.name }));
            }
          } catch (error) {
            toast.error(errorMessage(error));
          }
        },
      });
    }

    const appearances: Array<{
      id: "system" | "light" | "dark";
      label: string;
    }> = [
      { id: "system", label: t("palette.appearanceSystem") },
      { id: "light", label: t("palette.appearanceLight") },
      { id: "dark", label: t("palette.appearanceDark") },
    ];
    for (const mode of appearances) {
      const active = appearance === mode.id;
      actions.push({
        id: `appearance:${mode.id}`,
        group: "快捷操作",
        label: mode.label,
        keywords: `theme appearance 主题 外观 日间 夜间 ${mode.id}`,
        icon: "sliders",
        active,
        run: async () => {
          if (await updateSettings({ appearance: mode.id })) {
            toast.success(t("palette.appearanceSwitched"));
          }
        },
      });
    }

    const modelItems: PaletteItem[] = [];
    for (const engine of engines) {
      for (const model of engine.models) {
        // Image weights are a capability, not a chat model to switch to.
        if (isImageModel(model)) continue;
        const loaded =
          engine.runtime.model === model.id ||
          engine.runtime.loadedModels.includes(model.id);
        const active = selectedModel === model.id;
        modelItems.push({
          id: `model:${engine.id}:${model.id}`,
          group: "切换本机模型",
          label: shortModel(model.id),
          subtitle: engine.name,
          keywords: `${model.id} ${engine.name} ${model.family ?? ""} ${model.quantization ?? ""}`,
          engine,
          model,
          loaded,
          active,
          run: () => {
            setPage("chat");
            void switchModel(engine.id, model.id);
          },
        });
      }
    }

    return [...navItems, ...actions, ...modelItems];
  }, [
    engines,
    gateway,
    gatewayPort,
    appearance,
    page,
    selectedModel,
    settingsSection,
    setPage,
    switchModel,
    setSettingsSection,
    setModelSquareOpen,
    updateSettings,
    startNewChat,
    t,
  ]);

  /// 库 CommandItem 映射：组名经 i18n 呈现；模型项的 EngineMark 与量化/常驻
  /// 胶囊进右侧 badge 槽（icon 槽只收库 IconName，品牌标识进不了左槽）；
  /// 快捷键由库内建 Kbd 渲染。
  const commandItems = useMemo<CommandItem[]>(
    () =>
      items.map((item) => ({
        id: item.id,
        group:
          item.group === "页面导航"
            ? t("palette.groupPages")
            : item.group === "快捷操作"
              ? t("palette.groupActions")
              : t("palette.groupLocalModels"),
        title: item.label,
        subtitle: item.subtitle,
        keywords: item.keywords ? [item.keywords] : [],
        icon: item.icon,
        shortcut: item.shortcut ? [item.shortcut] : [],
        badge:
          item.engine ||
          item.model?.quantization ||
          item.loaded ||
          item.active ? (
            <span className="flex shrink-0 items-center gap-1.5">
              {item.engine ? (
                <EngineMark
                  engine={item.engine.id}
                  accent={item.engine.accent}
                  size={18}
                />
              ) : null}
              {item.model?.quantization ? (
                <Pill tone="neutral" className="h-[18px] px-1.5 font-mono text-[10px]">
                  {item.model.quantization}
                </Pill>
              ) : null}
              {item.loaded ? (
                <Pill tone="good" dot className="h-[18px] px-1.5 text-[10px]">
                  {t("palette.resident")}
                </Pill>
              ) : null}
              {item.active ? (
                <Icon name="check" size={13} className="text-accent" />
              ) : null}
            </span>
          ) : undefined,
        onSelect: () => {
          void item.run();
        },
      })),
    [items, t],
  );

  /// 搜索语义与旧手写版一致：空白分词、全部命中（标题+副标题+keywords）。
  /// 库默认过滤是单子串全匹配，不适合多词搜索，故显式传入。
  const commandFilter = useCallback((item: CommandItem, rawQuery: string) => {
    const needle = rawQuery.trim().toLowerCase();
    if (!needle) return true;
    const tokens = needle.split(/\s+/).filter(Boolean);
    const hay =
      `${item.title} ${item.subtitle ?? ""} ${item.keywords?.join(" ") ?? ""}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  }, []);

  /// 底部结果计数与库组件用同一过滤器；query 由本组件受控，可本地算出。
  const filteredCount = useMemo(
    () => commandItems.filter((item) => commandFilter(item, query)).length,
    [commandItems, commandFilter, query],
  );

  return (
    <MidouCommandPalette
      open={open}
      onClose={() => setOpen(false)}
      items={commandItems}
      query={query}
      onQueryChange={setQuery}
      filter={commandFilter}
      placeholder={t("palette.searchPlaceholder")}
      emptyText={t("palette.noResults")}
      ariaLabel={t("palette.dialogLabel")}
      maxWidth={580}
      footer={
        <>
          <span>{t("palette.footerHint")}</span>
          <span className="num">
            {/* 计数随击键变化：key 变化即重挂载淡入；不堆叠退场，避免快速
                输入时计数滞后于按键。 */}
            <motion.span
              key={filteredCount}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
            >
              {t("palette.resultCount", { count: filteredCount })}
            </motion.span>
          </span>
        </>
      }
    />
  );
}
