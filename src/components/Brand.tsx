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

/// 引擎图标统一放进同尺寸、同圆角的 tile 里：不同上游 PNG 自带的透明边距、
/// 满版底色/圆角各不相同（Splash 是透明图形，oMLX 自带白底圆角，MTPLX/MLX-Serve
/// 是方图），直接按原图显示会出现大小不一、视觉中心偏移。每项用 scale 抵消原图
/// 留白，背景补足边缘，内容在 tile 内 flex 居中。
const engineLogos: Record<
  string,
  { src: string; scale: number; background: string }
> = {
  splash: { src: splashLogo, scale: 0.92, background: "var(--well)" },
  omlx: { src: omlxLogo, scale: 1.15, background: "#f4f4f6" },
  mtplx: { src: mtplxLogo, scale: 1.16, background: "#0e0e10" },
  "mlx-serve": { src: mlxserveLogo, scale: 1.02, background: "#111214" },
};

/// 引擎品牌色（日间 / 夜间）：与 native 引擎标识一致的品牌资产数据，
/// 日志页的来源色也复用这张表。
export const ENGINE_BRANDS: Record<string, { light: string; dark: string }> = {
  splash: { light: "#d26a20", dark: "#e8873f" },
  omlx: { light: "#177f86", dark: "#2fa8ae" },
  mtplx: { light: "#5b57c9", dark: "#8f8ae6" },
  "mlx-serve": { light: "#0a84ff", dark: "#4da3ff" },
  nuomi: { light: "#a855f7", dark: "#c084fc" },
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
  const logo = engineLogos[engine];
  const radius = Math.max(3, Math.round(size * 0.24));
  const tileShadow =
    size > 18
      ? "inset 0 0 0 1px color-mix(in oklab, var(--line-strong) 85%, transparent)"
      : "inset 0 0 0 1px color-mix(in oklab, var(--line) 75%, transparent)";
  if (logo) {
    return (
      <span
        className={cx(
          "inline-flex shrink-0 select-none items-center justify-center overflow-hidden align-middle",
          className,
        )}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: logo.background,
          boxShadow: tileShadow,
        }}
        title={engine}
      >
        <img
          src={logo.src}
          alt={engine}
          draggable={false}
          className="block h-full w-full shrink-0 object-contain"
          style={{ transform: `scale(${logo.scale})` }}
        />
      </span>
    );
  }
  const letter = engine === "mlx-serve" ? "M" : engine.slice(0, 1).toUpperCase();
  return (
    <span
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden align-middle font-semibold leading-none text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        fontSize: Math.max(7, size * 0.42),
        background: `linear-gradient(145deg, ${color}, color-mix(in oklab, ${color} 72%, black))`,
        boxShadow: tileShadow,
      }}
      title={engine}
    >
      {letter}
    </span>
  );
}