#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 wangzhuo
# Single source of truth for the release version.
#
# VERSION at the repository root is the only place the human edits. Everything
# else — Makefile, Cargo.toml, tauri.conf.json, package.json, CI — is checked
# against it by `make version-check`.
#
#   scripts/version.sh           1.4.2
#   scripts/version.sh --build   412      (monotonic commit count, for CFBundleVersion)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

read_version() {
    local file="$ROOT/VERSION"
    [ -f "$file" ] || { echo "error: $file is missing" >&2; exit 1; }
    local value
    value="$(tr -d '[:space:]' < "$file")"
    local semver_re='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'
    [[ "$value" =~ $semver_re ]] || {
        echo "error: VERSION must look like 1.2.3 or 1.2.3-dev1, got '$value'" >&2
        exit 1
    }
    printf '%s' "$value"
}

read_build_number() {
    local count
    count="$(git -C "$ROOT" rev-list --count HEAD 2>/dev/null || echo 1)"
    printf '%s' "$count"
}

case "${1:-}" in
    --build) read_build_number ;;
    --tag)   printf 'v%s' "$(read_version)" ;;
    "")      read_version ;;
    *)       echo "usage: scripts/version.sh [--build|--tag]" >&2; exit 2 ;;
esac
