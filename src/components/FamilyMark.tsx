// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ReactNode } from "react";

import { cx, useTheme } from "midou-ui";

import brandDeepseek from "../assets/brand/deepseek.svg";
import brandFlux from "../assets/brand/flux.svg";
import brandGemma from "../assets/brand/gemma.svg";
import brandGlm from "../assets/brand/glm.svg";
import brandGpt from "../assets/brand/gpt.svg";
import brandGranite from "../assets/brand/granite.svg";
import brandKimi from "../assets/brand/kimi.svg";
import brandKrea from "../assets/brand/krea.svg";
import brandLiquid from "../assets/brand/liquid.svg";
import brandLlama from "../assets/brand/llama.svg";
import brandMimo from "../assets/brand/mimo.svg";
import brandMinimax from "../assets/brand/minimax.svg";
import brandMistral from "../assets/brand/mistral.svg";
import brandNemotron from "../assets/brand/nemotron.svg";
import brandPhi from "../assets/brand/phi.svg";
import brandQwen from "../assets/brand/qwen.svg";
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
  flux: brandFlux,
  liquid: brandLiquid,
  minimax: brandMinimax,
  krea: brandKrea,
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
            WebkitMaskImage: `url(${brand})`,
            maskImage: `url(${brand})`,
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
