// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import i18n from "../i18n";
/// 模型家族：从仓库 id、引擎给出的提示和标签里认出来的权重来源。
///
/// 关键词和识别顺序与 native 的 ModelFamily 保持一致，
/// 模型库、模型广场和原生版才会把同一个仓库显示成同一个家族。
export type ModelFamilyId =
  | "qwen"
  | "mimo"
  | "deepseek"
  | "llama"
  | "mistral"
  | "gemma"
  | "phi"
  | "gpt"
  | "nemotron"
  | "granite"
  | "glm"
  | "kimi"
  | "muse"
  | "flux"
  | "liquid"
  | "minimax"
  | "krea"
  | "inkling"
  | "apple"
  | "other";

export interface ModelFamily {
  id: ModelFamilyId;
  name: string;
  /// 家族品牌色（日间 / 夜间）：家族徽标与日志来源点按此着色。它们不是
  /// 主题令牌，而是品牌资产数据——与 midou-ui 的 ACCENT_PRESETS 色板
  /// 同一机制：色值以常量形式存在，组件按当前明暗模式取用。
  light: string;
  dark: string;
}

const families: Record<ModelFamilyId, ModelFamily> = {
  qwen: { id: "qwen", name: "Qwen", light: "#1736e0", dark: "#6f8cff" },
  mimo: { id: "mimo", name: "Xiaomi MiMo", light: "#1b1b1e", dark: "#d7d7dd" },
  deepseek: { id: "deepseek", name: "DeepSeek", light: "#0a72d6", dark: "#67aaff" },
  llama: { id: "llama", name: "Llama", light: "#2563eb", dark: "#7fa3ff" },
  mistral: { id: "mistral", name: "Mistral", light: "#ea580c", dark: "#fb923c" },
  gemma: { id: "gemma", name: "Gemma", light: "#0d9488", dark: "#2dd4bf" },
  phi: { id: "phi", name: "Phi", light: "#4f46e5", dark: "#9b87f5" },
  gpt: { id: "gpt", name: "GPT", light: "#059669", dark: "#34d399" },
  nemotron: { id: "nemotron", name: "Nemotron", light: "#2f8f5b", dark: "#57c98a" },
  granite: { id: "granite", name: "Granite", light: "#6366f1", dark: "#a5b4fc" },
  glm: { id: "glm", name: "GLM", light: "#7c3aed", dark: "#c4b5fd" },
  kimi: { id: "kimi", name: "Kimi", light: "#3730a3", dark: "#8b9cff" },
  muse: { id: "muse", name: "Muse", light: "#0082fb", dark: "#5fb0ff" },
  flux: { id: "flux", name: "FLUX", light: "#db2777", dark: "#f472b6" },
  liquid: { id: "liquid", name: "Liquid", light: "#0e7490", dark: "#38bdf8" },
  minimax: { id: "minimax", name: "MiniMax", light: "#dc2626", dark: "#f87171" },
  krea: { id: "krea", name: "Krea", light: "#d97706", dark: "#fbbf24" },
  inkling: { id: "inkling", name: "Inkling", light: "#1e3a8a", dark: "#60a5fa" },
  apple: { id: "apple", name: "Apple", light: "#1d1d1f", dark: "#f5f5f7" },
  other: { id: "other", get name() { return i18n.t("app.familyOther"); }, light: "#64748b", dark: "#94a3b8" },
};

/// 精确品牌词先于泛化词：`MiMo-V2.6-Qwen-9B` 属于小米，不应落到 Qwen。
const detectionOrder: ModelFamilyId[] = [
  "mimo",
  "qwen",
  "deepseek",
  "llama",
  "mistral",
  "gemma",
  "phi",
  "gpt",
  "nemotron",
  "granite",
  "glm",
  "kimi",
  "muse",
  "flux",
  "liquid",
  "minimax",
  "krea",
  "inkling",
  "apple",
];

const keywords: Record<ModelFamilyId, string[]> = {
  qwen: ["qwen"],
  mimo: ["mimo"],
  deepseek: ["deepseek"],
  llama: ["llama", "meta-llama"],
  mistral: ["mistral", "mixtral", "devstral", "nemochonk"],
  gemma: ["gemma"],
  phi: ["microsoft/phi", "phi-"],
  gpt: ["gpt-oss", "openai/gpt", "gpt4", "chatgpt"],
  nemotron: ["nemotron"],
  granite: ["granite"],
  glm: ["glm", "chatglm"],
  kimi: ["kimi", "moonshot"],
  muse: ["muse"],
  flux: ["flux"],
  liquid: ["liquidai", "lfm"],
  minimax: ["minimax"],
  krea: ["krea"],
  inkling: ["inkling"],
  apple: ["flito", "apple/"],
  other: [],
};

/// 按 id 优先、提示词和标签最后兜底的顺序识别家族。
export function resolveFamily(
  id: string,
  hint?: string | null,
  tags?: readonly string[] | null,
): ModelFamily {
  const haystack = [id, hint ?? "", ...(tags ?? [])].join(" ").toLowerCase();
  for (const family of detectionOrder) {
    if (keywords[family].some((keyword) => haystack.includes(keyword))) {
      return families[family];
    }
  }
  return families.other;
}
