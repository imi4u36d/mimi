# midou（vendored）

本目录是 [imi4u36d/midou](https://github.com/imi4u36d/midou) UI 库 v0.2.1
（tag `v0.2.1`，commit `0999cdd`）的源码内嵌（vendor），因为 npm 上的
`midou` 包名已被无关项目占用，且上游仓库不发布 dist 产物。

与上游的本地改动：

- `theme.css` 的 `@source "./"` 改为 `@source "../"`，让 Tailwind 扫描整个
  `src/`（上游只扫描库自身目录）。
- `components/Motion.tsx` 的 `SpotlightCard` children 包装层由 `relative z-10`
  改为 `z-10 flex min-h-0 flex-1 flex-col`：包装层作为 flex 项持有 z 层级而
  不再 position，children 的 flex/尺寸类与绝对定位基准回到卡片外层，修复
  `my-auto` 居中失效与 hero 光晕以内容盒为基准的问题。

同步上游：重新 clone 对应 tag，覆盖本目录（除本 README 与 LICENSE 外），
再核对 `theme.css` 的 `@source` 行。

导入方式：应用内统一 `import { ... } from "midou"`（vite alias + tsconfig
paths 指向 `src/midou/index.ts`）。
