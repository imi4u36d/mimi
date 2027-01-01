#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 wangzhuo
#
# Build a self-contained NUOMI runtime pack from the upstream GitHub release tag:
#   <out>/nuomi/<version>/{manifest.json,bin/,server/,vendor/ml-flito/,models/}
#
# NUOMI is an independent engine repository (imi4u36d/nuomi). Its upstream
# `scripts/setup.sh` clones Apple's ml-flito and installs the pixi `infer`
# environment (no model weights). This script downloads the tagged source,
# runs that setup, bundles the runtime together with the pixi launcher, and
# writes a conventional manifest that launches `nuomi serve` against MIMI's
# model directory (`{models}` / `{model}`).
#
# Model weights are not part of the pack: they live under MIMI's model root
# (`~/Library/Application Support/MIMI/models/nuomi/<id>/`) and are installed
# separately by the model marketplace.
#
# Usage:
#   scripts/engines/build-nuomi-pack.sh [--version 0.0.1] [--out DIR]
#                                       [--min-macos 14.0] [--force] [--dry-run]

set -euo pipefail

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib-pack.sh"

ENGINE_ID="nuomi"
ENGINE_NAME="NUOMI"
UPSTREAM_REPO="imi4u36d/nuomi"
DEFAULT_VERSION="0.0.1"
DEFAULT_OUT="$ROOT/vendor/engines"
DEFAULT_PORT=8500
DEFAULT_MIN_MACOS="14.0"

VERSION="$DEFAULT_VERSION"
OUT="$DEFAULT_OUT"
MIN_MACOS=""
FORCE=0

usage() {
  cat <<'EOF'
Build a self-contained NUOMI runtime pack from the upstream GitHub tag.

Usage: build-nuomi-pack.sh [options]

  --version VER    NUOMI version to build (default: 0.0.1)
  --out DIR        output root; pack lands in DIR/nuomi/VER (default: vendor/engines)
  --min-macos VER  minimum macOS declared by the pack (default: 14.0, matching
                   FLiTo's Apple-silicon requirement)
  --force          replace an existing pack directory
  --dry-run        print the resolved target and exit without writing anything
  -h, --help       show this help
EOF
}

pack_parse_engine_arg() {
  case "$1" in
    --min-macos)
      [[ $# -ge 2 && -n "$2" ]] || die "--min-macos needs a value"
      MIN_MACOS="$2"; PACK_ARG_SHIFT=2
      ;;
    *) return 1 ;;
  esac
  return 0
}

pack_parse_common_args "$@"

[[ -n "$VERSION" ]] || die "--version must not be empty"
[[ "$VERSION" != v* ]] || VERSION="${VERSION#v}"
MIN_MACOS="${MIN_MACOS:-$DEFAULT_MIN_MACOS}"
[[ "$MIN_MACOS" =~ ^[0-9]+\.[0-9]+$ ]] || die "--min-macos must look like 14.0, got '$MIN_MACOS'"
[[ "$(uname -s)" == "Darwin" ]] || die "NUOMI packs can only be built on macOS"
[[ "$(uname -m)" == "arm64" ]] || die "NUOMI packs require an Apple Silicon (arm64) build host"
HOST_MAJOR="$(sw_vers -productVersion | cut -d. -f1)"
[[ "${MIN_MACOS%%.*}" -le "$HOST_MAJOR" ]] || die \
  "cannot target macOS $MIN_MACOS on a macOS $(sw_vers -productVersion) host"

pack_require_tools git curl tar shasum find cp mv mkdir grep /usr/bin/python3 /usr/bin/install
pack_begin "pass --force to replace it"

TMP_BASE="${TMPDIR:-/tmp}"
TMP_BASE="${TMP_BASE%/}"
WORK="$(mktemp -d "${TMP_BASE}/nuomi-pack.XXXXXX")"
pack_cleanup_add "$WORK"
pack_stage

step "Resolving ${UPSTREAM_REPO} ${VERSION} to a commit"
T=$(date +%s)
SOURCE_COMMIT="$(git ls-remote "https://github.com/${UPSTREAM_REPO}.git" \
  "refs/tags/v${VERSION}^{}" | awk 'NR == 1 { print $1 }')"
if [[ -z "$SOURCE_COMMIT" ]]; then
  SOURCE_COMMIT="$(git ls-remote "https://github.com/${UPSTREAM_REPO}.git" \
    "refs/tags/${VERSION}" | awk 'NR == 1 { print $1 }')"
fi
[[ -n "$SOURCE_COMMIT" ]] || die "could not resolve ${UPSTREAM_REPO} tag v${VERSION}"
printf '    commit: %s\n' "$SOURCE_COMMIT"
elapsed "$T"

step "Downloading NUOMI source for ${SOURCE_COMMIT:0:12}"
T=$(date +%s)
SOURCE_ARCHIVE="$WORK/nuomi-src.tar.gz"
curl -fL --retry 2 -o "$SOURCE_ARCHIVE" \
  "https://codeload.github.com/${UPSTREAM_REPO}/tar.gz/${SOURCE_COMMIT}"
SOURCE_DIR="$WORK/src"
pack_extract "$SOURCE_ARCHIVE" "$SOURCE_DIR" strip
[[ -f "$SOURCE_DIR/VERSION" ]] || die "upstream source is missing VERSION"
SOURCE_VERSION="$(tr -d '[:space:]' < "$SOURCE_DIR/VERSION")"
[[ "$SOURCE_VERSION" == "$VERSION" ]] || die \
  "upstream VERSION is '$SOURCE_VERSION', expected '$VERSION'"
[[ -x "$SOURCE_DIR/bin/nuomi" || -f "$SOURCE_DIR/bin/nuomi" ]] || die \
  "upstream source is missing bin/nuomi"
chmod +x "$SOURCE_DIR/bin/nuomi"
elapsed "$T"

step "Preparing NUOMI runtime (ml-flito + pixi infer environment)"
T=$(date +%s)
# setup.sh clones apple/ml-flito into vendor/ml-flito, applies NUOMI's warmup
# patch, and installs the pixi `infer` environment. Models are not downloaded.
( cd "$SOURCE_DIR" && bash scripts/setup.sh )
ML_FLITO="$SOURCE_DIR/vendor/ml-flito"
[[ -f "$ML_FLITO/demos/flito/fastapi_flito_demo.py" ]] || die \
  "NUOMI setup did not produce vendor/ml-flito/demos/flito/fastapi_flito_demo.py"
[[ -x "$ML_FLITO/.pixi/envs/infer/bin/python" ]] || die \
  "NUOMI setup did not produce the pixi infer environment"
grep -q -- "--no_generation_warmup" "$ML_FLITO/demos/flito/fastapi_flito_demo.py" || die \
  "NUOMI warmup patch was not applied to vendor/ml-flito"
elapsed "$T"

PIXI_BIN="$(command -v pixi 2>/dev/null || true)"
if [[ -z "$PIXI_BIN" && -x "$HOME/.pixi/bin/pixi" ]]; then
  PIXI_BIN="$HOME/.pixi/bin/pixi"
fi
[[ -n "$PIXI_BIN" && -x "$PIXI_BIN" ]] || die "pixi launcher was not installed by setup.sh"
PIXI_VERSION_OUTPUT="$("$PIXI_BIN" --version 2>/dev/null || true)"
[[ "$PIXI_VERSION_OUTPUT" == "pixi "* ]] || die \
  "pixi launcher did not report a version (got '${PIXI_VERSION_OUTPUT:-empty}')"

step "Assembling pack tree"
mkdir -p "$PACK_STAGING/bin" "$PACK_STAGING/server" "$PACK_STAGING/vendor/ml-flito"
install -m 755 "$SOURCE_DIR/bin/nuomi" "$PACK_STAGING/bin/nuomi"
install -m 755 "$PIXI_BIN" "$PACK_STAGING/bin/pixi"
install -m 644 "$SOURCE_DIR/server/nuomi_serve.py" "$PACK_STAGING/server/nuomi_serve.py"
cp "$SOURCE_DIR/VERSION" "$PACK_STAGING/VERSION"
cp "$SOURCE_DIR/README.md" "$PACK_STAGING/README.md"

# Only the runtime bits of ml-flito; drop .git, downloaded/generated results and
# notebook/doc trees. `third_party` is retained because mesh helpers import it.
for item in demos src libraries configs assets third_party pyproject.toml pixi.lock \
            LICENSE LICENSE_MODEL LICENSE_DATA ACKNOWLEDGEMENTS CITATION.cff README.md; do
  [[ -e "$ML_FLITO/$item" ]] || die "ml-flito runtime is missing $item"
  cp -R "$ML_FLITO/$item" "$PACK_STAGING/vendor/ml-flito/"
done
mkdir -p "$PACK_STAGING/vendor/ml-flito/.pixi/envs"
mv "$ML_FLITO/.pixi/envs/infer" "$PACK_STAGING/vendor/ml-flito/.pixi/envs/infer"
mkdir -p "$PACK_STAGING/vendor/ml-flito/results/tempdir" \
         "$PACK_STAGING/vendor/ml-flito/results/viewer_assets"

# The pixi env's editable installs (`lito`, `plibs`, `blender_rendering`) were
# written with the build checkout's absolute paths in `.pth` files. Repoint
# them at the copied tree using paths relative to site-packages, otherwise a
# relocated pack fails with `ModuleNotFoundError: lito`.
step "Relocating editable installs in the pixi environment"
/usr/bin/python3 - "$ML_FLITO" "$PACK_STAGING/vendor/ml-flito" \
  "$PACK_STAGING/vendor/ml-flito/.pixi/envs/infer/lib/python3.11/site-packages" <<'PY'
import glob, os, sys

old_root, new_root, site_packages = sys.argv[1:4]
old_roots = sorted(
    {os.path.normpath(old_root), os.path.realpath(old_root)},
    key=len,
    reverse=True,
)
rewritten = 0
for path in glob.glob(os.path.join(site_packages, "*.pth")):
    with open(path, encoding="utf-8") as handle:
        lines = handle.read().splitlines()
    changed = False
    for index, line in enumerate(lines):
        stripped = line.strip()
        if not stripped or stripped.startswith("import "):
            continue
        for root in old_roots:
            if stripped == root or stripped.startswith(root + os.sep):
                relative = os.path.relpath(
                    os.path.join(new_root, os.path.relpath(stripped, root)),
                    site_packages,
                )
                lines[index] = relative
                changed = True
                break
    if changed:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
        rewritten += 1
pack_root = os.path.realpath(new_root)
for path in glob.glob(os.path.join(site_packages, "*.pth")):
    with open(path, encoding="utf-8") as handle:
        for line in handle.read().splitlines():
            entry = line.strip()
            if not entry or entry.startswith(("import ", "#")):
                continue
            if os.path.isabs(entry):
                raise SystemExit(f"editable path is still absolute: {entry}")
            target = os.path.realpath(os.path.normpath(os.path.join(site_packages, entry)))
            if not target.startswith(pack_root + os.sep) or not os.path.isdir(target):
                raise SystemExit(f"editable path does not resolve inside the pack: {entry}")
print(f"    rewritten {rewritten} .pth file(s)")
PY

# Submodule checkouts carry a `.git` file; GIT metadata must not enter a pack.
find "$PACK_STAGING" -name .git -prune -exec rm -rf {} +

# Importing during the self-check below must not leave bytecode behind.
pack_clean_artifacts "$PACK_STAGING"

step "Writing manifest.json"
cat > "$PACK_STAGING/manifest.json" <<EOF
{
  "schemaVersion": 1,
  "id": "$ENGINE_ID",
  "name": "$ENGINE_NAME",
  "version": "$VERSION",
  "kind": "download",
  "arch": "arm64",
  "minMacOS": "$MIN_MACOS",
  "entrypoint": "bin/nuomi",
  "workingDirectory": ".",
  "modelsSubdirectory": "models",
  "launchProfiles": {
    "default": {
      "args": [
        "serve",
        "--port", "{port}",
        "--models-dir", "{models}",
        "--model", "{model}"
      ],
      "environment": {
        "PIXI_BIN": "{root}/bin/pixi",
        "NUOMI_MODELS_DIR": "{models}",
        "PYTHONUNBUFFERED": "1"
      }
    }
  },
  "health": { "path": "/health", "readyStatus": 200 },
  "models": { "path": "/models" },
  "defaultPort": $DEFAULT_PORT,
  "modelSwitch": "restart",
  "modelArgument": "name",
  "modelLayout": "flat",
  "capabilities": ["3d"],
  "startupTimeout": 1800,
  "portRangeSize": 20
}
EOF
pack_validate_manifest /usr/bin/python3
mkdir -p "$PACK_STAGING/models"

step "Verifying pack entrypoints"
PACK_VERSION="$("$PACK_STAGING/bin/nuomi" --version)"
[[ "$PACK_VERSION" == "$VERSION" ]] || die \
  "pack bin/nuomi reports '$PACK_VERSION', expected '$VERSION'"
"$PACK_STAGING/bin/pixi" --version | grep -q '^pixi ' || die \
  "bundled pixi launcher is not runnable"
[[ -x "$PACK_STAGING/bin/nuomi" && -x "$PACK_STAGING/bin/pixi" ]] || die \
  "pack entrypoints are not executable"

pack_fix_rpaths "$PACK_STAGING"
pack_clean_artifacts "$PACK_STAGING"
pack_swap

pack_print_summary
printf '    entrypoint: bin/nuomi (bundled pixi: %s)\n' "$PIXI_VERSION_OUTPUT"
printf '    models    : not bundled (installed under MIMI models/nuomi)\n'
pack_next_release_cmd "$MIN_MACOS"
