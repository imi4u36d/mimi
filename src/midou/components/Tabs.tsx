// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useId, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { Icon, type IconName } from "../icon";
import { easings, springs } from "../motion";
import { cx } from "../utils";

export interface TabOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: IconName;
  badge?: ReactNode;
  disabled?: boolean;
}

export function Tabs<T extends string>({
  value,
  options,
  onChange,
  variant = "underline",
  size = "md",
  className,
}: {
  value: T;
  options: Array<TabOption<T>>;
  onChange: (value: T) => void;
  variant?: "underline" | "pill";
  size?: "sm" | "md";
  className?: string;
}) {
  const tabsId = useId();

  return (
    <div
      role="tablist"
      className={cx(
        "relative inline-flex items-center",
        variant === "underline"
          ? "gap-1 border-b border-line"
          : "tactile-trough gap-0.5 rounded-[11px] p-[3px]",
        className,
      )}
    >
      {options.map((option) => {
        const active = value === option.value;
        return (
          <motion.button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={option.disabled}
            whileTap={option.disabled ? undefined : { scale: 0.97 }}
            transition={springs.tactile}
            onClick={() => onChange(option.value)}
            className={cx(
              "relative inline-flex cursor-pointer items-center gap-1.5 font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
              variant === "underline"
                ? size === "sm"
                  ? "h-[32px] px-2.5 text-[12px]"
                  : "h-[38px] px-3 text-[13px]"
                : size === "sm"
                  ? "h-[26px] rounded-[8px] px-2.5 text-[11.5px]"
                  : "h-[30px] rounded-[8px] px-3 text-[12.5px]",
              active ? "text-ink" : "text-ink2 hover:text-ink",
              option.disabled && "cursor-not-allowed opacity-40 hover:text-ink2",
            )}
          >
            {active ? (
              variant === "underline" ? (
                <motion.span
                  layoutId={`${tabsId}-underline`}
                  transition={springs.smooth}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 -bottom-px h-[2px] rounded-full bg-accent-fill"
                />
              ) : (
                <motion.span
                  layoutId={`${tabsId}-pill`}
                  transition={springs.smooth}
                  aria-hidden="true"
                  className="tactile-keycap pointer-events-none absolute inset-0 rounded-[8px]"
                />
              )
            ) : null}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {option.icon ? (
                <Icon
                  name={option.icon}
                  size={size === "sm" ? 13 : 14}
                  className={cx("transition-colors", active ? "text-accent" : "text-ink3")}
                />
              ) : null}
              <span>{option.label}</span>
              {option.badge !== undefined ? (
                <span
                  className={cx(
                    "num rounded-full px-1.5 py-[1px] text-[10px] font-medium transition-colors",
                    active ? "bg-accent-soft text-accent" : "bg-well text-ink3",
                  )}
                >
                  {option.badge}
                </span>
              ) : null}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  activeKey,
  children,
  className,
}: {
  activeKey: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={activeKey}
        role="tabpanel"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.2, ease: easings.out }}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
