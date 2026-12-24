// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { cx } from "../utils";

export function Skeleton({
  variant = "rect",
  width,
  height,
  lines = 1,
  className,
}: {
  variant?: "text" | "rect" | "circle";
  width?: number | string;
  height?: number | string;
  lines?: number;
  className?: string;
}) {
  if (variant === "text" && lines > 1) {
    return (
      <div className={cx("flex flex-col gap-2", className)} aria-hidden="true">
        {Array.from({ length: lines }).map((_, idx) => (
          <span
            key={idx}
            className="skeleton-shimmer block h-3 rounded-full"
            style={{
              width: idx === lines - 1 ? "68%" : "100%",
            }}
          />
        ))}
      </div>
    );
  }

  const shape =
    variant === "circle"
      ? "rounded-full"
      : variant === "text"
        ? "h-3 rounded-full"
        : "rounded-[10px]";

  return (
    <span
      aria-hidden="true"
      className={cx("skeleton-shimmer block", shape, className)}
      style={{
        width: width ?? (variant === "circle" ? 36 : "100%"),
        height: height ?? (variant === "circle" ? 36 : variant === "text" ? 12 : 44),
      }}
    />
  );
}
