// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 浏览器里的 Tauri 桥替身：让 `dist/` 里的真实前端在没有 Rust 后端的
// Playwright 浏览器里跑起来。`@tauri-apps/api` 只依赖
// `window.__TAURI_INTERNALS__` 上的 invoke / transformCallback /
// convertFileSrc / metadata，这里逐一实现；命令路由到 fixtures.mjs 生成的
// 数据，未登记的命令记进 `window.__MIMI_MOCK__.unknown` 并返回 null，
// 渲染脚本会把它们报出来，缺哪个补哪个。
//
// 另注入一组 macOS 红绿灯：真实窗口里它们由系统绘制（titleBarStyle
// Overlay，顶栏左侧预留 pl-[84px]），浏览器里没有，这里按系统样式补上，
// 让渲染图和真机窗口一致。它们只是窗口装饰，不是应用 UI。

(() => {
  const fixtures = window.__MIMI_FIXTURES__ ?? {};
  const snapshot = fixtures.snapshot ?? {};

  const callbacks = new Map();
  let callbackId = 1;
  let eventId = 1;

  const allModels = () => snapshot.engines?.flatMap((engine) => engine.models ?? []) ?? [];

  const routes = {
    // 启动与刷新：整个应用状态都从这两个命令来。
    bootstrap: () => snapshot,
    refresh: () => snapshot,
    // 每秒一拍的吞吐轮询与指标 / 日志刷新。
    engine_throughput: () => fixtures.throughput ?? null,
    metrics: () => snapshot.metrics ?? null,
    system_memory_usage: () => {
      const totalBytes = snapshot.hardware?.memoryBytes ?? 36 * 1024 * 1024 * 1024;
      return { usedBytes: Math.round(totalBytes * 0.62), totalBytes };
    },
    // 概览「系统状态」卡：数值取自 M 系列真机探量的量级，固定不变保证截图可复现。
    system_metrics: () => ({
      cpuUsage: 23.4,
      gpuUsage: 91.2,
      cpuTempC: 74.6,
      gpuTempC: 81.3,
      fanRpm: 1520,
      thermalState: 0,
    }),
    logs: () => snapshot.logs ?? [],
    // 顶栏与窗口。
    fullscreen_mode: () => "none",
    gateway_info: () => snapshot.gateway ?? null,
    // 设置页各分区与命令面板会顺手拉的列表。
    all_models: allModels,
    models: allModels,
    workspaces: () => snapshot.workspaces ?? [],
    download_tasks: () => snapshot.downloads ?? [],
    pack_tasks: () => [],
    pack_index: () => ({
      engines: {},
      installed: {},
      source: "mock",
      sourceNote: null,
      updatedAt: Math.floor(Date.now() / 1000),
      available: false,
      error: null,
      cached: false,
    }),
    repo_installs: () => [],
    draft_options: () => ({
      model: null,
      editable: false,
      note: null,
      automatic: null,
      options: [],
      current: "off",
      selectedPath: null,
    }),
    // 写操作在截图里一律落空：不写盘、不生效，界面保持 fixtures 的样子。
    update_settings: () => snapshot.settings ?? null,
    set_page: () => null,
    log_js: () => null,
    // 事件订阅：返回自增 id 即可；mock 里事件永远不会来。
    "plugin:event|listen": () => eventId++,
    "plugin:event|unlisten": () => null,
    // 应用内更新：mock 默认「无新版本」，截图保持干净；验证设置页更新卡时，
    // 把 check_update 的返回值临时换成 UpdateMetadata（rid/currentVersion/version/body）。
    check_update: () => null,
    "plugin:process|restart": () => null,
  };

  window.__TAURI_INTERNALS__ = {
    // `getCurrentWindow()` 读这里；标签与 tauri.conf.json 的窗口一致（main / panel）。
    metadata: { currentWindow: { label: fixtures.windowLabel ?? "main" } },
    invoke(command, args) {
      const route = routes[command];
      if (route) return Promise.resolve(route(args));
      window.__MIMI_MOCK__.unknown.add(command);
      console.warn(`[flashcat-mock] unhandled command: ${command}`);
      return Promise.resolve(null);
    },
    transformCallback(callback) {
      const id = callbackId++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    convertFileSrc(filePath) {
      return filePath;
    },
  };

  window.__MIMI_MOCK__ = { unknown: new Set(), commands: Object.keys(routes) };

  // macOS 红绿灯（系统窗口装饰的替身）。
  const style = document.createElement("style");
  style.textContent = `
    .mimi-os-lights {
      position: fixed; left: 18px; top: 20px; z-index: 9999;
      display: flex; gap: 8px; pointer-events: none;
    }
    .mimi-os-lights span {
      width: 12px; height: 12px; border-radius: 50%;
      box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.12);
    }
  `;
  const lights = document.createElement("div");
  lights.className = "mimi-os-lights";
  lights.setAttribute("aria-hidden", "true");
  for (const color of ["#ff5f57", "#febc2e", "#28c840"]) {
    const dot = document.createElement("span");
    dot.style.background = color;
    lights.appendChild(dot);
  }
  document.addEventListener("DOMContentLoaded", () => {
    // 面板是无边框透明窗口，真机没有红绿灯装饰。
    if ((fixtures.windowLabel ?? "main") === "panel") return;
    document.body.appendChild(style);
    document.body.appendChild(lights);
  });
})();