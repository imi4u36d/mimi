#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 wangzhuo
# Print first-time contributors for a GitHub release as LOGIN=URL lines.
#
#   scripts/first-contributors.sh v3.1.9-dev1 v3.1.8
#
# GitHub's release notes generator is the source of truth: its
# "New Contributors" section lists authors whose first contribution to the
# repository landed in this release. The release script turns these lines into
# the release body's `## 致谢` section. Prints nothing when there are none.
set -euo pipefail

TAG="${1:?usage: scripts/first-contributors.sh <tag> <previous-tag>}"
PREV="${2:?usage: scripts/first-contributors.sh <tag> <previous-tag>}"
REPO="${GITHUB_REPOSITORY:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"

gh api -X POST "repos/$REPO/releases/generate-notes" \
    -f tag_name="$TAG" -f previous_tag_name="$PREV" --jq .body |
awk '
    /^## New Contributors/ { insec = 1; next }
    insec && /^## / { exit }
    insec && /^\* @/ {
        sub(/^\* @/, "")
        marker = " made their first contribution in "
        pos = index($0, marker)
        if (pos > 0) printf "%s=%s\n", substr($0, 1, pos - 1), substr($0, pos + length(marker))
    }
'
