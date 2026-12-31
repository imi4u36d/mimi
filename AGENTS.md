# AGENTS.md — 咪咪 (MIMI)

本文件面向在本仓库工作的所有 AI 助手与自动化代理（含 worktree 里的代理）。
它只约束本仓库，不改变任何全局配置。

## 铁律：改动只走 PR

**任何新需求、修复或优化都必须从最新的 `origin/main` 新建分支完成，不允许直接修改 `main` 分支。** 包括本地 `main`：不允许直接改工作区、在 `main` 上 `git commit`，也不允许 `git push origin main`。

流程固定为：`git fetch origin` → 从 `origin/main` 分支 → 提交 → 推送 → PR → 跑完「与 CI 对齐的检查」的本地命令 → 由维护者合并。

调查、阅读、运行检查不产生提交，不受此限。

## 铁律：先本地验证，后提交 PR

**任何改动必须先在本地跑相关检查、确认改动有效之后，才允许提交 PR。**
代码与脚本改动按「与 CI 对齐的检查」表及 CONTRIBUTING.md 的本地验证命令执行；
行为修复先在本地复现问题并验证修复有效；文档类改动确认内容与关联文件自洽。
未经本地验证的 PR 评审直接打回。

## 铁律：UI 组件与图标走上游 midou-ui

**`midou-ui`（<https://github.com/imi4u36d/midou-ui>）是应用 UI 组件与图标的唯一来源。**
现有组件、Props 或内置 77 枚 `Icon` 图标无法满足需求时，必须向上游 `midou-ui` 提交 PR，
发布后升级本仓库依赖再使用；严禁在本仓库私自 fork、修补、复制组件实现，或引入不符合
`midou-ui` 规范的 UI 图标元素。

- 图标只用 `midou-ui` 的 `Icon` 与内置 `IconName`；不得自造 SVG 图标、改绘或替换
  图标字形、引入第二套图标库，或用 `@phosphor-icons/react` 等桥接绕过库的图标体系。
- 组件能力不足或行为不符时，改上游 `midou-ui` 并升级 `package.json` 中的版本；
  业务复合组件只能用库导出的原子拼装，不得复制库组件源码在应用内另起一套。
- 品牌资产（应用图标、logo、模型家族品牌图等）不属于通用 UI 图标，放独立资产文件
  并在 PR 中说明理由，不得混入通用图标体系。
- 现有 `src/icons/` 自研图标包与 Phosphor 桥接属于历史遗留，不得继续扩充；
  任何新增或替换图标一律按本节走上游。

## 标准流程

```bash
git fetch origin
git switch -c fix/<slug> origin/main      # 分支名见下
# 改代码，按 CONTRIBUTING.md 本地验证
git add -A && git commit -m "fix(scope): 一句话说明"
git push -u origin fix/<slug>
gh pr create --base main --head fix/<slug> --title "fix(scope): 一句话说明" --body-file /tmp/pr.md
# PR 不触发 CI（CI 只在发版 tag 推送时运行）；提交 PR 前必须跑完下表的本地命令并确认改动有效（见上条铁律）
```

- 分支命名沿用现有约定：`fix/<slug>`、`feat/<slug>`、`chore/<slug>`、`docs/<slug>`。
- 提交信息用 Conventional Commits，`scope` 用模块名（`engines` / `gateway` /
  `downloads` / `overview` …），一个提交只做一件事。
- PR 正文写三块：**改了什么 / 为什么 / 怎么验证**（贴出实际跑过的命令与结果）。
- 已推送的分支不要 rebase 或 force-push；同步 `main` 用
  `git fetch origin && git merge origin/main`。
- PR 与提交信息用中文（与 `CHANGELOG.md`、`CONTRIBUTING.md` 一致），标识符与
  外部接口文档保持英文。

## 合并

- 默认**止步于 PR**。合并由维护者执行；只有用户明确说“合了”才可
  `gh pr merge <n> --merge --delete-branch`。
- 分支保护未开启时也不得使用 `--admin`，不得绕过任何检查。
- CI 红就修代码，不改检查、不加 `continue-on-error`、不缩小测试范围来变绿。

## 与 CI 对齐的检查

`.github/workflows/ci.yml` 只在推送 `v*` tag（发版）时运行一次；PR 与日常改动以这些本地等价命令为准入门槛：

| job | 本地命令 |
| --- | --- |
| version-consistency | `./scripts/check-version.sh` |
| frontend | `npm run build` |
| rust | `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` |
| pack-scripts | `bash -n scripts/*.sh scripts/engines/*.sh && bash scripts/engines/lib-pack-selftest.sh` |

只跑与改动相关的项即可，但 PR 里必须给出结果；没跑的要写“未跑”及原因。

## 禁止

- 直接修改 `main` 分支（工作区改动、提交或推送）；`git push --force` 到任何共享分支。
- `gh pr merge --admin`、跳过 review、自己把自己的 PR 合进 `main`（除非被授权）。
- 为通过 CI 而修改工作流、放宽 lint/测试、删除失败的用例。
- 把密钥、`src-tauri/target/`、`dist/`、`node_modules/` 等产物提交进分支。

## 失败与受限环境

无法推送（无凭据、网络、权限）时，把改动留在本地分支并明确报告分支名、提交
列表和未完成的一步；不要把改动“退而求其次”直接提交到 `main`。
