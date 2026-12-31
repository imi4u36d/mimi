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
    // 只匹配裸包名：子路径 "@phosphor-icons/react/ssr" 留给桥接文件回落到上游图标本体。
    alias: [
      {
        find: /^@phosphor-icons\/react$/,
        replacement: fileURLToPath(
          new URL("./src/icons/phosphorBridge.tsx", import.meta.url),
        ),
      },
    ],
  },
  optimizeDeps: {
    exclude: ["midou-ui", "@phosphor-icons/react"],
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
