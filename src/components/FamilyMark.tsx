// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ReactNode } from "react";

import { cx, useTheme } from "midou-ui";

import brandApple from "@lobehub/icons-static-png/light/apple.png";
import brandDeepseek from "@lobehub/icons-static-png/light/deepseek.png";
import brandFlux from "@lobehub/icons-static-png/light/flux.png";
import brandGemma from "@lobehub/icons-static-png/light/gemma.png";
import brandGlm from "@lobehub/icons-static-png/light/zhipu.png";
import brandGpt from "@lobehub/icons-static-png/light/openai.png";
import brandGranite from "@lobehub/icons-static-png/light/ibm.png";
import brandKimi from "@lobehub/icons-static-png/light/kimi.png";
import brandKrea from "@lobehub/icons-static-png/light/krea.png";
import brandLiquid from "@lobehub/icons-static-png/light/liquid.png";
import brandLlama from "@lobehub/icons-static-png/light/meta.png";
import brandMimo from "@lobehub/icons-static-png/light/xiaomimimo.png";
import brandMinimax from "@lobehub/icons-static-png/light/minimax.png";
import brandMistral from "@lobehub/icons-static-png/light/mistral.png";
import brandMuse from "@lobehub/icons-static-png/light/muse.png";
import brandNemotron from "@lobehub/icons-static-png/light/nvidia.png";
import brandQwen from "@lobehub/icons-static-png/light/qwen.png";
import brandPhi from "../assets/brand/phi.png";
import { resolveFamily, type ModelFamilyId } from "../lib/modelFamily";

/// 品牌字形是 alpha 遮罩，用家族色染色；没有品牌图的家族用下面的线性图标。
const brandArt: Partial<Record<ModelFamilyId, string>> = {
  qwen: brandQwen,
  mimo: brandMimo,
  deepseek: brandDeepseek,
  llama: brandLlama,
  mistral: brandMistral,
  gemma: brandGemma,
  phi: brandPhi,
  gpt: brandGpt,
  nemotron: brandNemotron,
  granite: brandGranite,
  glm: brandGlm,
  kimi: brandKimi,
  muse: brandMuse,
  flux: brandFlux,
  liquid: brandLiquid,
  minimax: brandMinimax,
  krea: brandKrea,
  apple: brandApple,
};

const glyphs: Partial<Record<ModelFamilyId, ReactNode>> = {
  inkling: (
    <g fill="currentColor">
      <circle cx="10.8" cy="13.2" r="5" />
      <circle cx="17.8" cy="7.2" r="1.9" />
      <circle cx="5.6" cy="7" r="1.3" />
      <circle cx="17.2" cy="16.8" r="1.1" />
    </g>
  ),
  other: (
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <path d="m12 2.8 8 4.5v9.4l-8 4.5-8-4.5V7.3l8-4.5Z" />
      <path d="m4.3 7.4 7.7 4.4 7.7-4.4M12 11.8v9.2" />
    </g>
  ),
};

export function FamilyMark({
  id,
  hint,
  tags,
  size = 30,
  className,
  bare = false,
}: {
  id: string;
  hint?: string | null;
  tags?: readonly string[] | null;
  size?: number;
  className?: string;
  bare?: boolean;
}) {
  const { resolvedMode } = useTheme();
  const family = resolveFamily(id, hint, tags);
  const color = resolvedMode === "dark" ? family.dark : family.light;
  const brand = brandArt[family.id];
  return (
    <span
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center",
        className,
      )}
      title={family.name}
      role="img"
      aria-label={family.name}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        color,
        ...(bare
          ? {}
          : {
              border: `1px solid color-mix(in oklab, ${color} 16%, transparent)`,
              background: `color-mix(in oklab, ${color} 11%, var(--well))`,
            }),
      }}
    >
      {brand ? (
        <span
          aria-hidden="true"
          style={{
            display: "inline-block",
            width: size * 0.56,
            height: size * 0.56,
            backgroundColor: "currentColor",
            WebkitMaskImage: `url("${brand}")`,
            maskImage: `url("${brand}")`,
            WebkitMaskSize: "contain",
            maskSize: "contain",
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
            WebkitMaskPosition: "center",
            maskPosition: "center",
          }}
        />
      ) : (
        <svg
          aria-hidden="true"
          width={size * 0.56}
          height={size * 0.56}
          viewBox="0 0 24 24"
        >
          {glyphs[family.id]}
        </svg>
      )}
    </span>
  );
}
