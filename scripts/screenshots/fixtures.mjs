// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 代码渲染截图的演示数据。
//
// 这里不是应用状态，是给 `mock-bridge.js` 喂的 fixtures：字段形状与
// `src/lib/types.ts` 一一对应，数值取自真实引擎 descriptor 与内置声音 /
// 默认设置（src-tauri），让渲染出来的界面和真机截图一样有内容。
// 改界面时只要 fixtures 还盖得住页面读到的字段，截图脚本就无需改动。

const GB = 1024 ** 3;

// 演示模型：oMLX 上跑着的 Qwen3-30B-A3B-4bit，另有一个备用模型。
const MODEL = "mlx-community/Qwen3-30B-A3B-4bit";

const ENGINE_DESCRIPTORS = [
  {
    id: "splash",
    name: "Splash",
    summary: "单模型 GGUF 运行时，专注 DFlash2 投机解码与视觉。",
    accent: "#D26A20",
    adapter: "splash",
    defaultPort: 8000,
    minMacos: "26.0",
    switchMode: "restart",
    capabilities: ["chat", "streaming", "vision", "reasoning", "single-model", "draft", "tool-use"],
    license: "Proprietary",
    upstreamRepository: "incoai/splash",
  },
  {
    id: "omlx",
    name: "oMLX",
    summary: "通用 MLX 引擎，多模型热切换，MTP / DFlash2 按模型配置。",
    accent: "#177F86",
    adapter: "omlx",
    defaultPort: 8100,
    minMacos: "15.0",
    switchMode: "hot",
    capabilities: ["chat", "streaming", "vision", "reasoning", "multi-model", "hot-load", "hot-unload", "model-rescan"],
    license: "Apache-2.0",
    upstreamRepository: "jundot/omlx",
  },
  {
    id: "mtplx",
    name: "MTPLX",
    summary: "专注 Qwen MTP 投机解码的单模型运行时。",
    accent: "#5B57C9",
    adapter: "mtplx",
    defaultPort: 8200,
    minMacos: "26.0",
    switchMode: "restart",
    capabilities: ["chat", "streaming", "vision", "reasoning", "single-model", "mtp", "serial"],
    license: "Apache-2.0",
    upstreamRepository: "youssofal/mtplx",
  },
  {
    id: "mlx-serve",
    name: "MLX-Serve",
    summary: "原生 MLX / GGUF 通用引擎，多模型热加载，无需 Python。",
    accent: "#0A84FF",
    adapter: "mlxserve",
    defaultPort: 8300,
    minMacos: "26.4",
    switchMode: "hot",
    capabilities: ["chat", "streaming", "vision", "reasoning", "image", "speech", "multi-model", "hot-load", "hot-unload", "model-rescan", "tool-use"],
    license: "MIT",
    upstreamRepository: "ddalcu/mlx-serve",
  },
];

const STOPPED_RUNTIME = {
  state: "stopped",
  phase: null,
  pid: null,
  port: null,
  model: null,
  startedAt: null,
  error: null,
  version: null,
  auxiliary: false,
  loadedModels: [],
  activeRequests: null,
  waitingRequests: null,
  memoryBytes: null,
  peakMemoryBytes: null,
  contextWindow: null,
  contextTokens: null,
  avgDecodeTps: null,
  avgPrefillTps: null,
  chip: null,
  unifiedMemoryBytes: null,
  draftAcceptance: null,
  cacheHitRate: null,
  throughput: null,
};

function message(fields) {
  return {
    id: fields.id,
    role: fields.role,
    content: fields.content,
    model: fields.model ?? null,
    createdAt: fields.createdAt,
    promptTokens: fields.promptTokens ?? null,
    completionTokens: fields.completionTokens ?? null,
    reasoningTokens: fields.reasoningTokens ?? null,
    cachedTokens: fields.cachedTokens ?? null,
    finishReason: fields.finishReason ?? null,
    seconds: fields.seconds ?? null,
    tokensPerSecond: fields.tokensPerSecond ?? null,
    firstTokenSeconds: fields.firstTokenSeconds ?? null,
    thinkingSeconds: fields.thinkingSeconds ?? null,
    reasoning: fields.reasoning ?? null,
    streaming: false,
    interrupted: false,
    error: null,
    toolCalls: [],
    toolResults: [],
    toolProtocol: null,
    attachmentNames: [],
    userImagePaths: [],
    imagePaths: [],
    imagePath: null,
    imageNote: null,
    imageSeed: null,
    imageModel: null,
    videoPath: null,
    videoNote: null,
    speechPaths: [],
    speechPath: null,
    speechNote: null,
  };
}

/**
 * @param {object} options
 * @param {"light"|"dark"} options.theme  深浅色（写进 settings.appearance）
 * @param {"overview"|"chat"|"settings"} options.page  初始页（settings.lastPage）
 * @param {string} options.version  应用版本号（写进 snapshot.version）
 */
export function buildFixtures({ theme = "light", page = "overview", version = "dev", windowLabel = "main" } = {}) {
  const now = Math.floor(Date.now() / 1000);

  const throughput = {
    liveDecodeTps: 41.6,
    liveDecodeMeasured: true,
    // 请求已进入解码：实时预填为空，最后一次实测预填留在 lastPrefillTps。
    livePrefillTps: null,
    lastPrefillTps: 612,
    pendingPrefillTokens: 0,
    pendingOutputTokens: 316,
    waitingRequests: 0,
    takenAt: now,
  };

  const runningRuntime = {
    ...STOPPED_RUNTIME,
    state: "ready",
    pid: 48213,
    port: 8100,
    model: MODEL,
    startedAt: now - 3600,
    version: "0.8.5",
    loadedModels: [MODEL],
    activeRequests: 1,
    waitingRequests: 0,
    memoryBytes: Math.round(17.8 * GB),
    peakMemoryBytes: Math.round(21.4 * GB),
    contextWindow: 32768,
    contextTokens: 9216,
    avgDecodeTps: 40.9,
    avgPrefillTps: 598,
    chip: "Apple M4 Pro",
    unifiedMemoryBytes: 36 * GB,
    draftAcceptance: 0.78,
    cacheHitRate: 0.64,
    throughput,
  };

  const engines = ENGINE_DESCRIPTORS.map((descriptor) => {
    const installed = descriptor.id !== "mlx-serve";
    return {
      ...descriptor,
      installed: installed
        ? {
            id: `pack-${descriptor.id}`,
            version: descriptor.id === "omlx" ? "0.8.5" : descriptor.id === "splash" ? "1.7.6" : "0.3.2",
            root: `/Applications/MIMI.app/Contents/Resources/packs/${descriptor.id}`,
            source: "user",
            removable: true,
          }
        : null,
      installedVersions: installed
        ? [
            {
              id: `pack-${descriptor.id}`,
              version: descriptor.id === "omlx" ? "0.8.5" : descriptor.id === "splash" ? "1.7.6" : "0.3.2",
              root: `/Applications/MIMI.app/Contents/Resources/packs/${descriptor.id}`,
              source: "user",
              removable: true,
            },
          ]
        : [],
      enabled: true,
      autoStart: descriptor.id === "omlx",
      lastModel: descriptor.id === "omlx" ? MODEL : null,
      imageModel: descriptor.id === "mlx-serve" ? "mlx-community/FLUX.1-Krea-dev-4bit" : null,
      configuredPort: null,
      tuning: {},
      draftAssignments: null,
      active: descriptor.id === "omlx",
      runtime: descriptor.id === "omlx" ? runningRuntime : STOPPED_RUNTIME,
      models:
        descriptor.id === "omlx"
          ? [
              {
                id: MODEL,
                engine: "omlx",
                name: "Qwen3-30B-A3B-4bit",
                path: `~/Library/Application Support/MIMI/omlx/models/${MODEL}`,
                bytes: Math.round(16.8 * GB),
                modified: now - 86400 * 3,
                quantization: "4-bit",
                family: "Qwen3",
                capabilities: ["chat", "streaming", "vision", "reasoning", "tool-use"],
                shared: false,
              },
              {
                id: "mlx-community/Qwen2.5-Coder-14B-4bit",
                engine: "omlx",
                name: "Qwen2.5-Coder-14B-4bit",
                path: "~/Library/Application Support/MIMI/omlx/models/mlx-community/Qwen2.5-Coder-14B-4bit",
                bytes: Math.round(8.1 * GB),
                modified: now - 86400 * 9,
                quantization: "4-bit",
                family: "Qwen2.5",
                capabilities: ["chat", "streaming", "reasoning"],
                shared: false,
              },
            ]
          : [],
    };
  });

  // 60 秒解码曲线：确定性波形，38–48 tok/s 之间起伏。
  const samples = Array.from({ length: 60 }, (_, i) => ({
    at: now - 59 + i,
    tps: Number((41 + 5 * Math.sin(i / 5.5) + 2.5 * Math.sin(i / 2.3)).toFixed(2)),
  }));

  const recent = [
    {
      id: "req-4",
      at: now - 42,
      model: MODEL,
      engine: "omlx",
      protocol: "openai",
      client: "MIMI",
      promptTokens: 2048,
      completionTokens: 316,
      cachedTokens: 1536,
      firstTokenMs: 380,
      durationMs: 8100,
      decodeTps: 41.2,
      finishReason: "stop",
      error: null,
    },
    {
      id: "req-3",
      at: now - 60 * 7,
      model: MODEL,
      engine: "omlx",
      protocol: "anthropic",
      client: "Claude Code",
      promptTokens: 4096,
      completionTokens: 512,
      cachedTokens: 2048,
      firstTokenMs: 410,
      durationMs: 13200,
      decodeTps: 39.8,
      finishReason: "stop",
      error: null,
    },
    {
      id: "req-2",
      at: now - 60 * 19,
      model: "mlx-community/Qwen2.5-Coder-14B-4bit",
      engine: "omlx",
      protocol: "openai",
      client: "MIMI",
      promptTokens: 1024,
      completionTokens: 2048,
      cachedTokens: 0,
      firstTokenMs: 290,
      durationMs: 21400,
      decodeTps: 44.6,
      finishReason: "stop",
      error: null,
    },
    {
      id: "req-1",
      at: now - 60 * 43,
      model: MODEL,
      engine: "omlx",
      protocol: "openai",
      client: "Codex",
      promptTokens: 8192,
      completionTokens: 1024,
      cachedTokens: 6144,
      firstTokenMs: 520,
      durationMs: 26800,
      decodeTps: 38.4,
      finishReason: "stop",
      error: null,
    },
  ];

  const active = [
    {
      id: "req-5",
      model: MODEL,
      engine: "omlx",
      protocol: "openai",
      threadId: "thread-overview",
      startedAt: now - 42,
      enginePhase: "decode",
      tokens: 1284,
      elapsed: 42,
      firstTokenSeconds: 0.38,
      tps: 41.6,
      promptTokens: 2048,
      promptEstimated: false,
      promptProcessed: 2048,
      cancellable: true,
    },
    {
      // 预填中：有已处理份额（进度条 + 百分比），剩余按处理速率估算。
      id: "req-6",
      model: MODEL,
      engine: "omlx",
      protocol: "openai",
      threadId: null,
      startedAt: now - 9,
      enginePhase: "prefill",
      tokens: 0,
      elapsed: 9,
      firstTokenSeconds: null,
      tps: 0,
      promptTokens: 26800,
      promptEstimated: false,
      promptProcessed: 12300,
      cancellable: true,
    },
    {
      // 解码中但首字时长未知：进度文案 + 扫光条，剩余列回落到「生成中」。
      id: "req-7",
      model: MODEL,
      engine: "omlx",
      protocol: "claude",
      threadId: null,
      startedAt: now - 63,
      enginePhase: "decode",
      tokens: 820,
      elapsed: 63,
      firstTokenSeconds: null,
      tps: 42.1,
      promptTokens: 1024,
      promptEstimated: false,
      promptProcessed: 1024,
      cancellable: true,
    },
    {
      // 第四条：面板活跃会话恰好撑满「4 行不滚动」的上限。
      id: "req-8",
      model: MODEL,
      engine: "omlx",
      protocol: "openai",
      threadId: null,
      startedAt: now - 25,
      enginePhase: "decode",
      tokens: 512,
      elapsed: 25,
      firstTokenSeconds: 0.61,
      tps: 33.4,
      promptTokens: 512,
      promptEstimated: false,
      promptProcessed: 512,
      cancellable: true,
    },
  ];

  // 最近 14 天的活跃日历数据。
  const dayCounts = [3, 7, 2, 9, 12, 5, 8, 11, 4, 6, 10, 3, 7, 9];
  const usage = {
    days: Object.fromEntries(
      dayCounts.map((count, i) => {
        const day = new Date((now - (13 - i) * 86400) * 1000).toISOString().slice(0, 10);
        return [
          day,
          { requests: count, promptTokens: count * 3100, completionTokens: count * 420 },
        ];
      }),
    ),
  };

  const conversation = [
    message({
      id: "m1",
      role: "user",
      content: "把概览页改成固定一屏，不要再滚动了，五格指标并成一行。",
      createdAt: now - 300,
    }),
    message({
      id: "m2",
      role: "assistant",
      content:
        "改好了。概览页现在固定一屏：\n\n- 顶部英雄区收矮，预填充、解码、上下文、内存与 KV 缓存五格并成一行\n- 下半区两列工作台吃掉剩余高度，最近请求按可用高度裁剪\n- 窗口较矮时自动收起曲线、脚注与运行环境行，数字本身始终可见\n\n关键改动在 `Overview.tsx`，行模板从 `auto` 换成 `minmax(0, 1fr)`：\n\n```tsx\n<div className=\"grid minmax(0,1fr)_auto gap-4\">\n  <MetricCard label=\"解码\" value={decodeRate} />\n  ...\n</div>\n```\n\n五格统一走 accent 主题色，明暗主题都跟得上。",
      model: MODEL,
      createdAt: now - 292,
      promptTokens: 1842,
      completionTokens: 312,
      reasoningTokens: 186,
      cachedTokens: 1024,
      finishReason: "stop",
      seconds: 8.1,
      tokensPerSecond: 41.2,
      firstTokenSeconds: 0.38,
      thinkingSeconds: 3.2,
      reasoning:
        "用户要的是「不滚动」：先把英雄区高度压下来，再把五格并成一行；矮窗口下曲线可收，数字不能收。行模板用 minmax(0,1fr) 让上半区弹性、下半区固定。",
    }),
    message({
      id: "m3",
      role: "user",
      content: "窗口很矮的时候呢？",
      createdAt: now - 180,
    }),
    message({
      id: "m4",
      role: "assistant",
      content:
        "≤760px 高时自动收起曲线、脚注和运行环境行，只留数字和环形进度；再矮也不出滚动条。",
      model: MODEL,
      createdAt: now - 176,
      promptTokens: 2100,
      completionTokens: 64,
      cachedTokens: 1842,
      finishReason: "stop",
      seconds: 1.8,
      tokensPerSecond: 42.8,
      firstTokenSeconds: 0.31,
    }),
  ];

  const threads = [
    {
      id: "thread-overview",
      title: "概览改成单屏布局",
      updatedAt: now - 176,
      pinnedAt: null,
      workspaceId: null,
      voiceReplies: false,
      messages: conversation,
    },
    {
      id: "thread-gateway",
      title: "网关加一个 Anthropic 兼容端点",
      updatedAt: now - 86400,
      pinnedAt: null,
      workspaceId: null,
      voiceReplies: false,
      messages: [],
    },
    {
      id: "thread-draft",
      title: "Splash 的 DFlash2 草稿头怎么选",
      updatedAt: now - 86400 * 2,
      pinnedAt: now - 86400 * 2 + 60,
      workspaceId: null,
      voiceReplies: false,
      messages: [],
    },
  ];

  const snapshot = {
    version,
    supportDir: "~/Library/Application Support/MIMI",
    hardware: {
      chip: "Apple M4 Pro",
      cpuCores: 14,
      memoryBytes: 36 * GB,
      diskFreeBytes: Math.round(612 * GB),
      platform: "macOS",
    },
    settings: {
      appearance: theme,
      accentPreset: "iconOrange",
      accentSeed: null,
      gatewayPort: 9000,
      autoStartEngine: false,
      launchAtLogin: false,
      trayIcon: "dock+menubar",
      defaultEngine: "omlx",
      defaultModel: MODEL,
      temperature: 1.0,
      topP: 0.95,
      topK: 20,
      minP: 0.0,
      presencePenalty: 0.0,
      repetitionPenalty: 1.0,
      maxTokens: 0,
      thinkingMode: "on",
      reasoningEffort: "medium",
      systemPrompt: "",
      hfEndpoint: "",
      hfToken: "",
      hubSource: "huggingFace",
      chatColumnWidth: 780,
      lastPage: page,
      reduceMotion: true,
      settingsVersion: 1,
      activeVoiceId: "mimi-official",
      speechStyle:
        "体现咪咪娘的声音：年轻灵动的少女声线，音色清甜柔软、明亮干净，带一点猫系慵懒和俏皮感；平时语速轻快自然，陪伴时柔和松弛，认真处理技术问题时吐字清晰利落，不要机械播音腔，不要过度幼态。",
    },
    engines,
    activeEngine: "omlx",
    defaultEngine: "omlx",
    chat: { threads, activeThreadId: "thread-overview", conversation },
    workspaces: [
      { path: "~/zhuo/mimi", name: "mimi", sortIndex: 0, pinnedAt: null },
    ],
    downloads: [],
    gateway: { running: true, port: 9000, baseUrl: "http://127.0.0.1:9000/v1", failure: null },
    metrics: { recent, samples, active, usage, liveTps: 41.6 },
    logs: [
      { seq: 1, at: now - 3600, source: "omlx", level: "info", text: "engine ready on 127.0.0.1:8100 (v0.8.5)" },
      { seq: 2, at: now - 3590, source: "gateway", level: "info", text: "listening on http://127.0.0.1:9000/v1" },
      { seq: 3, at: now - 300, source: "omlx", level: "info", text: `loaded ${MODEL}` },
      { seq: 4, at: now - 292, source: "app", level: "info", text: "chat stream finished: 312 tokens in 8.1s" },
      { seq: 5, at: now - 42, source: "omlx", level: "info", text: "decode 41.6 tok/s, cache hit 64%" },
    ],
    issues: [],
    startedAt: now - 3600,
  };

  return { snapshot, throughput, windowLabel };
}
