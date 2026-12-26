#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 「点个 Star」弹窗台账逻辑自检（仓库无前端测试框架，此为可复现检查脚本）：
//
//   node scripts/star-prompt-selftest.mjs
//
// 用 vite 自带的 esbuild 把 src/lib/starPrompt.ts 编译进内存（不落盘），以
// stub 的 localStorage 跑触发条件边界用例：消息阈值、天数阈值、静默、完成、
// 损坏台账、存储不可用。任一失败以非零码退出。
// 注意：模块级 storageBroken 标志在同一次 import 内持久，「存储不可用」
// 场景必须排在最后。

import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = await build({
  entryPoints: [`${root}src/lib/starPrompt.ts`],
  bundle: true,
  format: "esm",
  write: false,
});
const mod = await import(
  `data:text/javascript;base64,${Buffer.from(
    result.outputFiles[0].text,
  ).toString("base64")}`
);

const DAY = 86_400_000;
const now = Date.now();
const results = [];
const check = (name, ok) => results.push(`${ok ? "PASS" : "FAIL"} ${name}`);

function makeStore(seed = null) {
  let data = seed;
  return {
    getItem: (key) => (key === "mimi.starPrompt" ? data : null),
    setItem: (_key, value) => {
      data = value;
    },
    peek: () => data,
  };
}

// —— 正常存储：触发条件 ——
globalThis.localStorage = makeStore();
const fresh = mod.ensureStarPrompt();
check("首启：不弹窗", mod.shouldShowStarPrompt(fresh, now) === false);
check("首启：记下 firstSeenAt", fresh.firstSeenAt <= now && fresh.sentMessages === 0);

for (let i = 0; i < 19; i += 1) mod.noteMessageSent();
const twentieth = mod.noteMessageSent();
check("19 条消息：不弹窗", mod.shouldShowStarPrompt({ ...twentieth, sentMessages: 19 }, now) === false);
check("20 条消息：弹窗", mod.shouldShowStarPrompt(twentieth, now) === true);

check(
  "首启满 7 天且 1 条消息：弹窗",
  mod.shouldShowStarPrompt(
    { firstSeenAt: now - 7 * DAY - 1000, sentMessages: 1, dismissedUntil: 0, done: false },
    now,
  ) === true,
);
check(
  "首启满 7 天但 0 条消息：不弹窗",
  mod.shouldShowStarPrompt(
    { firstSeenAt: now - 7 * DAY - 1000, sentMessages: 0, dismissedUntil: 0, done: false },
    now,
  ) === false,
);
check(
  "首启 6 天 5 条消息：不弹窗",
  mod.shouldShowStarPrompt(
    { firstSeenAt: now - 6 * DAY, sentMessages: 5, dismissedUntil: 0, done: false },
    now,
  ) === false,
);

// —— 静默与完成 ——
const snoozed = { ...twentieth, dismissedUntil: now + 30 * DAY };
check("静默期内：不弹窗", mod.shouldShowStarPrompt(snoozed, now) === false);
check(
  "静默到期：弹窗",
  mod.shouldShowStarPrompt(snoozed, now + 30 * DAY + 1000) === true,
);
mod.snoozeStarPrompt();
check("静默落盘", JSON.parse(globalThis.localStorage.peek()).dismissedUntil > now);
mod.markStarPromptDone();
check(
  "点过 star：永不再弹",
  mod.shouldShowStarPrompt(JSON.parse(globalThis.localStorage.peek()), now + 999 * DAY) === false,
);

// —— 损坏台账：按新数据恢复，不停用 ——
globalThis.localStorage = makeStore("{not json");
const recovered = mod.ensureStarPrompt();
check("损坏 JSON：恢复", recovered !== null && recovered.sentMessages === 0);
check("损坏 JSON：被新台账覆盖", globalThis.localStorage.peek() !== "{not json");
globalThis.localStorage = makeStore(JSON.stringify({ firstSeenAt: "x" }));
check("字段非法：恢复", mod.ensureStarPrompt() !== null);

// —— 存储不可用：整体停用（必须排在最后，storageBroken 持久） ——
globalThis.localStorage = {
  getItem: () => null,
  setItem() {
    throw new Error("denied");
  },
};
check("写入被拒：ensure 返回 null", mod.ensureStarPrompt() === null);
check("写入被拒：note 返回 null", mod.noteMessageSent() === null);
check("写入被拒：不弹窗", mod.shouldShowStarPrompt(null) === false);

globalThis.localStorage = {
  getItem() {
    throw new Error("denied");
  },
  setItem() {
    throw new Error("denied");
  },
};
check("读写抛异常：ensure 返回 null", mod.ensureStarPrompt() === null);
check("读写抛异常：note 返回 null", mod.noteMessageSent() === null);
mod.markStarPromptDone();
mod.snoozeStarPrompt();
check("读写抛异常：标记动作不抛错", true);

const failed = results.filter((row) => row.startsWith("FAIL"));
console.log(results.join("\n"));
if (failed.length > 0) {
  console.error(`${failed.length}/${results.length} checks failed`);
  process.exit(1);
}
console.log(`all ${results.length} checks passed`);