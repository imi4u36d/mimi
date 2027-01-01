#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 wangzhuo
# 规范化应用发版：bump → CHANGELOG 收口 → 校验 → 构建 → tag → GitHub Release。
#
#   scripts/release.sh 2.2.0 --summary "一句总结" [--dry-run] [--no-push] [--skip-build]
#
#   --dry-run     只打印将执行的步骤与生成的 release 正文，不写任何东西
#   --no-push     建 tag 与 release，但不推远端
#   --skip-build  跳过前端构建 / cargo test / Tauri 打包，只发已构建的产物
#
# release 正文的固定格式由 scripts/release-notes.sh 生成（docs/release.md）：
# 标题「MIMI <版本>：<总结>」，正文 = intro / 重点 / 修复 / 安装 / 校验 / 完整变更。
# 发版后的站点同步与 README 同步见 docs/release.md。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# 应用内更新包按发版机架构发布：manifest 的 platforms 键必须与产物架构一致，
# 否则其它架构的用户检查更新会得到 TargetNotFound。
case "$(uname -m)" in
    arm64)  UPDATER_ARCH="aarch64" ;;
    x86_64) UPDATER_ARCH="x86_64" ;;
    *) echo "error: 不支持的发版机架构：$(uname -m)" >&2; exit 1 ;;
esac

VERSION="${1:?usage: scripts/release.sh <version> --summary \"...\"}"
shift
SUMMARY=""
DRY=0
PUSH=1
BUILD=1
while [ $# -gt 0 ]; do
    case "$1" in
        --summary) SUMMARY="${2:?--summary needs text}"; shift 2 ;;
        --dry-run) DRY=1; shift ;;
        --no-push) PUSH=0; shift ;;
        --skip-build) BUILD=0; shift ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
done
[ -n "$SUMMARY" ] || { echo "error: --summary is required" >&2; exit 2; }

CUR="$(scripts/version.sh)"
TAG="v$VERSION"
PRERELEASE=""
if [[ "$VERSION" == *-* ]]; then
    PRERELEASE="--prerelease"
fi
DATE="$(date +%Y-%m-%d)"
STAGE=".build/release"

step() { printf '\n== %s\n' "$1"; }

collect_assets() {
    # 产物按发布命名约定收进 .build/release/。
    # 先清掉旧版本产物：残留的旧版本 dmg/更新包会混进校验表与上传资产列表。
    mkdir -p "$STAGE"
    rm -f "$STAGE"/MIMI-*.dmg "$STAGE"/MIMI-*.pkg \
        "$STAGE"/MIMI-*.app.tar.gz "$STAGE"/MIMI-*.app.tar.gz.sig "$STAGE"/update.json
    local dmg
    dmg="$(ls src-tauri/target/release/bundle/dmg/MIMI_*"$VERSION"*.dmg 2>/dev/null | head -1 || true)"
    [ -n "$dmg" ] || { echo "error: no dmg for $VERSION under bundle/dmg" >&2; exit 1; }
    cp "$dmg" "$STAGE/MIMI-$VERSION.dmg"

    # 应用内更新产物：配置了 plugins.updater 且提供签名私钥时，tauri build 会
    # 额外产出 *.app.tar.gz 与 .sig（minisign）。按版本与架构改名，与 dmg 的
    # 发布命名一致。
    local tgz sig
    tgz="$(ls src-tauri/target/release/bundle/macos/*.app.tar.gz 2>/dev/null | head -1 || true)"
    sig="${tgz:+${tgz}.sig}"
    if [ -z "$tgz" ] || [ ! -f "$sig" ]; then
        echo "error: no updater artifact (*.app.tar.gz + .sig) under bundle/macos — 构建时缺少签名私钥？" >&2
        exit 1
    fi
    cp "$tgz" "$STAGE/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz"
    cp "$sig" "$STAGE/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz.sig"

    # 产物名不带版本：陈旧包（构建失败残留或 --skip-build）会带着有效签名
    # 被当作新版本发货。解包校验包内 Info.plist 的版本与发版版本一致。
    local plist_version
    tar -xzOf "$tgz" MIMI.app/Contents/Info.plist > "$STAGE/.bundle-info.plist"
    plist_version="$(plutil -extract CFBundleShortVersionString raw "$STAGE/.bundle-info.plist" 2>/dev/null || true)"
    rm -f "$STAGE/.bundle-info.plist"
    if [ "$plist_version" != "$VERSION" ]; then
        echo "error: 更新包版本 ${plist_version:-<读不出>} != 发版版本 $VERSION（陈旧产物？清理 target/ 重新构建）" >&2
        exit 1
    fi
}

make_update_manifest() {
    # update.json 是应用内更新器（tauri-plugin-updater）的 manifest。正式版渠道
    # 使用 tauri.conf.json 的 latest-download 路径；测试版由客户端按 Release 列表
    # 动态指定同 tag 的 update.json，因此无需额外托管。notes 取 CHANGELOG 版本段
    # 的 intro 段落，与 release 正文同一约定。
    local tgz sig url notes
    tgz="$STAGE/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz"
    sig="$(tr -d '[:space:]' < "$tgz.sig")"
    url="https://github.com/imi4u36d/mimi/releases/download/$TAG/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz"
    notes="$(awk -v ver="$VERSION" '
        $0 ~ "^## \\[" ver "\\]" { found = 1; next }
        found && ($0 ~ /^## / || $0 ~ /^### /) { exit }
        found { print }
    ' CHANGELOG.md)"
    if [ -z "$notes" ]; then
        echo "warning: CHANGELOG [$VERSION] 段没有 intro 段落，update.json 的 notes 将为空" >&2
    fi
    /usr/bin/python3 - "$VERSION" "$notes" "$url" "$sig" "$UPDATER_ARCH" > "$STAGE/update.json" <<'PY'
import json, sys
from datetime import datetime, timezone

version, notes, url, signature, arch = sys.argv[1:6]
json.dump(
    {
        "version": version,
        "notes": notes,
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {f"darwin-{arch}": {"url": url, "signature": signature}},
    },
    sys.stdout,
    ensure_ascii=False,
    indent=2,
)
sys.stdout.write("\n")
PY
    echo "update.json: darwin-$UPDATER_ARCH -> $url"
}

notes_args() {
    # --sha NAME=HASH 列表 + --prev
    local f
    NOTES_ARGS=(--prev "$PREV")
    for f in "$STAGE"/MIMI-*; do
        [ -e "$f" ] || continue
        NOTES_ARGS+=(--sha "$(basename "$f")=$(shasum -a 256 "$f" | awk '{print $1}')")
    done
}

if [ "$DRY" = 1 ]; then
    step "dry-run：以下步骤都不会执行"
    if [ "$VERSION" != "$CUR" ]; then echo "bump: VERSION 与清单 -> $VERSION"; else echo "版本已是 ${VERSION}，无需 bump"; fi
    echo "CHANGELOG: [Unreleased] -> [$VERSION] - $DATE"
    echo "commit: chore(release): ${VERSION}（只含 VERSION / CHANGELOG / 五个清单）"
    echo "check: scripts/check-version.sh"
    if [ "$BUILD" = 1 ]; then echo "build: npm run build + cargo test + tauri build (app,dmg + updater 产物，需签名私钥)"; fi
    echo "tag: $TAG"
    echo "release: gh release create $TAG${PRERELEASE:+ $PRERELEASE} --title \"MIMI $VERSION: $SUMMARY\""
    if [ "$PUSH" = 1 ]; then echo "push: origin HEAD + $TAG"; fi
    step "release 正文预览（取自 [Unreleased] 段）"
    scripts/release-notes.sh unreleased
    exit 0
fi

command -v gh >/dev/null 2>&1 || { echo "error: gh is required" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "error: gh 未登录" >&2; exit 1; }
if gh release view "$TAG" >/dev/null 2>&1; then
    echo "error: release $TAG already exists" >&2
    exit 1
fi

step "1/6 版本与清单"
if [ "$VERSION" != "$CUR" ]; then
    scripts/bump-version.sh "$VERSION"
else
    ./scripts/check-version.sh
fi

step "2/6 CHANGELOG 收口"
if ! grep -q "^## \[$VERSION\]" CHANGELOG.md; then
    awk -v v="$VERSION" -v d="$DATE" '
        !done && /^## \[Unreleased\]$/ {
            print "## [Unreleased]"; print "";
            print "## [" v "] - " d;
            done = 1; next
        }
        { print }
    ' CHANGELOG.md > CHANGELOG.md.tmp && mv CHANGELOG.md.tmp CHANGELOG.md
    echo "[$VERSION] - $DATE"
else
    echo "CHANGELOG 已有 [$VERSION] 段"
fi

step "3/6 校验"
./scripts/check-version.sh

step "4/6 提交发版准备"
git add VERSION CHANGELOG.md package.json package-lock.json src-tauri/Cargo.toml src-tauri/tauri.conf.json cli/Cargo.toml
if ! git diff --cached --quiet; then
    git commit -m "chore(release): $VERSION"
else
    echo "没有需要提交的发版准备改动"
fi

step "5/6 构建与测试"
if [ "$BUILD" = 1 ]; then
    # 应用内更新包必须 minisign 签名：没有私钥 tauri build 不产出 .app.tar.gz/
    # .sig，老用户就收不到应用内更新。私钥默认放在仓库外，生成与备份见
    # docs/release.md「应用内更新」。
    KEY="${TAURI_SIGNING_PRIVATE_KEY:-$HOME/.config/mimi-updater/minisign.key}"
    # Rust 侧不展开 ~：先展开再检查与导出，否则 CLI 把字面 ~ 当密钥内容报解码错误。
    case "$KEY" in
        "~"*) KEY="$HOME/${KEY#\~}" ;;
    esac
    # 路径样的值才做存在性检查；密钥内容（单行 base64 或多行 secret key）
    # CLI 直接接受，跳过检查。
    if [[ "$KEY" == *$'\n'* ]] || [[ "$KEY" =~ ^[A-Za-z0-9+/=]{64,}$ ]]; then
        :
    else
        [ -f "$KEY" ] || {
            echo "error: updater 签名私钥不存在：$KEY" >&2
            echo "       生成：npx tauri signer generate -w ~/.config/mimi-updater/minisign.key" >&2
            exit 1
        }
    fi
    export TAURI_SIGNING_PRIVATE_KEY="$KEY"
    npm run build
    (cd src-tauri && cargo test)
    npm run tauri build -- --bundles app,dmg
    # 没有签名证书时 Tauri 只留下链接器给二进制打的 ad-hoc 标记，app 包本身
    # 没签名，Gatekeeper 会报「已损坏」。signingIdentity=- 用 ad-hoc 签名整个
    # bundle；这里拦住任何未签名的产物，避免再发出去。
    codesign --verify --deep --strict \
        "$ROOT/src-tauri/target/release/bundle/macos/MIMI.app"
fi

step "6/6 tag 与 release"
collect_assets
if [[ "$VERSION" == *-* ]]; then
    # 预发布版：上一个 tag 可以是任意版本。
    PREV="$(git tag --list 'v*' --sort=-v:refname | grep -v "^$TAG$" | head -1 || true)"
else
    # 正式版：对比上一个正式版 tag，让跨预发布版并入的贡献者与变更
    # 同样进入致谢段与“完整变更”链接。
    PREV="$(git tag --list 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | grep -v "^$TAG$" | head -1 || true)"
fi

git rev-parse --verify "$TAG" >/dev/null 2>&1 || git tag "$TAG"
THANKS_ARGS=()
if [ "$PUSH" = 1 ]; then
    # 先推 tag，GitHub 的 release notes 生成器才能按 tag 区间找出首次贡献者。
    git push origin "$TAG"
    if [ -n "$PREV" ]; then
        if ! contributors="$(scripts/first-contributors.sh "$TAG" "$PREV")"; then
            echo "warning: 无法从 GitHub 读取首次贡献者，release 正文将不含致谢段" >&2
            contributors=""
        fi
        while IFS= read -r contributor; do
            if [ -n "$contributor" ]; then
                THANKS_ARGS+=(--new-contributor "$contributor")
            fi
        done <<< "$contributors"
    fi
elif [ -n "$PREV" ]; then
    echo "note: --no-push 不推送 tag，跳过首次贡献者致谢；正式发布时会自动补上" >&2
fi

notes_args
if [ "${#THANKS_ARGS[@]}" -gt 0 ]; then
    scripts/release-notes.sh "$VERSION" "${NOTES_ARGS[@]}" "${THANKS_ARGS[@]}" > "$STAGE/notes.md"
else
    scripts/release-notes.sh "$VERSION" "${NOTES_ARGS[@]}" > "$STAGE/notes.md"
fi
make_update_manifest

ASSETS=("$STAGE/MIMI-$VERSION.dmg" \
    "$STAGE/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz" \
    "$STAGE/MIMI-$VERSION-$UPDATER_ARCH.app.tar.gz.sig" \
    "$STAGE/update.json")
if [ "$PUSH" = 1 ]; then
    gh release create "$TAG" ${PRERELEASE:+"$PRERELEASE"} --title "MIMI $VERSION: $SUMMARY" --notes-file "$STAGE/notes.md" "${ASSETS[@]}"
    git push origin HEAD
else
    echo "tag $TAG 已在本地创建，release 未发布。准备好后："
    echo "  git push origin HEAD && git push origin $TAG"
    echo "  gh release create $TAG${PRERELEASE:+ $PRERELEASE} --title \"MIMI $VERSION: $SUMMARY\" --notes-file $STAGE/notes.md ${ASSETS[*]}"
fi

printf '\n发版完成：https://github.com/imi4u36d/mimi/releases/tag/%s\n' "$TAG"