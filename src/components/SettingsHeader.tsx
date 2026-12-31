// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ReactNode } from "react";
import { cx } from "midou-ui";

/// 设置页各分区的统一无卡片页头：左对齐主标题与副标题，右侧放分区级操作。
/// 用来取代各分区原先大小不一的小标题或被包进白卡片里的工具栏。
export function SettingsHeader({
  title,
  detail,
  actions,
  className,
}: {
  title: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cx(
        "flex flex-wrap items-start justify-between gap-x-4 gap-y-2",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold leading-[1.25] tracking-[-0.02em] text-ink">
          {title}
        </h1>
        {detail ? (
          <p className="mt-1 text-[12px] leading-[1.45] text-ink3">{detail}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2 pt-0.5">{actions}</div>
      ) : null}
    </header>
  );
}
