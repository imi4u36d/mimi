// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { SVGProps } from "react";

import { MIMI_FILLED_GLYPHS, MIMI_GLYPHS, type MimiIconName } from "./MimiGlyphs";

export type MimiIconWeight =
  | "thin"
  | "light"
  | "regular"
  | "bold"
  | "fill"
  | "duotone";

export interface MimiIconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: MimiIconName;
  size?: number | string;
  weight?: MimiIconWeight;
  color?: string;
  mirrored?: boolean;
}

function strokeWidthFor(weight: MimiIconWeight, size: number | string): number {
  if (weight === "thin") return 1.15;
  if (weight === "light") return 1.4;
  if (weight === "bold") return 2.0;
  if (weight === "fill") return 1.9;
  // regular / duotone 均走干净纯线性（彻底去掉 duotone 脏灰填充块），
  // 极小字号略加线宽保证视网膜与非视网膜屏清晰度。
  return typeof size === "number" && size <= 12 ? 1.75 : 1.65;
}

export function MimiIcon({
  name,
  size = 16,
  weight = "regular",
  color,
  mirrored,
  style,
  className,
  ...rest
}: MimiIconProps) {
  const filled = weight === "fill" ? MIMI_FILLED_GLYPHS[name] : undefined;
  const glyph = filled ?? MIMI_GLYPHS[name];
  const sw = strokeWidthFor(weight, size);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke={color ?? "currentColor"}
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={mirrored ? { transform: "scaleX(-1)", ...style } : style}
      className={className}
      {...rest}
    >
      {glyph}
    </svg>
  );
}
