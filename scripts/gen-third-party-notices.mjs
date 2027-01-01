#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// Regenerate THIRD_PARTY_NOTICES.md at the repository root. The file is
// bundled into MIMI.app/Contents/Resources and opened from the About page, so
// it must be committed alongside any dependency change. Run with `npm run
// notices`; requires `npm install` and a warm cargo registry (metadata runs
// offline against the lockfile).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "THIRD_PARTY_NOTICES.md");
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([._-].*)?$/i;

// Deduplicated license documents keyed by content hash. Cargo and npm ship
// the same Apache/MIT/BSD texts hundreds of times; one copy per distinct text
// keeps the bundled notices readable without dropping any notice.
const blocks = new Map();

function addBlock(text) {
  const normalized = text.replace(/\r\n/g, "\n").trim() + "\n";
  const hash = createHash("sha256").update(normalized).digest("hex");
  if (!blocks.has(hash)) blocks.set(hash, normalized);
  return hash;
}

function readLicenseFile(path) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim() + "\n";
}

function licenseFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((entry) => {
      if (!LICENSE_FILE.test(entry)) return false;
      try {
        return statSync(join(directory, entry)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

function repositoryUrl(value) {
  const raw = typeof value === "string" ? value : value?.url;
  if (!raw) return null;
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return `https://github.com/${raw}`;
  return raw
    .replace(/^github:/, "https://github.com/")
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/\.git$/, "");
}

function npmNameFromKey(key) {
  const marker = "node_modules/";
  return key.slice(key.lastIndexOf(marker) + marker.length);
}

function readPackageJson(directory) {
  const path = join(directory, "package.json");
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

function npmComponents() {
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
  const components = [];
  for (const [key, info] of Object.entries(lock.packages ?? {})) {
    if (!key.startsWith("node_modules/")) continue;
    // Runtime tree only: dev/build tooling never reaches the app bundle.
    if (info.dev || info.devOptional) continue;
    const directory = join(ROOT, key);
    const pkg = readPackageJson(directory);
    const name = pkg.name || npmNameFromKey(key);
    const component = {
      ecosystem: "npm",
      name,
      version: pkg.version || info.version || "",
      license: pkg.license || info.license || "unknown",
      repository: repositoryUrl(pkg.repository || info.repository),
      texts: [],
    };
    for (const file of licenseFiles(directory)) {
      component.texts.push(addBlock(readLicenseFile(join(directory, file))));
    }
    if (name === "@lobehub/icons-static-png" && component.texts.length === 0) {
      // The published tarball omits its LICENSE file. Its README states
      // "Copyright © 2023 LobeHub" and MIT; reproduce that notice explicitly.
      const mit = readFileSync(join(ROOT, "LICENSE"), "utf8")
        .replace(/^Copyright \(c\).*$/m, "Copyright (c) 2023 LobeHub")
        .replace(/\r\n/g, "\n");
      component.texts.push(addBlock(mit));
      component.note = "the published npm tarball ships no LICENSE file; notice taken from the upstream README";
    }
    components.push(component);
  }
  return components;
}

function cargoComponents() {
  const byKey = new Map();
  for (const workspace of ["src-tauri", "cli"]) {
    const metadata = JSON.parse(
      execFileSync(
        "cargo",
        ["metadata", "--format-version", "1", "--locked", "--offline"],
        {
          cwd: join(ROOT, workspace),
          encoding: "utf8",
          maxBuffer: 128 * 1024 * 1024,
        },
      ),
    );
    for (const pkg of metadata.packages) {
      if (!pkg.source) continue; // local workspace crates (mimi itself)
      const key = `${pkg.name}@${pkg.version}`;
      const directory = dirname(pkg.manifest_path);
      let component = byKey.get(key);
      if (!component) {
        component = {
          ecosystem: "cargo",
          name: pkg.name,
          version: pkg.version,
          license: pkg.license || "unknown",
          repository: repositoryUrl(pkg.repository),
          texts: [],
        };
        if (pkg.authors?.length) component.authors = pkg.authors;
        byKey.set(key, component);
      }
      for (const file of licenseFiles(directory)) {
        component.texts.push(addBlock(readLicenseFile(join(directory, file))));
      }
    }
  }
  return [...byKey.values()];
}

function blockId(hash) {
  return `L${String([...blocks.keys()].sort().indexOf(hash) + 1).padStart(3, "0")}`;
}

function renderComponents(title, intro, components) {
  const lines = [`## ${title}`, "", intro, ""];
  const sorted = [...components].sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
    a.version.localeCompare(b.version),
  );
  for (const component of sorted) {
    const details = [
      `\`${component.name}\` ${component.version}`,
      `License: ${component.license}`,
    ];
    if (component.texts.length > 0) {
      const ids = [...new Set(component.texts)].map(blockId).sort();
      details.push(`Texts: ${ids.join(", ")}`);
    }
    if (component.authors?.length) {
      details.push(`Authors: ${component.authors.join(", ")}`);
    }
    if (component.repository) details.push(component.repository);
    if (component.note) details.push(`Note: ${component.note}`);
    lines.push(`- ${details.join(" — ")}`);
  }
  lines.push("");
  return lines;
}

function fenceFor(text) {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) {
    longest = Math.max(longest, match[0].length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

function main() {
  const npm = npmComponents();
  const cargo = cargoComponents();
  const sortedHashes = [...blocks.keys()].sort();

  const lines = [
    "<!-- Generated by scripts/gen-third-party-notices.mjs; do not edit by hand. -->",
    "",
    "# Third-Party Notices",
    "",
    "MIMI is released under the MIT License (see [LICENSE](LICENSE)).",
    "This file lists the third-party software and assets distributed with or used",
    "by MIMI and reproduces the license texts shipped in their packages. A",
    "component without a license file is listed with its declared SPDX expression",
    "and source repository. Regenerate after dependency changes with `npm run notices`.",
    "",
    ...renderComponents(
      "npm dependencies",
      "Production dependencies from package-lock.json (dev/build tooling is excluded).",
      npm,
    ),
    ...renderComponents(
      "Rust crates",
      "Crates from src-tauri/Cargo.lock and cli/Cargo.lock resolved for the application and terminal-client builds (including build-time dependencies).",
      cargo,
    ),
    "## Brand assets and engine runtimes",
    "",
    "- Model family brand icons: 15 icons come from [`@lobehub/icons-static-png`](https://github.com/lobehub/lobe-icons) (MIT, Copyright (c) 2023 LobeHub); the Phi mark is the Microsoft Phi official brand asset.",
    "- Brand names and logos are trademarks of their respective owners and are used for identification only.",
    "- Inference engine runtimes (Splash, oMLX, MTPLX, MLX-Serve, FLiTo and NUOMI) are downloaded separately as packs; each pack carries the upstream project's own LICENSE and NOTICE files.",
    "- The Splash pack also carries MIMI's `LICENSE-MIMI` for the bundled serve wrapper.",
    "",
    "## License texts",
    "",
    "Each block below is referenced by ID from the component lists above.",
    "",
  ];

  for (const hash of sortedHashes) {
    const text = blocks.get(hash);
    const fence = fenceFor(text);
    lines.push(`### ${blockId(hash)}`, "", `${fence}text`, text.trimEnd(), fence, "");
  }

  writeFileSync(OUTPUT, lines.join("\n"), "utf8");
  const blockIds = `L001–L${String(sortedHashes.length).padStart(3, "0")}`;
  process.stdout.write(
    `wrote ${OUTPUT} (${npm.length} npm, ${cargo.length} cargo, ${sortedHashes.length} license blocks ${blockIds})\n`,
  );
}

main();
