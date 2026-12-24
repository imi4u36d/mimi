import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/// 构建时记录当前代码所在的最新合并提交，关于页用它标记这次运行对应哪次合并。
/// 没有 git 仓库（源码打包）或历史里没有合并提交时返回 null，关于页不显示该行。
function latestMerge(): { hash: string; subject: string; date: string } | null {
  try {
    const out = execFileSync(
      "git",
      ["log", "--merges", "-1", "--format=%h%x1f%s%x1f%cd", "--date=short"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (!out) return null;
    const [hash, subject, date] = out.split("\x1f");
    return { hash, subject, date };
  } catch {
    return null;
  }
}

/// `define` 只在构建打包时生效，dev server 不替换；虚拟模块在两种模式下都按需加载。
function latestMergeModule(): Plugin {
  const virtualId = "virtual:latest-merge";
  const resolvedId = "\u0000" + virtualId;
  return {
    name: "latest-merge",
    resolveId(id) {
      if (id === virtualId) return resolvedId;
    },
    load(id) {
      if (id === resolvedId) {
        return `export const latestMerge = ${JSON.stringify(latestMerge())};`;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), latestMergeModule()],
  resolve: {
    alias: {
      // midou UI 库以源码内嵌（src/midou，见该目录 README）；npm 包名已被
      // 无关项目占用，alias 让导入写法与上游包名保持一致。
      midou: fileURLToPath(new URL("./src/midou/index.ts", import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "safari15",
    sourcemap: false,
  },
});
