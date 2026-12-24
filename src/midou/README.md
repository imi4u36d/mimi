# midou（vendored）

本目录是 [imi4u36d/midou](https://github.com/imi4u36d/midou) UI 库 v0.2.3+
（基于 tag `v0.2.3`，commit `6a7068e`，并包含上游增强）的源码内嵌（vendor），
因为 npm 上的 `midou` 包名已被无关项目占用，且上游仓库不发布 dist 产物。

本次同步新增 / 上游合并：

- 新增 `components/charts.tsx`（`AreaChart` / `BarChart` / `DonutChart` / `RadialGauge` / `MiniRing` / `HeatmapChart`）
- 新增 `components/menubar.tsx`（`MenuBarPanel` / `TrayHeader` / `TrayActionGrid` / `TrayActionButton` / `TrayTrendCard` / `TrayMetricTile` / `TraySessionList` / `TraySessionRow`）
- `components/composer.tsx`：`Composer` 复用 `GlowFrame` 且移除阴影，支持 `glow` 模式；`AttachmentChip` 新增 `preview` 插槽；`AttachButton` 徽标高对比度修复
- `components/Motion.tsx`：原本地 `SpotlightCard` flex 包装层修复已合并至上游；`GlowFrame` 浮层不裁剪修复
- `icon.tsx`：`+`/`×`/`✓`/箭头等图标自动切回 `regular` 线条权重以消除灰底块

与上游唯一的本地改动：

- `theme.css` 的 `@source "./";` 改为 `@source "../";`，让 Tailwind 扫描整个
  `src/`（上游只扫描库自身目录）。

同步上游：复制上游 `src/` 覆盖本目录（保留本 README 与 LICENSE），
再核对 `theme.css` 的 `@source "../";` 行。

导入方式：应用内统一 `import { ... } from "midou"`（vite alias + tsconfig
paths 指向 `src/midou/index.ts`）。
