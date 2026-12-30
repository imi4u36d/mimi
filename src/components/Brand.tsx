// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 应用自有品牌资产：咪咪图标、引擎标识与引擎品牌色。这些不是 UI 库组件
// （midou-ui 不提供品牌资产），色值以常量数据存放（与库的 ACCENT_PRESETS
// 色板同一机制），组件按当前明暗模式取用。

import { cx, useTheme } from "midou-ui";

import appIcon from "../assets/app-icon.png";
import splashLogo from "../assets/engine-splash.png";
import omlxLogo from "../assets/engine-omlx.png";
import mtplxLogo from "../assets/engine-mtplx.png";
import mlxserveLogo from "../assets/engine-mlxserve.png";

export function AppMark({
  size = 44,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx("inline-flex shrink-0 select-none items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <img
        src={appIcon}
        alt="MIMI"
        draggable={false}
        className="h-full w-full scale-[1.2] object-contain"
      />
    </span>
  );
}

const engineLogos: Record<string, string> = {
  splash: splashLogo,
  omlx: omlxLogo,
  mtplx: mtplxLogo,
  "mlx-serve": mlxserveLogo,
};

/// 引擎品牌色（日间 / 夜间）：与 native 引擎标识一致的品牌资产数据，
/// 日志页的来源色也复用这张表。
export const ENGINE_BRANDS: Record<string, { light: string; dark: string }> = {
  splash: { light: "#d26a20", dark: "#e8873f" },
  omlx: { light: "#177f86", dark: "#2fa8ae" },
  mtplx: { light: "#5b57c9", dark: "#8f8ae6" },
  "mlx-serve": { light: "#0a84ff", dark: "#4da3ff" },
  nuomi: { light: "#16a34a", dark: "#4ade80" },
};

export function engineColor(id: string, provided: string | null | undefined, dark: boolean): string {
  return provided || ENGINE_BRANDS[id]?.[dark ? "dark" : "light"] || "var(--ink3)";
}

export function EngineMark({
  engine,
  accent,
  size = 32,
  className,
}: {
  engine: string;
  accent?: string | null;
  size?: number;
  className?: string;
}) {
  const { resolvedMode } = useTheme();
  const color = engineColor(engine, accent, resolvedMode === "dark");
  if (engineLogos[engine]) {
    return (
      <img
        src={engineLogos[engine]}
        alt={engine}
        title={engine}
        draggable={false}
        className={cx("shrink-0 select-none object-contain", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const letter = engine === "mlx-serve" ? "M" : engine.slice(0, 1).toUpperCase();
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-[9px] font-semibold text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: `linear-gradient(145deg, ${color}, color-mix(in oklab, ${color} 72%, black))`,
      }}
      title={engine}
    >
      {letter}
    </span>
  );
}