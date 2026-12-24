// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ReactNode } from "react";

import { cx } from "../utils";

export function Kbd({
  children,
  keys,
  size = "sm",
  className,
}: {
  children?: ReactNode;
  keys?: string[];
  size?: "xs" | "sm";
  className?: string;
}) {
  const capClass = cx(
    "kbd-cap inline-flex shrink-0 items-center justify-center rounded-[5px] font-mono font-medium leading-none text-ink2 select-none",
    size === "xs"
      ? "min-w-[18px] h-[18px] px-1 text-[10px]"
      : "min-w-[21px] h-[21px] px-1.5 text-[11px]",
  );

  if (keys && keys.length > 0) {
    return (
      <span className={cx("inline-flex items-center gap-0.5", className)}>
        {keys.map((key, idx) => (
          <kbd key={`${key}-${idx}`} className={capClass}>
            {key}
          </kbd>
        ))}
      </span>
    );
  }

  return <kbd className={cx(capClass, className)}>{children}</kbd>;
}
