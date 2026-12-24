// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// 自定义品牌色的派生算法（WCAG 对比度校准）：与旧版 iconOrange/peach/...
/// 固定色板共用同一套对比度目标，自定义 seed 的派生结果保持旧版观感。
/// 预设强调色改由 midou 的 data-accent 预设管理，应用不再持有固定色板。

interface RGB {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: number): RGB {
  return {
    r: ((hex >> 16) & 0xff) / 255,
    g: ((hex >> 8) & 0xff) / 255,
    b: (hex & 0xff) / 255,
  };
}

function rgbToHex(rgb: RGB): number {
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255);
  return (channel(rgb.r) << 16) | (channel(rgb.g) << 8) | channel(rgb.b);
}

function linear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb: RGB): number {
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
}

function contrast(left: RGB, right: RGB): number {
  const a = luminance(left);
  const b = luminance(right);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsb(rgb: RGB): { h: number; s: number; b: number } {
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === rgb.r) hue = ((rgb.g - rgb.b) / delta) % 6;
    else if (max === rgb.g) hue = (rgb.b - rgb.r) / delta + 2;
    else hue = (rgb.r - rgb.g) / delta + 4;
    hue /= 6;
    if (hue < 0) hue += 1;
  }
  return { h: hue, s: max === 0 ? 0 : delta / max, b: max };
}

function hsbToRgb({ h, s, b }: { h: number; s: number; b: number }): RGB {
  const hue = ((h % 1) + 1) % 1;
  const sector = Math.floor(hue * 6);
  const fraction = hue * 6 - sector;
  const p = b * (1 - s);
  const q = b * (1 - s * fraction);
  const t = b * (1 - s * (1 - fraction));
  switch (sector % 6) {
    case 0:
      return { r: b, g: t, b: p };
    case 1:
      return { r: q, g: b, b: p };
    case 2:
      return { r: p, g: b, b: t };
    case 3:
      return { r: p, g: q, b: b };
    case 4:
      return { r: t, g: p, b: b };
    default:
      return { r: b, g: p, b: q };
  }
}

function fit(
  seed: RGB,
  target: number,
  backgrounds: RGB[],
  direction: "darken" | "lighten",
): RGB {
  const threshold = target + 0.06;
  const passes = (color: RGB) =>
    backgrounds.every((background) => contrast(color, background) >= threshold);
  if (passes(seed)) return seed;
  const components = rgbToHsb(seed);
  if (direction === "darken") {
    for (let brightness = components.b; brightness > 0; brightness -= 0.005) {
      const candidate = hsbToRgb({
        h: components.h,
        s: components.s,
        b: Math.max(0, brightness),
      });
      if (passes(candidate)) return candidate;
    }
    return { r: 0, g: 0, b: 0 };
  }
  for (let brightness = components.b; brightness < 1; brightness += 0.005) {
    const candidate = hsbToRgb({
      h: components.h,
      s: components.s,
      b: Math.min(1, brightness),
    });
    if (passes(candidate)) return candidate;
  }
  // A saturated seed (rose/indigo/violet in dark mode) can never reach the
  // target by lightening at fixed saturation: the dark channels hold the
  // luminance down. Mix toward white instead — luminance rises with the mix,
  // the hue survives — rather than dropping to plain white, which would erase
  // the accent's identity (charts and links went white with it).
  const white: RGB = { r: 1, g: 1, b: 1 };
  for (let step = 1; step < 50; step += 1) {
    const candidate = blend(seed, white, 1 - step / 50);
    if (passes(candidate)) return candidate;
  }
  return white;
}

function rgba(hex: number, alpha: number): string {
  const rgb = hexToRgb(hex);
  return `rgba(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)}, ${alpha})`;
}

function blend(fg: RGB, bg: RGB, alpha: number): RGB {
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
  };
}

function derive(seedHex: number, dark: boolean) {
  const seed = hexToRgb(seedHex);
  const surface = hexToRgb(dark ? 0x181818 : 0xffffff);
  // Soft badges and buttons render on raised (dark) / well (light) panels, not
  // only on the canvas: those panels are lighter than the canvas at night and
  // darker by day, so the composited soft background is worst there. Fit the
  // accent against that background too, otherwise text-accent drops under 4.5
  // on cards and dropdowns (rose/teal/indigo/violet all hit it).
  const panel = hexToRgb(dark ? 0x262626 : 0xf4f4f4);
  const fill = dark
    ? fit(seed, 2.8, [surface], "lighten")
    : fit(seed, 2.2, [surface], "darken");
  const softAlpha = dark ? 0.20 : 0.13;
  const softBackground = blend(fill, surface, softAlpha);
  const softOnPanel = blend(fill, panel, softAlpha);
  const accent = dark
    ? fit(seed, 4.5, [surface, softBackground, softOnPanel], "lighten")
    : fit(seed, 4.5, [surface, softBackground, softOnPanel], "darken");
  const fillHsb = rgbToHsb(fill);
  const fillTopRgb = hsbToRgb({
    h: fillHsb.h,
    s: Math.max(0, fillHsb.s - 0.06),
    b: Math.min(1, fillHsb.b + 0.08),
  });
  const fillBottomRgb = hsbToRgb({
    h: fillHsb.h,
    s: Math.min(1, fillHsb.s + 0.04),
    b: Math.max(0, fillHsb.b - 0.07),
  });
  const fillHex = rgbToHex(fill);
  const fillTopHex = rgbToHex(fillTopRgb);
  const fillBottomHex = rgbToHex(fillBottomRgb);
  const accentHex = rgbToHex(accent);
  const white = { r: 1, g: 1, b: 1 };
  const black = { r: 0, g: 0, b: 0 };
  const cocoa = hexToRgb(dark ? 0x18110c : 0x1c1410);
  const foreground = (background: RGB) => {
    if (contrast(white, background) >= 4.5) return white;
    if (contrast(cocoa, background) >= 4.5) return cocoa;
    return contrast(white, background) >= contrast(black, background)
      ? white
      : black;
  };
  const onAccent = foreground(accent);
  const onFill = foreground(fill);
  return {
    accent: `#${accentHex.toString(16).padStart(6, "0")}`,
    fill: `#${fillHex.toString(16).padStart(6, "0")}`,
    fillTop: `#${fillTopHex.toString(16).padStart(6, "0")}`,
    fillBottom: `#${fillBottomHex.toString(16).padStart(6, "0")}`,
    soft: rgba(fillHex, softAlpha),
    line: rgba(accentHex, dark ? 0.38 : 0.32),
    glow: rgba(fillHex, dark ? 0.36 : 0.30),
    onAccent: `#${rgbToHex(onAccent).toString(16).padStart(6, "0")}`,
    onFill: `#${rgbToHex(onFill).toString(16).padStart(6, "0")}`,
  };
}

// ——— midou 主题接入 ———
//
// midou 用 7 套 data-accent 预设（ember/cobalt/emerald/violet/rose/cyan/
// graphite）管理强调色；应用旧设置里持久化的是自己的预设 id。这里提供
// 旧 id → midou AccentTheme 的映射，以及「自定义颜色」的覆盖通道：
// midou 的派生色（soft/line/ring/glow）全部是 --accent / --accent-fill 的
// color-mix，只要在根节点内联覆盖这两个变量（及前景色），整条派生链自动
// 重算，自定义品牌色与预设走同一套机制。

import type { AccentTheme } from "midou";

const MIDOU_THEMES: readonly AccentTheme[] = [
  "ember",
  "cobalt",
  "emerald",
  "violet",
  "rose",
  "cyan",
  "graphite",
];

/// 旧预设 id → midou 预设。iconOrange 与 peach 同属暖橙家族，合并到
/// ember；teal 归冰青，indigo 归钴蓝，rose/violet 同名直映射。
const LEGACY_ACCENT_MAP: Record<string, AccentTheme> = {
  iconOrange: "ember",
  peach: "ember",
  rose: "rose",
  teal: "cyan",
  indigo: "cobalt",
  violet: "violet",
};

/// 设置里的 accentPreset 解析为 midou AccentTheme；"custom"（自定义色）
/// 与未知值返回 null，由调用方决定回落。
export function toAccentTheme(preset: string): AccentTheme | null {
  if (preset === "custom") return null;
  const legacy = LEGACY_ACCENT_MAP[preset];
  if (legacy) return legacy;
  return (MIDOU_THEMES as readonly string[]).includes(preset)
    ? (preset as AccentTheme)
    : null;
}

const CUSTOM_ACCENT_VARS = [
  "--accent",
  "--accent-fill",
  "--accent-top",
  "--accent-bot",
  "--on-accent",
  "--on-accent-fill",
] as const;

/// 自定义品牌色：按旧版 WCAG 校准算法从 seed 派生，内联覆盖根节点的
/// accent 变量。内联样式优先级高于 [data-accent] 预设规则，派生色随之重算。
export function applyCustomAccent(seed: number, dark: boolean) {
  const palette = derive(seed, dark);
  const style = document.documentElement.style;
  style.setProperty("--accent", palette.accent);
  style.setProperty("--accent-fill", palette.fill);
  style.setProperty("--accent-top", palette.fillTop);
  style.setProperty("--accent-bot", palette.fillBottom);
  style.setProperty("--on-accent", palette.onAccent);
  style.setProperty("--on-accent-fill", palette.onFill);
}

/// 回到预设色时清掉内联覆盖，恢复 [data-accent] 规则的管辖。
export function clearCustomAccent() {
  const style = document.documentElement.style;
  for (const name of CUSTOM_ACCENT_VARS) style.removeProperty(name);
}
