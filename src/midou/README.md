# midou（vendored）

本目录是 [imi4u36d/midou](https://github.com/imi4u36d/midou) UI 库 v0.2.0
（tag `v0.2.0`，commit `af45d51`）的源码内嵌（vendor），因为 npm 上的
`midou` 包名已被无关项目占用，且上游仓库不发布 dist 产物。

与上游的唯一本地改动：

- `theme.css` 的 `@source "./"` 改为 `@source "../"`，让 Tailwind 扫描整个
  `src/`（上游只扫描库自身目录）。

同步上游：重新 clone 对应 tag，覆盖本目录（除本 README 与 LICENSE 外），
再核对 `theme.css` 的 `@source` 行。

导入方式：应用内统一 `import { ... } from "midou"`（vite alias + tsconfig
paths 指向 `src/midou/index.ts`）。
