# midou（vendored）

本目录是 [imi4u36d/midou](https://github.com/imi4u36d/midou) UI 库 v0.2.3
（tag `v0.2.3`，commit `6a7068e`）的源码内嵌（vendor），并携带下面列出的本地
补丁；因为 npm 上的 `midou` 包名已被无关项目占用，且上游仓库不发布 dist 产物。

上游 v0.2.3 自带的新增：

- 新增 `components/charts.tsx`（`AreaChart` / `BarChart` / `DonutChart` / `RadialGauge` / `MiniRing` / `HeatmapChart`）
- 新增 `components/menubar.tsx`（`MenuBarPanel` / `TrayHeader` / `TrayActionGrid` / `TrayActionButton` / `TrayTrendCard` / `TrayMetricTile` / `TraySessionList` / `TraySessionRow`）
- `components/composer.tsx`：`Composer` 改用 `GlowFrame` 承载流光边框（新增 `glow` 模式 always / active / streaming / off，默认常驻）；`AttachButton` 徽标高对比度修复
- `theme.css`：新增 `.tray-scroll` 极细滚动条

## 与上游 v0.2.3 的本地改动（同步时需重新应用）

这些补丁目前尚未提交到上游仓库（只在本地 midou 工作区），上游 `v0.2.3`
（`6a7068e`）本身不含它们。直接「复制上游 `src/` 覆盖」会丢掉，导致
`Overview.tsx` 的 `BarChart height="auto"`、`Chat.tsx` 的 `AttachmentChip preview`、
`Panel.tsx` 的 `TrayActionButton loading` 与 `TraySessionList fill` 等编译失败。

- `components/Motion.tsx`：`SpotlightCard` 的 children 包装层由 `relative z-10`
  改为 `z-10 flex min-h-0 flex-1 flex-col`——包装层作为 flex 项持有 z 层级而不再
  position，children 的 flex / 尺寸类与绝对定位基准回到卡片外层。
- `components/charts.tsx`：`useContainerWidth` 扩为 `useContainerSize`（同时量宽高）；
  `AreaChart` / `BarChart` 支持 `height="auto"`（撑满容器高度，最低 72），无网格时
  收紧内边距并画基线，`BarChart` 非零柱最低 3px；`RadialGauge` / `MiniRing` 占比为 0
  时隐藏进度弧，`MiniRing` 新增 `muted`。
- `components/composer.tsx`：`AttachmentChip` 新增 `preview` 插槽与 `removeLabel`；
  `Composer` 左右控件槽加 `min-w-0`。
- `components/menubar.tsx`：`MenuBarPanel` 新增 `glow`（复用 `GlowFrame` 与圆角）且
  `width` 可为字符串；`TrayHeader` 的 `pulse` 直接决定状态点是否脉冲（不再按 tone 过滤）；
  `TrayActionButton` 新增 `loading`（禁用 + Spinner）；`TrayTrendCard` 新增 `compact` /
  `meta` / `valueMuted`；`TrayMetricTile` 新增 `compact` / `live` / `valueMuted` /
  `sparkline` / `ring.muted`；`TraySessionList` 新增 `fill`（撑满剩余高度、内部滚动）/
  `maxVisible` / `statusRight` / `emptyIcon` / `emptyLabel`；`TraySessionRow` 新增
  `metaRightMuted`。
- `theme.css`：`@source "./";` 改为 `@source "../";`，让 Tailwind 扫描整个 `src/`
  （上游只扫描库自身目录）。
- `vite-env.d.ts`：应用内嵌所加（`/// <reference types="vite/client" />`），非上游文件。

同步上游：复制上游 `src/` 覆盖本目录（保留本 README 与 LICENSE），再按上面清单
重新应用本地补丁；若补丁已合入上游则只保留 `theme.css` 的 `@source "../";` 与
`vite-env.d.ts`。

导入方式：应用内统一 `import { ... } from "midou"`（vite alias + tsconfig
paths 指向 `src/midou/index.ts`）。
