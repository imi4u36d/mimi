#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 顶栏灵动岛通知调度逻辑自检（仓库无前端测试框架，仿 star-prompt-selftest.mjs）：
//
//   node scripts/toast-selftest.mjs
//
// 用 esbuild 把 src/lib/toast.ts 编译进内存（不落盘），注入可控伪时钟，
// 验证形态分流、分级时长、同文合并、抢占队列、悬停精确剩余时长暂停、
// 悬停清空防卡死、轮转与上限裁剪。任一失败以非零码退出。

import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = await build({
  entryPoints: [`${root}src/lib/toast.ts`],
  bundle: true,
  format: "esm",
  write: false,
});
const mod = await import(
  `data:text/javascript;base64,${Buffer.from(
    result.outputFiles[0].text,
  ).toString("base64")}`
);

function createFakeClock() {
  let now = 0;
  let nextHandle = 1;
  const timers = new Map();
  return {
    clock: {
      now: () => now,
      setTimeout: (fn, ms) => {
        const handle = nextHandle++;
        timers.set(handle, { at: now + Math.max(0, ms), fn });
        return handle;
      },
      clearTimeout: (handle) => {
        timers.delete(handle);
      },
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let earliest = null;
        let earliestHandle = null;
        for (const [handle, entry] of timers.entries()) {
          if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
            earliest = entry;
            earliestHandle = handle;
          }
        }
        if (!earliest) break;
        now = earliest.at;
        timers.delete(earliestHandle);
        earliest.fn();
      }
      now = target;
    },
  };
}

const results = [];
const check = (name, ok) => results.push(`${ok ? "PASS" : "FAIL"} ${name}`);

// —— 1. 形态分流 ——
check(
  "形态：短 success → compact",
  mod.toastIslandMode({ tone: "good", title: "网关地址已复制" }) === "compact",
);
check(
  "形态：短 info → compact",
  mod.toastIslandMode({ tone: "info", title: "oMLX 正在启动" }) === "compact",
);
check(
  "形态：短 warning → compact",
  mod.toastIslandMode({ tone: "warn", title: "最多只能添加 4 个附件" }) === "compact",
);
check(
  "形态：短 action → inline-action",
  mod.toastIslandMode({
    tone: "accent",
    title: "发现新版本 3.2.0",
    action: { label: "去更新", onClick: () => {} },
  }) === "inline-action",
);
check(
  "形态：超长 title → expanded",
  mod.toastIslandMode({
    tone: "info",
    title: "这是一条非常非常非常非常非常非常非常长的通知标题用于测试展开态",
  }) === "expanded",
);
check(
  "形态：多行 title → expanded",
  mod.toastIslandMode({ tone: "info", title: "第一行\n第二行" }) === "expanded",
);
check(
  "形态：带 description → expanded",
  mod.toastIslandMode({ tone: "info", title: "提示", description: "详情内容" }) === "expanded",
);
check(
  "形态：error 始终 → expanded",
  mod.toastIslandMode({ tone: "bad", title: "出错了" }) === "expanded",
);

// —— 2. 分级时长与 duration: 0 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  mod.toast.success("已保存");
  check("时长：compact 默认 3200ms", mod.getToastSnapshot()[0].duration === 3200);
  fake.advance(3199);
  check("时长：3199ms 仍在", mod.getToastSnapshot().length === 1);
  fake.advance(1);
  check("时长：3200ms 自动消失", mod.getToastSnapshot().length === 0);

  mod.toast.warning("警告");
  check("时长：warn 默认 5000ms", mod.getToastSnapshot()[0].duration === 5000);
  mod.dismissToast();

  mod.toast({ tone: "accent", title: "新版本", action: { label: "更新", onClick: () => {} } });
  check("时长：action 默认 6500ms", mod.getToastSnapshot()[0].duration === 6500);
  mod.dismissToast();

  mod.toast.error("失败");
  check("时长：error 默认 7000ms", mod.getToastSnapshot()[0].duration === 7000);
  mod.dismissToast();

  mod.toast({ tone: "info", title: "常驻", duration: 0 });
  fake.advance(60_000);
  check("时长：duration=0 不自动消失", mod.getToastSnapshot().length === 1);
}

// —— 3. 同文合并 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  mod.toast.success("设置已保存");
  fake.advance(1000);
  mod.toast.success("设置已保存");
  mod.toast.success("设置已保存");
  const list = mod.getToastSnapshot();
  check("去重：队列长度仍为 1", list.length === 1);
  check("去重：count = 3", list[0].count === 3);
  check("去重：bumpSeq = 2", list[0].bumpSeq === 2);
  fake.advance(3199);
  check("去重：重置剩余时长未提前消失", mod.getToastSnapshot().length === 1);
  fake.advance(1);
  check("去重：重置满 3200ms 后消失", mod.getToastSnapshot().length === 0);
}

// —— 4. 抢占队列与恢复 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  const idA = mod.toast.error("引擎启动失败");
  fake.advance(2000);
  const idB = mod.toast.success("已复制");
  let list = mod.getToastSnapshot();
  check("抢占：最新 B 在栈顶", list.length === 2 && list[1].id === idB);
  check("抢占：A 冻结剩余 5000ms", list[0].id === idA && list[0].remaining === 5000);
  fake.advance(3200);
  list = mod.getToastSnapshot();
  check("抢占：B 消失后 A 回到栈顶", list.length === 1 && list[0].id === idA);
  fake.advance(4999);
  check("抢占：A 剩余时间准确未提前消失", mod.getToastSnapshot().length === 1);
  fake.advance(1);
  check("抢占：A 按剩余 5000ms 自动消失", mod.getToastSnapshot().length === 0);
}

// —— 5. 悬停暂停与精确剩余时长恢复 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  mod.toast.success("已复制");
  fake.advance(1500);
  mod.pauseToasts();
  fake.advance(10_000);
  check("暂停：悬停期间不消失", mod.getToastSnapshot().length === 1);
  check("暂停：剩余时长冻结在 1700ms", mod.getToastSnapshot()[0].remaining === 1700);
  mod.resumeToasts();
  fake.advance(1699);
  check("恢复：1699ms 仍在", mod.getToastSnapshot().length === 1);
  fake.advance(1);
  check("恢复：精确 1700ms 后消失", mod.getToastSnapshot().length === 0);
}

// —— 6. 悬停中关闭最后一条防卡死 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  const id = mod.toast.success("第一条");
  mod.pauseToasts();
  mod.dismissToast(id);
  check("防卡死：已清空", mod.getToastSnapshot().length === 0);
  mod.toast.success("第二条");
  fake.advance(3200);
  check("防卡死：下一条正常自动消失", mod.getToastSnapshot().length === 0);
}

// —— 7. 队列轮转 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  const id1 = mod.toast.info("通知 1");
  const id2 = mod.toast.info("通知 2");
  const id3 = mod.toast.info("通知 3");
  mod.rotateToasts();
  const list = mod.getToastSnapshot();
  check(
    "轮转：栈顶切为通知 2 且不丢项",
    list.length === 3 && list[0].id === id3 && list[1].id === id1 && list[2].id === id2,
  );
}

// —— 8. 队列上限裁剪 ——
{
  const fake = createFakeClock();
  mod.setToastClockForTests(fake.clock);
  for (let i = 1; i <= 7; i += 1) {
    mod.toast.info(`消息 ${i}`);
  }
  const list = mod.getToastSnapshot();
  check("上限：最多保留 5 条", list.length === 5);
  check("上限：保留最新 3..7", list[0].title === "消息 3" && list[4].title === "消息 7");
}

mod.setToastClockForTests();

const failed = results.filter((row) => row.startsWith("FAIL"));
console.log(results.join("\n"));
if (failed.length > 0) {
  console.error(`${failed.length}/${results.length} checks failed`);
  process.exit(1);
}
console.log(`all ${results.length} checks passed`);
