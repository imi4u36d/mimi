// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 应用自有品牌资产：咪咪图标、引擎标识与引擎品牌色。这些不是 UI 库组件
// （midou 不提供品牌资产），从原 components/ui.tsx 拆出单独存放。

import { cx } from "midou";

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

const engineAccents: Record<string, string> = {
  splash: "var(--engine-splash)",
  omlx: "var(--engine-omlx)",
  mtplx: "var(--engine-mtplx)",
  "mlx-serve": "var(--engine-mlx-serve)",
};

export function engineColor(id: string, provided?: string | null): string {
  return provided || engineAccents[id] || "var(--ink3)";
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
  const color = engineColor(engine, accent);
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