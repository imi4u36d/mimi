// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { MotionConfig, motion } from "motion/react";

import { springs } from "./motion";
import { cx } from "./utils";

export type AccentTheme =
  | "ember"
  | "cobalt"
  | "emerald"
  | "violet"
  | "rose"
  | "cyan"
  | "graphite";

export type ThemeMode = "light" | "dark" | "system";

export type IconWeight = "thin" | "light" | "regular" | "bold" | "fill" | "duotone";

export interface AccentPreset {
  id: AccentTheme;
  label: string;
  swatch: string;
  swatchDark: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: "ember", label: "琥珀", swatch: "#ea580c", swatchDark: "#fb923c" },
  { id: "cobalt", label: "钴蓝", swatch: "#2563eb", swatchDark: "#60a5fa" },
  { id: "emerald", label: "翡翠", swatch: "#059669", swatchDark: "#34d399" },
  { id: "violet", label: "靛紫", swatch: "#7c3aed", swatchDark: "#a78bfa" },
  { id: "rose", label: "玫瑰", swatch: "#e11d48", swatchDark: "#fb7185" },
  { id: "cyan", label: "冰青", swatch: "#0891b2", swatchDark: "#22d3ee" },
  { id: "graphite", label: "石墨", swatch: "#27272a", swatchDark: "#e4e4e7" },
] as const;

interface ThemeContextValue {
  accent: AccentTheme;
  setAccent: (accent: AccentTheme) => void;
  mode: ThemeMode;
  resolvedMode: "light" | "dark";
  setMode: (mode: ThemeMode) => void;
  reducedMotion: boolean;
  setReducedMotion: (reduced: boolean) => void;
  iconWeight: IconWeight;
  setIconWeight: (weight: IconWeight) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readSystemDark(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export interface MidouProviderProps {
  children: ReactNode;
  accent?: AccentTheme;
  defaultAccent?: AccentTheme;
  onAccentChange?: (accent: AccentTheme) => void;
  mode?: ThemeMode;
  defaultMode?: ThemeMode;
  onModeChange?: (mode: ThemeMode) => void;
  reducedMotion?: boolean;
  defaultReducedMotion?: boolean;
  onReducedMotionChange?: (reduced: boolean) => void;
  iconWeight?: IconWeight;
  defaultIconWeight?: IconWeight;
  onIconWeightChange?: (weight: IconWeight) => void;
  /** true（默认）时把 .dark / data-accent / .reduce-motion 同步到 <html>；false 时仅作用于局部容器。 */
  applyToDocument?: boolean;
  className?: string;
}

export function MidouProvider({
  children,
  accent: accentProp,
  defaultAccent = "ember",
  onAccentChange,
  mode: modeProp,
  defaultMode = "light",
  onModeChange,
  reducedMotion: reducedProp,
  defaultReducedMotion = false,
  onReducedMotionChange,
  iconWeight: iconWeightProp,
  defaultIconWeight = "duotone",
  onIconWeightChange,
  applyToDocument = true,
  className,
}: MidouProviderProps) {
  const [innerAccent, setInnerAccent] = useState<AccentTheme>(defaultAccent);
  const [innerMode, setInnerMode] = useState<ThemeMode>(defaultMode);
  const [innerReduced, setInnerReduced] = useState<boolean>(defaultReducedMotion);
  const [innerIconWeight, setInnerIconWeight] = useState<IconWeight>(defaultIconWeight);
  const [systemDark, setSystemDark] = useState<boolean>(readSystemDark);

  const accent = accentProp ?? innerAccent;
  const mode = modeProp ?? innerMode;
  const reducedMotion = reducedProp ?? innerReduced;
  const iconWeight = iconWeightProp ?? innerIconWeight;
  const resolvedMode: "light" | "dark" =
    mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    mql.addEventListener("change", listener);
    return () => mql.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    if (!applyToDocument || typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.accent = accent;
    root.classList.toggle("dark", resolvedMode === "dark");
    root.classList.toggle("reduce-motion", reducedMotion);
  }, [accent, resolvedMode, reducedMotion, applyToDocument]);

  const setAccent = useCallback(
    (next: AccentTheme) => {
      if (accentProp === undefined) setInnerAccent(next);
      onAccentChange?.(next);
    },
    [accentProp, onAccentChange],
  );

  const setMode = useCallback(
    (next: ThemeMode) => {
      if (modeProp === undefined) setInnerMode(next);
      onModeChange?.(next);
    },
    [modeProp, onModeChange],
  );

  const setReducedMotion = useCallback(
    (next: boolean) => {
      if (reducedProp === undefined) setInnerReduced(next);
      onReducedMotionChange?.(next);
    },
    [reducedProp, onReducedMotionChange],
  );

  const setIconWeight = useCallback(
    (next: IconWeight) => {
      if (iconWeightProp === undefined) setInnerIconWeight(next);
      onIconWeightChange?.(next);
    },
    [iconWeightProp, onIconWeightChange],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      accent,
      setAccent,
      mode,
      resolvedMode,
      setMode,
      reducedMotion,
      setReducedMotion,
      iconWeight,
      setIconWeight,
    }),
    [
      accent,
      setAccent,
      mode,
      resolvedMode,
      setMode,
      reducedMotion,
      setReducedMotion,
      iconWeight,
      setIconWeight,
    ],
  );

  return (
    <ThemeContext.Provider value={value}>
      <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
        {applyToDocument ? (
          children
        ) : (
          <div
            data-accent={accent}
            className={cx(
              resolvedMode === "dark" && "dark",
              reducedMotion && "reduce-motion",
              className,
            )}
          >
            {children}
          </div>
        )}
      </MotionConfig>
    </ThemeContext.Provider>
  );
}

export const ThemeProvider = MidouProvider;

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      accent: "ember",
      setAccent: () => {},
      mode: "light",
      resolvedMode:
        typeof document !== "undefined" &&
        document.documentElement.classList.contains("dark")
          ? "dark"
          : "light",
      setMode: () => {},
      reducedMotion: false,
      setReducedMotion: () => {},
      iconWeight: "duotone",
      setIconWeight: () => {},
    };
  }
  return ctx;
}

export interface AccentPickerProps {
  value?: AccentTheme;
  onChange?: (accent: AccentTheme) => void;
  size?: "sm" | "md";
  showLabels?: boolean;
  className?: string;
  label?: string;
}

/**
 * 主题色选择器：7 枚精选强调色，带 Motion 共享元素弹簧选中环。
 * 不传 value/onChange 时自动连接到最近的 MidouProvider。
 */
export function AccentPicker({
  value,
  onChange,
  size = "md",
  showLabels = false,
  className,
  label = "Accent color",
}: AccentPickerProps) {
  const theme = useTheme();
  const groupId = useId();
  const active = value ?? theme.accent;
  const handleSelect = onChange ?? theme.setAccent;
  const isDark = theme.resolvedMode === "dark";
  const dotSize = size === "sm" ? 16 : 20;

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        "inline-flex flex-wrap items-center gap-1",
        showLabels ? "gap-1.5" : "gap-1",
        className,
      )}
    >
      {ACCENT_PRESETS.map((preset) => {
        const selected = active === preset.id;
        const swatch = isDark ? preset.swatchDark : preset.swatch;
        return (
          <motion.button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={preset.label}
            title={preset.label}
            onClick={() => handleSelect(preset.id)}
            whileHover={{ scale: showLabels ? 1.02 : 1.12 }}
            whileTap={{ scale: 0.92 }}
            transition={springs.tactile}
            className={cx(
              "relative inline-flex cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
              showLabels
                ? "h-[30px] gap-1.5 border border-transparent px-2.5 text-[12px] font-medium transition-colors"
                : "p-[4px]",
              showLabels &&
                (selected ? "text-ink" : "text-ink2 hover:text-ink"),
            )}
          >
            {selected ? (
              <motion.span
                layoutId={`${groupId}-ring`}
                transition={springs.smooth}
                aria-hidden="true"
                className={cx(
                  "pointer-events-none absolute inset-0 rounded-full",
                  showLabels
                    ? "tactile-keycap border border-line-strong/80"
                    : "border-[1.5px]",
                )}
                style={showLabels ? undefined : { borderColor: swatch }}
              />
            ) : null}
            <span
              className="relative z-10 block shrink-0 rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_1px_2px_rgba(0,0,0,0.18)]"
              style={{
                width: showLabels ? 11 : dotSize,
                height: showLabels ? 11 : dotSize,
                background: swatch,
              }}
            />
            {showLabels ? (
              <span className="relative z-10 whitespace-nowrap">{preset.label}</span>
            ) : null}
          </motion.button>
        );
      })}
    </div>
  );
}
