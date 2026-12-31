// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { Card, Icon } from "midou-ui";
import { toast } from "../lib/toast";

import { EngineMark } from "./Brand";
import { api, errorMessage } from "../lib/api";
import { useApp } from "../store";

const MIDOU_UI_URL = "https://github.com/imi4u36d/midou-ui";

/// 引擎目录之外仍需鸣谢的上游项目：NUOMI 以独立引擎仓库接入，引擎目录
/// 尚未包含它时（接入与界面改动分开合入）也在卡片里列出。按 upstream
/// 仓库去重，目录出现同一仓库后以目录数据为准。
const EXTRA_UPSTREAMS = [
  {
    engine: "nuomi",
    name: "NUOMI",
    repository: "imi4u36d/nuomi",
    accent: "#A855F7",
  },
] as const;

/// 用系统默认浏览器打开链接。与 Markdown 组件的外链同一条路径：
/// open_path 对 http(s) 走系统 `open`，失败时按仓库惯例弹 toast。
function openExternal(url: string) {
  api
    .openPath(url)
    .catch((error) => toast.error(errorMessage(error)));
}

/// 设置页「关于」分区的引擎鸣谢卡片。数据直接来自引擎目录：
/// EngineView.name / upstreamRepository（Rust 侧 catalog 是唯一来源），
/// 增删引擎时这里自动跟随；没有上游仓库的引擎（运行时 pack 的回退
/// descriptor）不列出；NUOMI 等目录外的上游项目由 EXTRA_UPSTREAMS 补齐。
/// 整卡英文——标题就是固定文案 POWERED BY，尾行致谢 UI 库 midou-ui，
/// 不新增 i18n key。
export function PoweredByCard() {
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  if (engines.length === 0) return null;
  const credited = engines.flatMap((engine) =>
    engine.upstreamRepository
      ? [
          {
            id: engine.id,
            name: engine.name,
            repository: engine.upstreamRepository,
            accent: engine.accent,
          },
        ]
      : [],
  );
  const seen = new Set(credited.map((row) => row.repository.toLowerCase()));
  for (const extra of EXTRA_UPSTREAMS) {
    const repository = extra.repository.toLowerCase();
    if (seen.has(repository)) continue;
    seen.add(repository);
    credited.push({
      id: extra.engine,
      name: extra.name,
      repository,
      accent: extra.accent,
    });
  }
  if (credited.length === 0) return null;

  return (
    <Card>
      <div className="text-[11px] font-semibold tracking-[0.14em] text-ink3">
        POWERED BY
      </div>
      <div className="mt-2 divide-y divide-line/70">
        {credited.map((row) => {
          const url = `https://github.com/${row.repository}`;
          return (
            <div key={row.id} className="flex items-center gap-3 py-2">
              <EngineMark engine={row.id} accent={row.accent} size={28} />
              <span className="text-[13px] font-semibold tracking-[-0.005em] text-ink">
                {row.name}
              </span>
              <a
                href={url}
                onClick={(event) => {
                  event.preventDefault();
                  openExternal(url);
                }}
                className="ml-auto flex items-center gap-1 font-mono text-[11px] text-accent decoration-accent-line underline-offset-[3px] hover:underline"
              >
                github.com/{row.repository}
                <Icon name="external" size={10} />
              </a>
            </div>
          );
        })}
      </div>
      <div className="mt-3 border-t border-line/70 pt-3 text-[12px] text-ink2">
        UI designed by{" "}
        <a
          href={MIDOU_UI_URL}
          onClick={(event) => {
            event.preventDefault();
            openExternal(MIDOU_UI_URL);
          }}
          className="inline-flex items-center gap-1 font-semibold text-accent decoration-accent-line underline-offset-[3px] hover:underline"
        >
          midou-ui
          <Icon name="external" size={10} />
        </a>
      </div>
    </Card>
  );
}