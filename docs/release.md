# 发布流程

应用版本的唯一来源是仓库根的 `VERSION`。本文固定从「定版本号」到 GitHub Release
的完整流程，以及 GitHub Release 的固定格式。日常发版只需要一条命令：

```bash
./scripts/release.sh 2.2.0 --summary "一句总结"
```

版本号支持 SemVer 预发布后缀（如 `3.1.7-dev1`）。此类版本会自动以 GitHub prerelease
创建，不会被正式版渠道当作最新正式版；测试版渠道可以接收到它。

## 固定流程

### 0. 前置

- `main` 干净（发版准备提交只包含 VERSION / CHANGELOG / 五个清单，其余改动自行处理）。
- `make test` 全绿（前端类型检查 + 构建 + Rust 单元测试）。
- CHANGELOG 的 `[Unreleased]` 段按下面的约定写好——release 正文直接从它切分。
- 应用内更新签名私钥就位：默认 `~/.config/mimi-updater/minisign.key`（见下文「应用内更新」）。

### 1. 一条命令发版

`scripts/release.sh <version> --summary "<总结>"` 依次执行：

1. **bump**：`scripts/bump-version.sh` 把 `VERSION`、`package.json`、
   `package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、
   `cli/Cargo.toml` 改到同一版本号（已是该版本则只校验）。
2. **CHANGELOG 收口**：`[Unreleased]` → `[<version>] - <日期>`，上面留一个空的
   `[Unreleased]`。
3. **校验**：`scripts/check-version.sh`。
4. **提交**：`chore(release): <version>`（只含上面七个文件）。
5. **构建**：`npm run build`、`cargo test`、Tauri 打包 `app,dmg`（`signingIdentity: "-"`，
   对 app bundle 做 ad-hoc 签名并用 `codesign --verify --deep --strict` 校验）。提供
   `TAURI_SIGNING_PRIVATE_KEY`（默认 `~/.config/mimi-updater/minisign.key`）时，构建
   还会产出应用内更新包 `*.app.tar.gz` 与 `.sig` 签名。构建会刷新
   `src-tauri/Cargo.lock` 与 `cli/Cargo.lock` 里的包版本，照旧在发版后补一个
   `chore(release): Cargo.lock 同步 <version>` 提交。
6. **发布**：产物按 `MIMI-<version>.dmg`、`MIMI-<version>-<arch>.app.tar.gz`
   （应用内更新包）及其 `.sig`、`update.json`（应用内更新 manifest）收进
   `.build/release/`；对 `MIMI-*` 产物计算 SHA-256（update.json 不在校验表内），
   打 tag `v<version>` 并推送，调用 GitHub `releases/generate-notes` 的
   New Contributors（`scripts/first-contributors.sh`）生成 `## 致谢` 段，
   `scripts/release-notes.sh` 生成固定格式正文，
   `gh release create` 上传产物并推送分支。`--no-push` 不推 tag，因而跳过致谢段。

选项：`--dry-run`（只打印步骤与正文预览，不写任何东西）、`--no-push`（不推远端）、
`--skip-build`（只发已构建的产物）。

### 2. CHANGELOG 约定

release 正文是 CHANGELOG 版本段的机器切分，所以写的时候遵守：

- 版本标题下先写一段 **intro**（进 release 正文开头）。
- 正文用 `###` 主题小节，条目用加粗领起：**要点。** 说明。
- 有修复时，末尾加一个 `### 修复` 小节——脚本按标题里的「修复」二字把它切进
  release 的「## 修复」段；没有就整段省略。

### 3. Release 固定格式

标题：`咪咪 <version>：<一句总结>`（`--summary`）。正文由
`scripts/release-notes.sh` 生成，顺序固定：

```
<intro 段落>
## 重点        ← CHANGELOG 该版本段除「修复」外的全部 ### 小节，原样保留
## 修复        ← 「### 修复*」小节内容；没有就省略
## 致谢        ← 首次贡献者（GitHub New Contributors）；没有就省略
## 安装        ← 固定文案：系统要求、dmg 用法、Gatekeeper 说明
## 校验        ← 产物 SHA-256 表（自动生成）
## 完整变更    ← 与上一个正式版 tag（预发布版为上一个 tag）的 compare 链接（自动生成）
```

与 v2.1.0 起的线上 release 一致；引擎运行时的最低系统版本不写在这里，它随
`packs` release 走。

### 4. README 同步

功能描述有变化时，中英两份 README 在同一次发版里一起改。

## 应用内更新

应用启动时（静默）与设置页「关于」（手动）检查 GitHub Releases 的新版本，发现
后可下载签名的更新包、原地替换正在运行的 `.app` 并重启生效，全程不经过 DMG。

- **签名私钥**：更新包由 `tauri build` 用 minisign 签名。私钥默认在
  `~/.config/mimi-updater/minisign.key`（`TAURI_SIGNING_PRIVATE_KEY` 可覆盖，值可以是
  私钥文件路径或私钥字符串），公钥在 `src-tauri/tauri.conf.json` 的
  `plugins.updater.pubkey`。生成时设过密码的话，`tauri build` 还需导出
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，否则报密钥解码错误。**务必离线备份私钥**：丢了私钥，老用户就收不到应用内
  更新，只能手动重装。生成新密钥对：`npx tauri signer generate -w <path>`；换钥后
  要把新公钥同步进 tauri.conf.json，并考虑旧版本用户无法再收到更新。
- **manifest 与渠道**：`update.json` 由 `scripts/release.sh` 生成并作为 release 资产上传。
  正式版使用 `https://github.com/imi4u36d/mimi/releases/latest/download/update.json`：
  GitHub 的 `/releases/latest/download/` 路径只指向最新**正式** release（draft 与
  prerelease 不算），不占 GitHub API 限额；客户端还会拒绝 semver 预发布版本。
  测试版优先读 `https://github.com/imi4u36d/mimi/releases.atom`：与正式版同一 Web 层，
  不占 GitHub API 限额；feed 按时间倒序只含最近 10 条已发布 release（预发布在内、
  草稿不在），最高版本总在最新端。按 semver 选择最高版本，包括 stable、dev 和
  prerelease，再动态设置 updater endpoint；feed 不可用时回退 GitHub Releases API
  分页读取，draft 和 `packs` 等无关 release 会被跳过。选中的 release 缺少
  `update.json` 时检查失败，不静默安装旧版本。
  渠道选择保存在本地，启动静默检查与手动检查共用。`notes` 取 CHANGELOG 版本段的 intro 段。
- **产物开关**：`tauri.conf.json` 的 `bundle.createUpdaterArtifacts: true` 开启更新包
  生成（默认 false）。开启后 `tauri build` 产出 `*.app.tar.gz`，CLI 用私钥签出 `.sig`；
  私钥缺失时构建会直接报错，不会静默跳过。
- **版本校验**：更新包产物名不带版本，`collect_assets` 解包校验包内 Info.plist 的版本与
  发版版本一致，避免陈旧包带着有效签名被当作新版本发货。
- **requireSignedVersion 已开启**：实测当前 tauri CLI（2.13.0）在签名 trusted comment
  （`.sig` 第 3 行）里写 `timestamp/file/version`；插件在 version 存在时无条件比较
  签名版本与 manifest 公告版本，`requireSignedVersion: true` 再额外拒绝无 version 的
  签名。功能全新、没有历史无 version 产物，故直接开启作为加固。
- **半发布恢复**：`gh release create` 一次上传四个资产；网络中断留下缺资产的公开
  release 时客户端会 fail closed（缺 update.json 报检查更新失败），但重跑脚本会在
  "release already exists" 中止。清理：`gh release view <tag>` 看缺什么，
  `gh release upload <tag> <文件>` 补传（同名覆盖加 `--clobber`），或
  `gh release delete <tag>` 后重跑发版。
- **架构**：目前只发布发版机架构的更新包（Apple Silicon → `darwin-aarch64`）。
  增加 x86_64 产物时，manifest 的 `platforms` 要同步加 `darwin-x86_64` 键。
- **不会出现「已损坏」**：更新包由更新器用 reqwest 下载，不落 `com.apple.quarantine`
  隔离标记；包内的 `.app` 就是构建期通过 `codesign --verify --deep --strict` 的
  ad-hoc 签名产物，替换是字节级目录交换，签名不被破坏；新 bundle 也不带旧 bundle
  的隔离标记，Gatekeeper 不会介入。DMG 手动安装路径的 Gatekeeper 说明不变
  （见 release 正文「安装」段：右键 → 打开，或「系统设置 → 隐私与安全性」→
  「仍要打开」）。
- **生效范围**：应用内更新只对带更新包与 manifest 的 release 生效；此功能上线前
  发布的版本没有这些资产，检查更新会报「检查更新失败」，属预期。

## 代码渲染截图

不再手动截窗口。前端就是真实代码：`scripts/screenshots/render.mjs` 把 `dist/`
原样起静态服务，注入 `mock-bridge.js` 替掉 Tauri 桥，Playwright 按真机窗口
（1320×860，@2x，zh-CN）渲染 overview / overview-dark / chat / chat-dark /
settings / settings-dark 六张图，写到 `shots/app/`。

```bash
npm run build
node scripts/screenshots/render.mjs                  # 全部六张
node scripts/screenshots/render.mjs --only chat,settings
node scripts/screenshots/render.mjs --out /tmp/shots --scale 1
```

- `fixtures.mjs` 是演示数据（引擎、人格、声音、会话、指标曲线），字段形状与
  `src/lib/types.ts` 一致，数值取自真实 descriptor 与内置预设。界面改版后页面
  读到新字段时补 fixtures。
- mock 桥只实现 `window.__TAURI_INTERNALS__`（invoke / transformCallback /
  convertFileSrc / metadata）。未登记的命令会被渲染脚本报出来，按需补路由。
- 左上角红绿灯是窗口装饰替身（真窗口里由系统绘制），不是应用 UI。
- 写类命令（`update_settings` 等）在 mock 里一律落空：截图不写盘、不改设置。

## 回滚

- **应用**：GitHub Release 可编辑或删除重建；旧 tag 重新构建即可。
