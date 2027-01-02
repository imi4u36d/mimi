// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { FamilyMark } from "../components/FamilyMark";
import { EngineMark } from "../components/Brand";
import { OnboardingCard } from "../components/OnboardingCard";
import { isImageModel, isSpeechModel } from "../lib/capabilities";
import {
  BarChart,
  Button,
  copyText,
  cx,
  Icon,
  type IconName,
  Magnetic,
  MiniRing,
  Pill,
  PulseDot,
  Segmented,
  Select,
  type SelectGroup,
  SpotlightCard,
  springs,
  Tooltip,
  useOverlayEscape,
} from "midou-ui";
import { toast } from "../lib/toast";
import { api, errorMessage } from "../lib/api";
import {
  bytes,
  dateKey,
  displayModel,
  duration,
  gb,
  memory,
  modelQuant,
  rate,
  relativeTime,
  todayKey,
  tokens,
  tokensShort,
  uptime,
} from "../lib/format";
import {
  buildSevenDayActivity,
  estimateSavings,
  useAnimatedNumber,
  useDocumentVisible,
  useNowTick,
  useStabilizedLiveRate,
  useWindowFocused,
  type DayActivityPoint,
} from "../lib/overviewMetrics";
import type {
  ActiveProgress,
  ChatThread,
  EngineView,
  MetricsSnapshot,
  ModelRow,
  RequestRecord,
} from "../lib/types";
import { useApp } from "../store";

type RequestFilter = "all" | "chat" | "api";

// 概览的实时轮询统一为一秒一拍：解码读数由 store 的共享管线驱动，
// 米器采样跟同一节奏。
const METRICS_POLL_MS = 1000;
// 空闲（无进行中的请求/流式输出）且窗口获得焦点时放慢到 5 秒：macOS 上
// 可见但被别的应用挡住的窗口 `document.hidden` 仍为 false，每秒重绘会让
// WebKit 的 GPU 图层池长期驻留约 190 MB；聚焦时也降频，失焦空闲时停拍。
const IDLE_POLL_MS = 5000;

// 已节省卡的视图偏好（total/today），与 updater.ts 的渠道选择同模式。
const SAVINGS_VIEW_STORAGE_KEY = "mimi.overview.savingsView";

function tokenPair(done: number, total: number): string {
  if (total >= 100000) {
    return `${done > 0 ? tokensShort(done) : "0"} / ${tokensShort(total)} tok`;
  }
  return `${tokens(done)} / ${tokens(total)} tok`;
}

export function OverviewPage() {
  const { t } = useTranslation();
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const settings = useApp((state) => state.snapshot?.settings);
  const gateway = useApp((state) => state.snapshot?.gateway);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const chat = useApp((state) => state.snapshot?.chat);
  const snapshotMetrics = useApp((state) => state.snapshot?.metrics);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const engineThroughput = useApp((state) => state.engineThroughput);
  // 解码速率读 store 的共享稳定管线（每秒一拍，EMA + 断流保持）：
  // 顶栏渲染的是同一份，两处数字与节奏始终同步。
  const decodeLive = useApp((state) => state.liveDecodeRate);
  // 窗口在后台时不轮询：米器、系统内存与图表秒针都等回到前台再走。
  const visible = useDocumentVisible();
  const windowFocused = useWindowFocused();
  const streamingCount = useApp((state) => Object.keys(state.streaming).length);
  const setPage = useApp((state) => state.setPage);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const switchModel = useApp((state) => state.switchModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const updateSettings = useApp((state) => state.updateSettings);

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [metricsAtMs, setMetricsAtMs] = useState<number>(() => Date.now());
  const [systemMemory, setSystemMemory] = useState<{
    usedBytes: number;
    totalBytes: number;
  } | null>(null);
  const [systemMetrics, setSystemMetrics] = useState<SystemReadings | null>(null);
  const [filter, setFilter] = useState<RequestFilter>("all");
  const [powerBusy, setPowerBusy] = useState(false);
  const [sessionsExpanded, setSessionsExpanded] = useState(false);
  useOverlayEscape(sessionsExpanded, () => setSessionsExpanded(false));

  const engine =
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    engines.find((row) => row.installed) ??
    null;
  const runtime = engine?.runtime;
  const running = runtime
    ? runtime.state !== "stopped" && runtime.state !== "failed"
    : false;
  const model =
    (selectedEngineId === engine?.id ? selectedModel : null) ??
    runtime?.model ??
    engine?.lastModel ??
    selectedModel ??
    null;
  const selectedRow = engine?.models.find((row) => row.id === model) ?? null;
  // 首启引导：onboarding 为 pending 时概览只渲染三步引导卡（替换 hero 与遥测）；
  // 三步全勾即落盘 done 并在本会话显示成功态；跳过落盘 dismissed。重置 effect
  // 保证设置页重触发（done/dismissed → pending）后卡片能重新打开。
  const onboarding = settings?.onboarding;
  const [onboardingCelebrate, setOnboardingCelebrate] = useState(false);
  const [onboardingClosed, setOnboardingClosed] = useState(false);
  const onboardAllDone =
    engines.some((row) => row.installed) &&
    Boolean(engine?.installed && engine.models.length > 0) &&
    engine?.runtime.state === "ready";

  useEffect(() => {
    if (onboarding === "pending") {
      setOnboardingCelebrate(false);
      setOnboardingClosed(false);
    }
  }, [onboarding]);

  useEffect(() => {
    if (onboarding === "pending" && onboardAllDone) {
      setOnboardingCelebrate(true);
      void updateSettings({ onboarding: "done" });
    }
  }, [onboarding, onboardAllDone, updateSettings]);

  const onboardingVisible =
    onboarding === "pending" || (onboardingCelebrate && !onboardingClosed);

  // The switcher spans every engine, not just the selected one: each engine is
  // a group, and picking a model from another group hands the switch to that
  // engine the same way the chat page's picker does. Model id 仅引擎内唯一，
  // 选项值以「引擎\u0000模型」复合键建立索引，选中变化时还原回 (engine, model)。
  const { selectGroups, pickMap } = useMemo(() => {
    const pickMap = new Map<string, { engine: EngineView; model: ModelRow }>();
    const groups: SelectGroup[] = engines
      .map((row) => ({
        key: row.id,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <EngineMark engine={row.id} accent={row.accent} size={12} />
            {row.name}
            {row.id === engine?.id ? (
              <span className="rounded-[5px] bg-well px-1.5 py-px text-[9.5px] font-normal">
                {t("overview.current")}
              </span>
            ) : null}
          </span>
        ),
        options: row.models
          .filter((m) => !isImageModel(m) && !isSpeechModel(m))
          .map((m) => {
            const key = `${row.id}\u0000${m.id}`;
            pickMap.set(key, { engine: row, model: m });
            return {
              value: key,
              label: displayModel(m.id),
              disabled: Boolean(switchingModel),
              // searchable 只命中 value / label / keywords / description，
              // 完整模型 id、引擎名、家族与量化放进 keywords。
              keywords: `${m.id} ${row.name} ${m.family ?? ""} ${m.quantization ?? ""}`,
            };
          }),
      }))
      .filter((group) => group.options.length > 0);
    return { selectGroups: groups, pickMap };
  }, [engines, engine?.id, switchingModel, t]);

  // 当前选中只认当前引擎下的模型（与旧菜单 active 口径一致）；当前模型不在
  // 可选列表里（如权重被移走）时返回空串，触发器退回 placeholder 显示短名。
  const selectedModelKey = useMemo(() => {
    if (!engine || !model) return "";
    const key = `${engine.id}\u0000${model}`;
    return pickMap.has(key) ? key : "";
  }, [pickMap, engine, model]);

  const handlePickModel = (key: string) => {
    const entry = pickMap.get(key);
    if (!entry || switchingModel) return;
    // 点中当前已选项不重复触发切换（Select 自行收起弹层）。
    if (entry.engine.id === engine?.id && entry.model.id === model) return;
    void switchModel(entry.engine.id, entry.model.id);
  };

  // 有请求/引擎在动：米器、系统读数与秒针都按 1 秒走，即使窗口被别的
  // 应用挡住（用户可能在另一块屏上看进度）。全部空闲时，失焦暂停轮询、
  // 聚焦降到 IDLE_POLL_MS，避免每秒重绘把 WebKit GPU 图层池钉在高水位。
  const inFlight =
    streamingCount > 0 ||
    engines.some(
      (row) =>
        row.runtime.state === "starting" ||
        row.runtime.state === "loading" ||
        (row.runtime.activeRequests ?? 0) > 0 ||
        (row.runtime.waitingRequests ?? 0) > 0,
    ) ||
    (metrics?.active.length ?? snapshotMetrics?.active.length ?? 0) > 0;
  const pollMs = !visible
    ? 0
    : inFlight
      ? METRICS_POLL_MS
      : windowFocused
        ? IDLE_POLL_MS
        : 0;

  // 米器、系统内存与系统状态同一拍取回并一次提交，一轮只触发一次渲染；
  // 任一通道失败保留上一份读数（首拍可能抢在米器之前，下一拍恢复）。
  useEffect(() => {
    if (pollMs === 0) return;
    let alive = true;
    const tick = async () => {
      const [metricsResult, memoryResult, systemResult] = await Promise.allSettled([
        api.metrics(),
        api.systemMemory(),
        api.systemMetrics(),
      ]);
      if (!alive) return;
      if (metricsResult.status === "fulfilled") {
        setMetrics(metricsResult.value);
        setMetricsAtMs(Date.now());
      }
      if (memoryResult.status === "fulfilled") setSystemMemory(memoryResult.value);
      if (systemResult.status === "fulfilled") setSystemMetrics(systemResult.value);
    };
    void tick();
    const timer = window.setInterval(() => void tick(), pollMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pollMs]);

  const live: MetricsSnapshot = metrics ??
    snapshotMetrics ?? {
      samples: [],
      recent: [],
      active: [],
      usage: { days: {} },
      liveTps: 0,
    };

  // 省钱估算：本地台账全部历史按三价折算——未命中输入按输入价、命中缓存按
  // 输入价×折扣、输出按输出价。价格未填时卡片显示破折号引导。
  const savingsTotals = Object.values(live.usage.days).reduce(
    (sum, day) => ({
      prompt: sum.prompt + day.promptTokens,
      cached: sum.cached + Math.min(day.cachedTokens ?? 0, day.promptTokens),
      completion: sum.completion + day.completionTokens,
    }),
    { prompt: 0, cached: 0, completion: 0 },
  );
  const inputPrice = settings?.inputPrice ?? 0;
  const outputPrice = settings?.outputPrice ?? 0;
  const cacheDiscount = settings?.cacheDiscount ?? 0;
  const pricesSet = inputPrice > 0 || outputPrice > 0;
  const totalSavings = estimateSavings(
    savingsTotals.prompt,
    savingsTotals.cached,
    savingsTotals.completion,
    inputPrice,
    outputPrice,
    cacheDiscount,
  );
  const totalTokens = savingsTotals.prompt + savingsTotals.completion;

  // 已节省卡的视图：累计 / 今日，点击切换并记住选择（localStorage 在受限
  // 环境可能抛异常，读写都包 try/catch，仿 updater.ts 的模式）。
  const [savingsView, setSavingsView] = useState<"total" | "today">(() => {
    try {
      return localStorage.getItem(SAVINGS_VIEW_STORAGE_KEY) === "today"
        ? "today"
        : "total";
    } catch {
      return "total";
    }
  });
  const toggleSavingsView = () => {
    setSavingsView((view) => {
      const next = view === "total" ? "today" : "total";
      try {
        localStorage.setItem(SAVINGS_VIEW_STORAGE_KEY, next);
      } catch {
        // 忽略：写不进去只影响下次启动的默认视图。
      }
      return next;
    });
  };

  // 今日口径：台账里没有今天的记录时全部记 0，不算异常。
  const todayRecord = live.usage.days[todayKey()];
  const todayTokens = todayRecord
    ? todayRecord.promptTokens + todayRecord.completionTokens
    : 0;
  const todaySavings = todayRecord
    ? estimateSavings(
        todayRecord.promptTokens,
        Math.min(todayRecord.cachedTokens ?? 0, todayRecord.promptTokens),
        todayRecord.completionTokens,
        inputPrice,
        outputPrice,
        cacheDiscount,
      )
    : 0;

  const savingsAmount = savingsView === "total" ? totalSavings : todaySavings;
  const savingsTokenCount =
    savingsView === "total" ? totalTokens : todayTokens;

  const activeCount = running
    ? Math.max(runtime?.activeRequests ?? 0, live.active.length)
    : 0;
  const waitingCount = running
    ? Math.max(
        engineThroughput?.waitingRequests ?? 0,
        runtime?.throughput?.waitingRequests ?? 0,
        runtime?.waitingRequests ?? 0,
      )
    : 0;
  const busy = running && (activeCount > 0 || waitingCount > 0);

  const effectiveThroughput = busy ? (engineThroughput ?? runtime?.throughput ?? null) : null;

  // Prefill keeps its last measurement after the request moves on to decode:
  // the engine's `current_prefill_batch` still holds it, so the card shows the
  // number without the LIVE badge instead of falling back to "—".
  const lastPrefillTps =
    runtime?.state === "ready"
      ? ((engineThroughput ?? runtime?.throughput)?.lastPrefillTps ?? null)
      : null;

  const rawPrefillLive = effectiveThroughput?.livePrefillTps ?? null;

  const resetKey = `${engine?.id ?? ""}::${model ?? ""}::${running ? "1" : "0"}`;

  // Kept per engine::model::running scope and truly cleared when the scope
  // changes: a hidden key comparison alone would resurrect the old reading
  // when the same engine and model come back (stop → restart, or A → B → A).
  const prevScopeRef = useRef(resetKey);
  const lastDecodeRef = useRef<number | null>(null);
  const lastContextRef = useRef<number | null>(null);
  if (prevScopeRef.current !== resetKey) {
    prevScopeRef.current = resetKey;
    lastDecodeRef.current = null;
    lastContextRef.current = null;
  }

  const prefillLive = useStabilizedLiveRate(rawPrefillLive, busy, resetKey, 1200);

  const nowMs = useNowTick(pollMs > 0, inFlight ? 500 : IDLE_POLL_MS);

  const earliestCreatedAt = useMemo(() => {
    let earliest: number | null = null;
    for (const thread of chat?.threads ?? []) {
      for (const message of thread.messages) {
        if (
          typeof message.createdAt === "number" &&
          message.createdAt > 0 &&
          (earliest === null || message.createdAt < earliest)
        ) {
          earliest = message.createdAt;
        }
      }
    }
    return earliest;
  }, [chat?.threads]);

  const recent = live.recent;
  const active = live.active;

  const prefill = useMemo(() => {
    const val = prefillLive.isLive ? prefillLive.value : null;
    const isLive = val !== null && val > 0.05;
    return {
      value: isLive ? val : null,
      isLive,
      pendingTokens: effectiveThroughput?.pendingPrefillTokens ?? 0,
    };
  }, [
    prefillLive.isLive,
    prefillLive.value,
    effectiveThroughput?.pendingPrefillTokens,
  ]);

  const decode = useMemo(() => {
    const val = decodeLive.isLive ? decodeLive.value : null;
    const isLive = val !== null && val > 0.05;
    return {
      value: isLive ? val : null,
      isLive,
    };
  }, [decodeLive.isLive, decodeLive.value]);

  // Decode keeps its last measurement the same way prefill does: once the
  // stabilizer clears, the card shows the final rate without the LIVE badge
  // instead of falling back to "—". The store stamps its rate with the scope
  // it belongs to; skip a reading that still carries the previous scope so a
  // switch mid-decode does not adopt the old model's rate.
  if (decode.value !== null && decodeLive.key === resetKey) {
    lastDecodeRef.current = decode.value;
  }
  const decodeDisplay = decode.value ?? lastDecodeRef.current;

  const prefillDisplay =
    prefill.value ??
    (lastPrefillTps !== null && lastPrefillTps > 0.05 ? lastPrefillTps : null);

  const cacheHitInfo = useMemo<{
    rate: number | null;
    source: "engine" | "recent" | null;
  }>(() => {
    if (
      running &&
      runtime?.cacheHitRate !== null &&
      runtime?.cacheHitRate !== undefined
    ) {
      return {
        rate: Math.max(0, Math.min(1, runtime.cacheHitRate)),
        source: "engine",
      };
    }
    let cached = 0;
    let prompt = 0;
    for (const row of recent.slice(0, 20)) {
      cached += row.cachedTokens;
      prompt += row.promptTokens;
    }
    if (prompt <= 0) return { rate: null, source: null };
    return { rate: Math.min(1, cached / prompt), source: "recent" };
  }, [running, runtime?.cacheHitRate, recent]);

  const activeExactContext = useMemo(() => {
    const engineId = engine?.id;
    const activeExact = active.reduce((best, row) => {
      if (engineId && row.engine !== engineId) return best;
      if (
        model &&
        row.model !== model &&
        displayModel(row.model) !== displayModel(model)
      ) {
        return best;
      }
      if (row.promptEstimated || (row.promptTokens ?? 0) <= 0) return best;
      return Math.max(best, (row.promptTokens ?? 0) + row.tokens);
    }, 0);
    const engineCtx =
      running && (runtime?.contextTokens ?? 0) > 0
        ? (runtime?.contextTokens ?? 0)
        : 0;
    return Math.max(activeExact, engineCtx);
  }, [active, engine?.id, model, running, runtime?.contextTokens]);

  const activeEstimatedContext = useMemo(() => {
    const engineId = engine?.id;
    return active.reduce((best, row) => {
      if (engineId && row.engine !== engineId) return best;
      if ((row.promptTokens ?? 0) <= 0) return best;
      return Math.max(best, (row.promptTokens ?? 0) + row.tokens);
    }, 0);
  }, [active, engine?.id]);

  const contextUsed = useMemo(() => {
    // Context occupancy is live state: what the engine reports holding plus
    // what in-flight requests carry. A stopped or freshly started engine with
    // no requests holds nothing, no matter what previous sessions or the chat
    // log used to send.
    if (!running) return 0;
    return Math.max(activeExactContext, activeEstimatedContext);
  }, [running, activeExactContext, activeEstimatedContext]);

  // Same retention for context occupancy: an idle engine truly holds no
  // context, but the card keeps the final reading while this scope lives.
  // Only write while busy so a stale engine reading from just before a
  // switch is not adopted by the new selection.
  if (contextUsed > 0 && busy) {
    lastContextRef.current = contextUsed;
  }
  const contextDisplay =
    contextUsed > 0 ? contextUsed : (lastContextRef.current ?? 0);

  const elapsedDriftSeconds = metrics ? Math.max(0, (nowMs - metricsAtMs) / 1000) : 0;
  const activeRows = useMemo(
    () =>
      buildActiveRows(
        active,
        chat?.threads ?? [],
        prefill.value,
        decode.value,
        elapsedDriftSeconds,
      ),
    [active, chat?.threads, prefill.value, decode.value, elapsedDriftSeconds],
  );
  const queuedCount = activeRows.filter((row) => row.phase === "queued").length;
  const doneRows = useMemo(() => buildDoneRows(recent), [recent]);
  const filteredDone = useMemo(() => {
    const list =
      filter === "chat"
        ? doneRows.filter((row) => row.dialect === "chat" || row.fromMimi)
        : filter === "api"
          ? doneRows.filter((row) => row.dialect !== "chat" && !row.fromMimi)
          : doneRows;
    return list;
  }, [doneRows, filter]);

  const sevenDays = useMemo(
    () => buildSevenDayActivity(live.usage.days, nowMs),
    [live.usage.days, nowMs],
  );

  const animatedPrefill = useAnimatedNumber(prefillDisplay, 280);
  const animatedDecode = useAnimatedNumber(decodeDisplay, 280);
  const ceiling = runtime?.contextWindow ?? null;
  const ctxShare =
    ceiling && ceiling > 0 ? Math.min(1, contextDisplay / ceiling) : 0;
  const animatedCtxPct = useAnimatedNumber(
    ceiling ? ctxShare * 100 : null,
    320,
  );

  if (!settings || !gateway || !hardware) return null;

  const gatewayPort = settings.gatewayPort ?? 9000;
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${gatewayPort}/v1`;
  const gatewayClaude = gatewayBase.replace(/\/v1\/?$/, "");

  // 数据视觉与英雄区环境光统一跟随主题色；家族色只出现在家族徽标/标记（FamilyMark）。
  const accent = "var(--accent)";

  const quant = selectedRow?.quantization ?? modelQuant(model);
  const modelSize =
    selectedRow && selectedRow.bytes > 0 ? bytes(selectedRow.bytes) : null;
  const runUptime = running ? uptime(runtime?.startedAt, nowMs) : "";
  const chipLabel = runtime?.chip || hardware.chip;
  const metaItems = [
    quant ? { text: quant, liveDot: false } : null,
    modelSize ? { text: modelSize, liveDot: false } : null,
    chipLabel ? { text: chipLabel, liveDot: false } : null,
    running && runUptime
      ? { text: t("overview.uptime", { uptime: runUptime }), liveDot: true }
      : earliestCreatedAt
        ? { text: t("overview.since", { date: dateKey(earliestCreatedAt) }), liveDot: false }
        : null,
  ].filter((item): item is { text: string; liveDot: boolean } => Boolean(item));

  const isReady = runtime?.state === "ready";

  const phaseLive: "prefill" | "decode" | "active" | "idle" = prefill.isLive
    ? "prefill"
    : decode.isLive
      ? "decode"
      : activeCount > 0
        ? "active"
        : "idle";

  const stopRequest = async (id: string) => {
    try {
      if (await api.cancelRequest(id)) {
        toast.info(t("overview.requestStopped"));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handleStart = async () => {
    if (!engine) {
      openSettingsSection("engines");
      return;
    }
    setPowerBusy(true);
    try {
      await api.startEngine(engine.id, model);
      toast.info(t("overview.engineStarting", { name: engine.name }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPowerBusy(false);
    }
  };

  const memoryBytes = running ? (runtime?.memoryBytes ?? null) : null;
  const totalMem = systemMemory?.totalBytes || hardware.memoryBytes;
  const memoryFraction =
    systemMemory && totalMem > 0
      ? Math.min(1, systemMemory.usedBytes / totalMem)
      : 0;

  return (
    // 舞台底色：画布令牌 + 顶部一抹强调色环境光（color-mix 派生自库令牌），
    // 夜间光晕略强。引导卡与仪表板是两棵完全不同的树，落盘状态切换时
    // 用 AnimatePresence 交叉过渡，不再整页硬切。
    <AnimatePresence mode="wait" initial={false}>
      {onboardingVisible ? (
        <motion.div
          key="onboarding"
          className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_4.5%,transparent),transparent_72%)] dark:bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_7.5%,transparent),transparent_72%)]"
          initial={{ y: 6, scale: 0.985 }}
          animate={{ y: 0, scale: 1 }}
          transition={springs.gentle}
        >
          <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] items-center justify-center px-5 pb-4 pt-4">
            <OnboardingCard
              engine={engine}
              phase={onboardAllDone ? "ready" : "steps"}
              onFinish={() => setOnboardingClosed(true)}
            />
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="dashboard"
          className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_4.5%,transparent),transparent_72%)] dark:bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_7.5%,transparent),transparent_72%)]"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={{ duration: 0.18 }}
        >
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] flex-col gap-3 px-5 pb-4 pt-4">
        {/* 1. 顶部动态 Hero 舞台 */}
        {/* overflow-visible! 让模型下拉弹层能伸出 hero 卡；库的 spotlight 层是
            方角 inset-0 元素，改用 [&>span] 按卡片圆角收边（border-glow 层同值
            收边无副作用）；环境光晕由内层裁剪容器收边，观感与整卡裁剪一致。 */}
        <SpotlightCard
          className="shrink-0 overflow-visible! px-5 py-3.5 [&>span]:rounded-[var(--radius-card)]"
          padding="none"
        >
          {/* 相位响应式环境光晕 */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[var(--radius-card)]"
          >
            <motion.div
              aria-hidden="true"
              animate={
                phaseLive !== "idle" || isReady
                  ? { opacity: [0.72, 1, 0.72], scale: [1, 1.03, 1] }
                  : { opacity: 0.35, scale: 1 }
              }
              transition={
                phaseLive !== "idle" || isReady
                  ? { duration: 3.8, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 0.7 }
              }
              className="pointer-events-none absolute -top-24 -left-16 h-[240px] w-[420px] rounded-full blur-3xl"
              style={{
                background: `radial-gradient(closest-side, color-mix(in oklab, ${accent} ${
                  phaseLive !== "idle" ? "18%" : isReady ? "12%" : "6%"
                }, transparent), transparent 72%)`,
              }}
            />
          </div>

          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              <div
                className="relative flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[12px] bg-surface transition-shadow duration-500 dark:bg-raised"
                style={{
                  boxShadow:
                    running || phaseLive !== "idle"
                      ? `0 0 0 1px color-mix(in oklab, ${accent} 34%, transparent), 0 8px 22px -10px color-mix(in oklab, ${accent} 50%, transparent)`
                      : "0 0 0 1px var(--line)",
                }}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={model ? `family:${model}` : engine ? `engine:${engine.id}` : "chip"}
                    className="flex items-center justify-center"
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ duration: 0.16 }}
                  >
                    {model ? (
                      <FamilyMark id={model} hint={selectedRow?.family} size={38} bare />
                    ) : engine ? (
                      <EngineMark
                        engine={engine.id}
                        accent={engine.accent}
                        size={38}
                        className="rounded-[10px]"
                      />
                    ) : (
                      <Icon name="chip" size={22} className="text-ink3" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.h1
                      key={model ? `model:${model}` : engine ? "no-model" : "no-engine"}
                      className={cx(
                        "truncate text-[19px] leading-tight font-semibold tracking-[-0.025em] sm:text-[21px]",
                        model ? "text-ink" : "text-ink3",
                      )}
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={{ duration: 0.15 }}
                    >
                      {model ? displayModel(model) : engine ? t("overview.noModelSelected") : t("overview.noEngineInstalled")}
                    </motion.h1>
                  </AnimatePresence>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink3">
                  {engine ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-ink2">
                      <EngineMark
                        engine={engine.id}
                        accent={engine.accent}
                        size={14}
                        className="rounded-[3px]"
                      />
                      <span>{engine.name}</span>
                    </span>
                  ) : null}
                  {metaItems.map((item, index) => (
                    <span key={`${item.text}-${index}`} className="inline-flex items-center gap-1.5">
                      {engine || index > 0 ? (
                        <span className="text-ink3/45">·</span>
                      ) : null}
                      {item.liveDot ? (
                        <PulseDot color="var(--good)" size={6} active />
                      ) : null}
                      <span className={cx("num", item.liveDot && "text-ink2")}>{item.text}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <AnimatePresence mode="wait" initial={false}>
                {running && settings.hideChatPage ? null : running ? (
                  <motion.div
                    key="go-chat"
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.16 }}
                  >
                    <Magnetic>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="chat"
                        onClick={() => setPage("chat")}
                      >
                        {t("overview.goChat")}
                      </Button>
                    </Magnetic>
                  </motion.div>
                ) : (
                  <motion.div
                    key="start-engine"
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.16 }}
                  >
                    <Magnetic>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="play"
                        loading={powerBusy}
                        onClick={() => void handleStart()}
                      >
                        {engine ? t("overview.startEngine") : t("overview.configureEngine")}
                      </Button>
                    </Magnetic>
                  </motion.div>
                )}
              </AnimatePresence>
              {engine ? (
                <AnimatePresence mode="wait" initial={false}>
                  {selectGroups.length > 0 ? (
                    <motion.div
                      key="model-select"
                      initial={{ y: 3 }}
                      animate={{ y: 0 }}
                      transition={{ duration: 0.16 }}
                    >
                      <Select
                        value={selectedModelKey}
                        groups={selectGroups}
                        onChange={handlePickModel}
                        icon="models"
                        size="sm"
                        align="right"
                        menuWidth={280}
                        searchable
                        searchPlaceholder={t("models.pickerSearch")}
                        emptyText={t("models.pickerNoMatch")}
                        className="w-[200px]"
                        placeholder={
                          model ? displayModel(model) : t("overview.switchModel")
                        }
                      />
                    </motion.div>
                  ) : (
                    // 所有引擎都还没有可对话模型：下拉无处可列，退化为直达
                    // 「设置 → 模型」的引导按钮。
                    <motion.div
                      key="no-chat-models"
                      initial={{ y: 3 }}
                      animate={{ y: 0 }}
                      transition={{ duration: 0.16 }}
                    >
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="models"
                        onClick={() => openSettingsSection("models")}
                      >
                        {t("overview.noChatModels")}
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>
              ) : null}
            </div>
          </div>

        </SpotlightCard>

        {/* 2. 六张遥测大卡：预填充 & 解码 & 上下文 & 内存 & KV & 已省钱 */}
        <div className="grid shrink-0 grid-cols-6 gap-3">
          {/* 预填充速率 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <Icon name="bolt" size={15} className="shrink-0 text-ink2" />
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.prefillRate")}</span>
                <LiveBadge color="var(--accent)" visible={prefill.isLive} />
              </div>
            </div>

            <div className="my-auto flex items-baseline gap-2">
              <span
                className={cx(
                  "num shrink-0 text-[28px] leading-none font-semibold tracking-[-0.035em]",
                  animatedPrefill ? "text-ink" : "text-ink3",
                )}
              >
                {animatedPrefill ? rate(animatedPrefill) : "—"}
              </span>
              {animatedPrefill ? (
                <span className="shrink-0 text-[12.5px] font-medium text-ink3">tok/s</span>
              ) : null}
              <AnimatePresence initial={false}>
                {prefill.pendingTokens > 0 ? (
                  // Pending tokens belong beside the value, not in the header:
                  // squeezing the header forced the title and this chip to wrap,
                  // and their width changed every poll, so the card flickered.
                  // 只有 chip 的出入场做淡入淡出；每拍变化的计数本体不重触发。
                  <motion.span
                    key="pending"
                    className="num ml-auto min-w-0 truncate text-[10.5px] font-medium text-ink3"
                    initial={{ x: 6 }}
                    animate={{ x: 0 }}
                    transition={{ duration: 0.18 }}
                  >
                    {t("overview.pendingTokens", { count: tokens(prefill.pendingTokens) })}
                  </motion.span>
                ) : null}
              </AnimatePresence>
            </div>
          </SpotlightCard>

          {/* 解码速率 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <Icon name="pulse" size={15} className="shrink-0 text-ink2" />
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.decodeRate")}</span>
                <LiveBadge color="var(--accent)" visible={decode.isLive} />
              </div>
            </div>

            <div className="my-auto flex items-baseline gap-2">
              <span
                className={cx(
                  "num text-[28px] leading-none font-semibold tracking-[-0.035em]",
                  animatedDecode ? "text-ink" : "text-ink3",
                )}
              >
                {animatedDecode ? rate(animatedDecode) : "—"}
              </span>
              {animatedDecode ? (
                <span className="text-[12.5px] font-medium text-ink3">tok/s</span>
              ) : null}
            </div>
          </SpotlightCard>
          {/* 上下文占用 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center gap-1.5">
              <Icon name="book" size={15} className="shrink-0 text-ink2" />
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.contextUsage")}
              </span>
            </div>

            <div className="mt-2 flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={ceiling ? "pct" : contextDisplay > 0 ? "tokens" : "empty"}
                    className={cx(
                      "num text-[26px] leading-none font-semibold tracking-[-0.035em]",
                      ceiling || contextDisplay > 0 ? "text-ink" : "text-ink3",
                    )}
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    {ceiling
                      ? `${Math.round(animatedCtxPct ?? ctxShare * 100)}%`
                      : contextDisplay > 0
                        ? tokens(contextDisplay)
                        : "—"}
                  </motion.div>
                </AnimatePresence>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={ceiling ? "ceiling" : contextDisplay > 0 ? "tokens" : "empty"}
                    className="num mt-1 text-[11px] leading-snug font-medium text-ink3 break-words"
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    {ceiling
                      ? `${tokens(contextDisplay)} / ${tokensShort(ceiling)}`
                      : contextDisplay > 0
                        ? "tokens"
                        : t("overview.unoccupied")}
                  </motion.div>
                </AnimatePresence>
              </div>
              <MiniRing
                value={ceiling ? ctxShare * 100 : 0}
                size={46}
                thickness={4}
                tone="auto"
                label={
                  <RingLabel
                    lit={Boolean(ceiling)}
                    text={ceiling ? `${Math.round(ctxShare * 100)}%` : "—"}
                  />
                }
                muted={!ceiling}
              />
            </div>
          </SpotlightCard>

          {/* 内存占用：主数字为整机实际占用 / 总内存，小字为引擎占用 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center gap-1.5">
              <Icon name="chip" size={15} className="shrink-0 text-ink2" />
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.memoryUsage")}
              </span>
            </div>

            <div className="mt-2 flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div
                  className={cx(
                    "num text-[26px] leading-none font-semibold tracking-[-0.035em] transition-colors",
                    systemMemory ? "text-ink" : "text-ink3",
                  )}
                >
                  {systemMemory
                    ? systemMemory.usedBytes / 1024 ** 3 >= 1
                      ? (systemMemory.usedBytes / 1024 ** 3).toFixed(1)
                      : memory(systemMemory.usedBytes)
                    : "—"}
                </div>
                {totalMem > 0 && systemMemory ? (
                  <div className="num mt-0.5 text-[11px] font-medium text-ink3">
                    / {gb(totalMem)}
                  </div>
                ) : null}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={
                      running && memoryBytes
                        ? "engine"
                        : totalMem > 0 && systemMemory
                          ? "pct"
                          : "empty"
                    }
                    className="num mt-1 text-[11px] leading-snug font-medium text-ink3 break-words"
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    {running && memoryBytes
                      ? t("overview.engineMemoryUsage", { value: memory(memoryBytes) })
                      : totalMem > 0 && systemMemory
                        ? `${Math.round(memoryFraction * 100)}%`
                        : t("overview.unoccupied")}
                  </motion.div>
                </AnimatePresence>
              </div>
              <MiniRing
                value={memoryFraction * 100}
                size={46}
                thickness={4}
                tone="auto"
                label={
                  <RingLabel
                    lit={Boolean(systemMemory && totalMem > 0)}
                    text={
                      systemMemory && totalMem > 0
                        ? `${Math.round(memoryFraction * 100)}%`
                        : "—"
                    }
                  />
                }
                muted={!(systemMemory && totalMem > 0)}
              />
            </div>
          </SpotlightCard>

          {/* KV 缓存 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center gap-1.5">
              <Icon name="spark" size={15} className="shrink-0 text-ink2" />
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.kvCache")}
              </span>
            </div>

            <div className="mt-2 flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div
                  className={cx(
                    "num text-[26px] leading-none font-semibold tracking-[-0.035em] transition-colors",
                    cacheHitInfo.rate !== null ? "text-ink" : "text-ink3",
                  )}
                >
                  {cacheHitInfo.rate !== null
                    ? `${Math.round(cacheHitInfo.rate * 100)}%`
                    : "—"}
                </div>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={cacheHitInfo.source ?? "none"}
                    className="mt-1 text-[11px] leading-snug font-medium text-ink3 break-words"
                    initial={{ y: 3 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    {cacheHitInfo.source === "engine"
                      ? t("overview.kvEngineLive")
                      : cacheHitInfo.source === "recent"
                        ? t("overview.kvRecentAvg")
                        : t("overview.kvNoData")}
                  </motion.div>
                </AnimatePresence>
              </div>
              <MiniRing
                value={(cacheHitInfo.rate ?? 0) * 100}
                size={46}
                thickness={4}
                tone="accent"
                label={
                  <RingLabel
                    lit={cacheHitInfo.rate !== null}
                    text={
                      cacheHitInfo.rate !== null
                        ? `${Math.round(cacheHitInfo.rate * 100)}%`
                        : "—"
                    }
                  />
                }
                muted={cacheHitInfo.rate === null}
              />
            </div>
          </SpotlightCard>

          {/* 已节省：点击在累计/今日间切换；未填价格时给出去设置填价的引导 */}
          <SpotlightCard
            className="flex min-h-0 cursor-pointer flex-col px-4 py-3"
            padding="none"
            onClick={toggleSavingsView}
          >
            <div className="flex items-center gap-1.5">
              <Icon name="yen" size={15} className="shrink-0 text-ink2" />
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.savingsTitle")}
              </span>
            </div>

            <div className="my-auto min-w-0">
              <div className="flex items-baseline gap-1.5">
                <div
                  className={cx(
                    "num truncate text-[26px] leading-none font-semibold tracking-[-0.035em] transition-colors",
                    pricesSet ? "text-ink" : "text-ink3",
                  )}
                >
                  {pricesSet ? `¥${savingsAmount.toFixed(2)}` : "—"}
                </div>
                {/* 口径小字：与下一行 token 小字同字号同色，基线对齐金额底部 */}
                <span className="num shrink-0 text-[11px] leading-none font-medium text-ink3">
                  {savingsView === "total"
                    ? t("overview.savingsViewTotal")
                    : t("overview.savingsViewToday")}
                </span>
              </div>
              <div className="num mt-1 text-[11px] leading-snug font-medium text-ink3 break-words">
                {pricesSet
                  ? t("overview.savingsTokens", { count: tokens(savingsTokenCount) })
                  : t("overview.savingsNeedPrice")}
              </div>
            </div>
          </SpotlightCard>
        </div>

        {/* 4. 下半区工作台分栏 */}
        <div className="relative grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,0.92fr)_minmax(0,1fr)]">
          {/* 左列：活跃会话 + 最近请求 */}
          <div className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            {/* 活跃会话：默认占左列上格；展开后覆盖整个下方工作台。 */}
            <section
              id="overview-active-sessions"
              className={cx(
                "surface-card group flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3",
                sessionsExpanded
                  ? "absolute inset-0 z-20 border-line-strong"
                  : "lg:col-start-1 lg:row-start-1",
              )}
            >
              <SectionTitle
                title={t("overview.activeSessions")}
                meta={
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={activeRows.length > 0 ? "busy" : "idle"}
                      className={cx(
                        "inline-flex items-center gap-1.5",
                        activeRows.length > 0 && "text-good",
                      )}
                      initial={{ y: 4 }}
                      animate={{ y: 0 }}
                      transition={{ duration: 0.16 }}
                    >
                      {activeRows.length > 0 ? (
                        <>
                          <PulseDot color="var(--good)" size={5} active />
                          <span className="num">{t("overview.inProgress", { count: activeRows.length })}</span>
                          {queuedCount > 0 ? (
                            <span className="num text-ink3">
                              · {t("overview.queuedCount", { count: queuedCount })}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span>{running ? t("overview.standingBy") : t("overview.idle")}</span>
                      )}
                    </motion.span>
                  </AnimatePresence>
                }
                actions={
                  <button
                    type="button"
                    aria-label={
                      sessionsExpanded
                        ? t("overview.minimizeSessions")
                        : t("overview.maximizeSessions")
                    }
                    title={
                      sessionsExpanded
                        ? t("overview.minimizeSessions")
                        : t("overview.maximizeSessions")
                    }
                    aria-controls="overview-active-sessions"
                    aria-expanded={sessionsExpanded}
                    onClick={() => setSessionsExpanded((open) => !open)}
                    className={cx(
                      "flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[7px] border outline-none transition-[opacity,background-color,border-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-accent-ring/65",
                      sessionsExpanded
                        ? "border-accent-line bg-accent-soft text-accent hover:bg-accent-soft-hover hover:text-ink"
                        : "pointer-events-none border-transparent text-ink3 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 hover:bg-well/75 hover:text-ink dark:hover:bg-white/[0.07]",
                    )}
                  >
                    {sessionsExpanded ? <MinimizeIcon /> : <MaximizeIcon />}
                  </button>
                }
              />

              {activeRows.length === 0 ? (
                <motion.div
                  key="empty"
                  className="mt-2.5 flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1.5 px-4 py-5 text-center"
                  initial={{ y: 6 }}
                  animate={{ y: 0 }}
                  transition={springs.gentle}
                >
                  <Icon name="pulse" size={16} className="text-ink3/65" />
                  <span className="text-[12px] text-ink2">
                    {running ? t("overview.noActiveRequests") : t("overview.engineNotRunning")}
                  </span>
                </motion.div>
              ) : sessionsExpanded ? (
                <motion.div
                  key="cards"
                  className="mt-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain overflow-x-hidden px-0.5 pb-1"
                  initial={{ y: 6 }}
                  animate={{ y: 0 }}
                  transition={springs.gentle}
                >
                  <div
                    className="grid content-start gap-2.5"
                    style={{
                      gridTemplateColumns:
                        "repeat(auto-fill, minmax(300px, 1fr))",
                    }}
                  >
                    {activeRows.map((row) => (
                      <ActiveRequestCard
                        key={row.id}
                        row={row}
                        onStop={(id) => void stopRequest(id)}
                      />
                    ))}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="table"
                  className="mt-2 flex max-h-[190px] min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden lg:max-h-none"
                  initial={{ y: 6 }}
                  animate={{ y: 0 }}
                  transition={springs.gentle}
                >
                  {/* 表头与行共用列模板；滚动时表头吸顶。 */}
                  <div
                    className="sticky top-0 grid h-[24px] shrink-0 items-center gap-2 border-b border-line/60 bg-surface px-1 text-[10.5px] font-medium text-ink3/85"
                    style={{ gridTemplateColumns: ACTIVE_GRID }}
                  >
                    <span>{t("overview.colPhase")}</span>
                    <span>{t("overview.colProtocol")}</span>
                    <span>{t("overview.colSession")}</span>
                    <span>{t("overview.colProgress")}</span>
                    <span className="truncate text-right">{t("overview.colRate")}</span>
                    <span className="truncate text-right">{t("overview.colRemaining")}</span>
                    <span className="sr-only">{t("overview.colAction")}</span>
                  </div>
                  <div className="divide-y divide-line/60">
                    {activeRows.map((row) => (
                      <ActiveRequestRow
                        key={row.id}
                        row={row}
                        onStop={(id) => void stopRequest(id)}
                      />
                    ))}
                  </div>
                </motion.div>
              )}
            </section>

            {/* 最近请求 */}
            <section
              className={cx(
                "surface-card min-h-0 flex-1 flex-col rounded-card px-4 py-3",
                sessionsExpanded
                  ? "hidden"
                  : "flex lg:col-start-1 lg:row-start-2",
              )}
            >
              <SectionTitle
                title={t("overview.recentRequests")}
                meta={
                  doneRows.length > 0 ? (
                    <span className="num">{t("overview.recordCount", { count: doneRows.length })}</span>
                  ) : undefined
                }
                actions={
                  <Segmented
                    size="sm"
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: "all", label: t("overview.filterAll") },
                      { value: "chat", label: t("overview.filterChat") },
                      { value: "api", label: t("overview.filterApi") },
                    ]}
                  />
                }
              />

              <AnimatePresence mode="wait" initial={false}>
                {filteredDone.length === 0 ? (
                  <motion.div
                    key="empty"
                    className="mt-2.5 flex flex-1 flex-col items-center justify-center gap-1.5 py-6 text-center text-[12px] text-ink3"
                    initial={{ y: 6 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.16 }}
                  >
                    <Icon name="clock" size={15} className="text-ink3/65" />
                    <span>{t("overview.noRequests")}</span>
                  </motion.div>
                ) : (
                  // key 挂 filter：切换筛选时整表交叉淡入淡出；同一筛选下的
                  // 新请求到达仍走逐行入场动画，不受影响。
                  <motion.div
                    key={`list-${filter}`}
                    className="flex min-h-0 flex-1 flex-col"
                    initial={{ x: 6 }}
                    animate={{ x: 0 }}
                    transition={{ duration: 0.16 }}
                  >
                    <RecentRequestsList rows={filteredDone} />
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          </div>

          {/* 右列：系统状态 + 近 7 日活跃 */}
          <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            <section
              className={cx(
                "surface-card min-h-0 flex-col overflow-hidden rounded-card px-4 py-3",
                sessionsExpanded
                  ? "hidden"
                  : "flex lg:col-start-2 lg:row-start-1",
              )}
            >
              <SystemStatusCard
                metrics={systemMetrics}
                base={gatewayBase}
                claude={gatewayClaude}
              />
            </section>

            <section
              className={cx(
                "surface-card min-h-0 flex-col overflow-hidden rounded-card px-4 py-3",
                sessionsExpanded
                  ? "hidden"
                  : "flex lg:col-start-2 lg:row-start-2",
              )}
            >
              <WeeklyActivityCard days={sevenDays} settings={settings} />
            </section>
          </aside>
        </div>
      </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ——— 共享排版单元 ——— */

function SectionTitle({
  title,
  meta,
  actions,
  className,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h2 className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-ink">
          {title}
        </h2>
        {meta ? (
          <span className="text-[11.5px] leading-snug text-ink3 break-words">{meta}</span>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      ) : null}
    </div>
  );
}

function LiveBadge({ visible }: { color: string; visible: boolean }) {
  const { t } = useTranslation();
  // AP 常驻、徽章随 isLive 出入场；Pill 的 pulse 是库内圆点动画，
  // 出入场的 scale/opacity 在这里补。
  return (
    <AnimatePresence initial={false}>
      {visible ? (
        <motion.span
          key="live"
          className="inline-flex"
          initial={{ scale: 0.7 }}
          animate={{ scale: 1 }}
          transition={springs.snappy}
        >
          <Pill tone="accent" dot pulse className="!h-[18px] !px-1.5 !text-[10px]">
            {t("overview.live")}
          </Pill>
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/// MiniRing 的 label 接受 ReactNode：传入交叉淡入淡出节点，muted 态切换
/// （文字与颜色）不再硬切；环描边本身库内已有 springs.smooth 与
/// stroke 240ms 过渡。
function RingLabel({ lit, text }: { lit: boolean; text: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={lit ? "lit" : "muted"}
        className={cx("num", lit ? "text-ink" : "text-ink3")}
        initial={{ y: 3 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.16 }}
      >
        {text}
      </motion.span>
    </AnimatePresence>
  );
}

/* ——— 活跃会话与最近请求 ——— */

/// Splash names every request it holds with a phase. `queued` / `waiting_prefix`
/// wait to start, and a `waiting_resources` row with nothing processed waits
/// for admission too — one with processed tokens is a mid-prefill memory
/// suspension, which reads as prefill (buildActiveRows checks it first).
/// Engines that do not name requests report no phase at all and keep the
/// plain prefill label.
const QUEUED_PHASES: Record<string, true> = {
  queued: true,
  waiting_resources: true,
  waiting_prefix: true,
};

/// Splash's `waiting_mask` follows a fully processed prompt: the request
/// waits for the decode mask its first token needs (constrained decoding),
/// and upstream counts it with decode (`Engine::completedTokens`), never
/// with the queue or the prefill. A first token always wins outright.
function isDecodePhase(row: ActiveProgress): boolean {
  return (
    row.firstTokenSeconds !== null ||
    row.enginePhase === "decode" ||
    row.enginePhase === "waiting_mask"
  );
}

export type ActiveRow = {
  id: string;
  phase: "prefill" | "decode" | "queued";
  protocol: string;
  model: string;
  threadTitle: string | null;
  elapsed: number;
  firstTokenSeconds: number | null;
  prefillShare: number | null;
  promptEstimated: boolean;
  promptTokens: number | null;
  promptProcessed: number | null;
  /// Prompt tokens still owed (total − processed): what a queued row must
  /// fill before the engine starts it, what a suspended row has left.
  /// Null when the total is unknown.
  owedTokens: number | null;
  decodeTps: number | null;
  prefillTps: number | null;
  /// 预填充剩余秒数：剩余 token ÷ 预填速率，减去距上次上报的漂移时间。
  prefillRemaining: number | null;
  tokens: number;
  cancellable: boolean;
};

export function buildActiveRows(
  active: ActiveProgress[],
  threads: ChatThread[],
  livePrefillTps: number | null,
  liveDecodeTps: number | null,
  elapsedDriftSeconds: number,
): ActiveRow[] {
  const decodeRows = active.filter(isDecodePhase).length;

  return active.map((row) => {
    const thread = row.threadId
      ? threads.find((item) => item.id === row.threadId)
      : null;
    const total = row.promptTokens ?? 0;
    const processed = row.promptProcessed ?? null;
    // A queued row owes its whole prompt; a suspended one owes the remainder.
    const owedTokens = total > 0 ? Math.max(0, total - (processed ?? 0)) : null;
    const phase: ActiveRow["phase"] = isDecodePhase(row)
      ? "decode"
      : row.enginePhase === "waiting_resources" && (processed ?? 0) > 0
        ? "prefill"
        : row.enginePhase !== null && QUEUED_PHASES[row.enginePhase]
          ? "queued"
          : "prefill";
    const prefillShare =
      phase === "prefill" &&
      !row.promptEstimated &&
      total > 0 &&
      processed !== null
        ? Math.min(1, processed / total)
        : null;
    let prefillRemaining: number | null = null;
    if (
      phase === "prefill" &&
      total > 0 &&
      processed !== null &&
      processed > 0 &&
      row.elapsed > 0
    ) {
      const rate =
        livePrefillTps !== null && livePrefillTps > 0
          ? livePrefillTps
          : processed / row.elapsed;
      prefillRemaining = Math.max(
        0,
        (total - processed) / rate - elapsedDriftSeconds,
      );
    }
    const decodeTps =
      phase === "decode"
        ? decodeRows === 1 && liveDecodeTps !== null && liveDecodeTps > 0
          ? liveDecodeTps
          : row.tps
        : null;

    return {
      id: row.id,
      phase,
      protocol: row.protocol,
      model: row.model,
      threadTitle: thread?.title?.trim() || null,
      elapsed: Math.max(0, row.elapsed + elapsedDriftSeconds),
      firstTokenSeconds: row.firstTokenSeconds,
      prefillShare,
      promptEstimated: row.promptEstimated,
      promptTokens: row.promptTokens,
      promptProcessed: processed,
      owedTokens,
      decodeTps,
      prefillTps:
        phase === "prefill" && livePrefillTps !== null && livePrefillTps > 0
          ? livePrefillTps
          : null,
      prefillRemaining,
      tokens: row.tokens,
      cancellable: row.cancellable,
    };
  });
}

type DoneRow = {
  id: string;
  at: number;
  failed: boolean;
  dialect: string;
  fromMimi: boolean;
  model: string;
  ttftMs: number | null;
  decodeTps: number | null;
  ctxTokens: number;
  completionTokens: number;
  durationMs: number;
};

function buildDoneRows(recent: RequestRecord[]): DoneRow[] {
  return recent.map((row) => ({
    id: row.id,
    at: row.at,
    failed: Boolean(row.error),
    dialect: row.protocol,
    fromMimi: row.client === "MIMI",
    model: row.model,
    ttftMs: row.firstTokenMs,
    decodeTps: row.decodeTps,
    ctxTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    durationMs: row.durationMs,
  }));
}

const phaseMeta: Record<
  ActiveRow["phase"],
  { labelKey: string; color: string; tone: "info" | "good" | "neutral" }
> = {
  prefill: {
    labelKey: "overview.phasePrefill",
    color: "var(--info)",
    tone: "info",
  },
  decode: {
    labelKey: "overview.phaseDecode",
    color: "var(--good)",
    tone: "good",
  },
  queued: {
    labelKey: "overview.phaseQueued",
    color: "var(--ink3)",
    tone: "neutral",
  },
};

/// 协议来源色：openai 走 info（蓝）、anthropic/claude 走 warn（琥珀），
/// 任何主题色下两者都可区分；其余协议用中性色。
function dialectTint(dialect: string): string {
  if (dialect === "openai") return "var(--info)";
  if (dialect === "anthropic" || dialect === "claude") return "var(--warn)";
  return "var(--ink2)";
}

/// 活跃会话表格的列模板：阶段 / 协议 / 会话 / 进度 / 速率 / 剩余 / 操作，
/// 表头与行共用，保证各列对齐。会话列放 UUID 会话 ID，独占全部剩余
/// 弹性空间；固定列最小合计压到约 558px（含 gap 与 px-1）：主窗口
/// minWidth=1080 时左列网格仅约 577px，超出即被 overflow-hidden 裁掉。
/// 窄窗口下会话列靠 truncate + 行悬停提示兜底完整 ID。
const ACTIVE_GRID =
  "44px 64px minmax(90px,1fr) minmax(140px,220px) 66px 72px 26px";

type ActiveRowProgress = {
  left: string;
  right: string;
  share: number | null;
  color: string;
  drifting: boolean;
};

/// 表格行与放大卡片共用的展示数据：阶段色、协议色、进度文案与剩余列。
function useActiveRowDisplay(row: ActiveRow) {
  const { t } = useTranslation();
  const meta = phaseMeta[row.phase];
  const tint = dialectTint(row.protocol);
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  const speedText = animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—";
  const elapsedText = duration(row.elapsed);

  // A queued row is held by the engine but its prompt has not started: show
  // what it owes and that it waits — never a prefill rate or a fake share.
  const queuedProgress: ActiveRowProgress | null =
    row.phase === "queued"
      ? {
          left:
            row.owedTokens !== null && row.owedTokens > 0
              ? t("overview.queuedOwed", { tokens: tokens(row.owedTokens) })
              : t("overview.queuedWaiting"),
          right: t("overview.queuedSlot"),
          share: null,
          color: "var(--ink3)",
          drifting: true,
        }
      : null;
  const progress =
    queuedProgress ??
    (row.phase === "prefill"
      ? row.prefillShare !== null &&
        row.promptProcessed !== null &&
        row.promptTokens !== null
        ? {
            left: t("overview.prefillProgress", {
              pair: tokenPair(row.promptProcessed, row.promptTokens),
            }),
            right: `${Math.round(row.prefillShare * 100)}%`,
            share: row.prefillShare,
            color: "var(--info)",
            drifting: false,
          }
        : {
            left:
              row.promptTokens !== null && row.promptTokens > 0
                ? row.promptEstimated
                  ? t("overview.prefillingApprox", { tokens: tokens(row.promptTokens) })
                  : t("overview.prefillingTokens", { tokens: tokens(row.promptTokens) })
                : t("overview.prefilling"),
            right: t("overview.waitingFirstToken"),
            share: null,
            color: "var(--info)",
            drifting: true,
          }
      : {
          left:
            !row.promptEstimated &&
            row.promptTokens !== null &&
            row.promptTokens > 0
              ? t("overview.decodeProgress", {
                  input: tokens(row.promptTokens),
                  output: tokens(row.tokens),
                })
              : t("overview.generated", { tokens: tokens(row.tokens) }),
          right:
            row.firstTokenSeconds !== null
              ? t("overview.firstToken", { time: duration(row.firstTokenSeconds) })
              : t("overview.generating"),
          share: null,
          color: "var(--good)",
          drifting: true,
        });

  // 剩余列：预填给剩余时间、解码给首字时长；两者都没有时回落到
  // 原右列的状态文案（等待首字 / 生成中），预填有份额但无剩余时给已耗时。
  const remainingText =
    row.phase === "prefill" && row.prefillRemaining !== null
      ? t("overview.remaining", { time: duration(row.prefillRemaining) })
      : row.phase === "decode" && row.firstTokenSeconds !== null
        ? t("overview.firstToken", { time: duration(row.firstTokenSeconds) })
        : progress.share === null
          ? progress.right
          : t("overview.elapsed", { time: elapsedText });
  const remainingLabel =
    row.phase === "decode" && row.firstTokenSeconds !== null
      ? t("overview.colTtft")
      : t("overview.colRemaining");

  return {
    meta,
    tint,
    animatedSpeed,
    speedText,
    elapsedText,
    progress,
    remainingText,
    remainingLabel,
  };
}

function ActiveRequestRow({
  row,
  onStop,
}: {
  row: ActiveRow;
  onStop: (id: string) => void;
}) {
  const { t } = useTranslation();
  const {
    meta,
    tint,
    animatedSpeed,
    speedText,
    elapsedText,
    progress,
    remainingText,
  } = useActiveRowDisplay(row);

  return (
    <div
      className="grid items-center gap-2 px-1 py-2.5"
      style={{ gridTemplateColumns: ACTIVE_GRID }}
      title={`${row.id} · ${displayModel(row.model)} · ${progress.left} · ${t("overview.elapsed", { time: elapsedText })}`}
    >
      <span className="flex items-center gap-1.5">
        <PulseDot color={meta.color} size={5} active />
        <Pill tone={meta.tone} className="!h-[18px] !px-1.5 !text-[10px]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={row.phase}
              className="inline-block"
              initial={{ y: 3 }}
              animate={{ y: 0 }}
              transition={{ duration: 0.14 }}
            >
              {t(meta.labelKey)}
            </motion.span>
          </AnimatePresence>
        </Pill>
      </span>
      <span
        className="inline-flex h-[18px] items-center justify-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
        style={{
          color: tint,
          background: `color-mix(in oklab, ${tint} 11%, transparent)`,
        }}
      >
        {row.protocol || "API"}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-mono text-[11px] font-medium text-ink">
          {row.id}
        </span>
        {row.threadTitle ? (
          <span className="block truncate text-[10.5px] text-ink3">
            {row.threadTitle}
          </span>
        ) : null}
      </span>
      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-2">
          <span className="num min-w-0 truncate text-[11px] text-ink2">
            {progress.left}
          </span>
          {progress.share !== null ? (
            <span className="num shrink-0 text-[11px] text-ink2">
              {Math.round(progress.share * 100)}%
            </span>
          ) : null}
        </span>
        <span className="relative mt-1 block h-[3px] w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_7%,transparent)]">
          <AnimatePresence initial={false}>
            {progress.drifting ? (
              <motion.span
                key="drifting"
                className="animate-indeterminate absolute inset-y-0 left-0 w-[28%] rounded-full"
                style={{
                  background: `color-mix(in oklab, ${progress.color} 56%, transparent)`,
                }}
              />
            ) : (
              <motion.span
                key="width"
                className="block h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.max(2, (progress.share ?? 0) * 100)}%`,
                  background: progress.color,
                }}
              />
            )}
          </AnimatePresence>
        </span>
      </span>
      <span
        className={cx(
          "num truncate text-right text-[11.5px] font-semibold",
          animatedSpeed ? "text-ink" : "text-ink3/60",
        )}
      >
        {speedText}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {remainingText}
      </span>
      <span className="flex justify-end">
        <AnimatePresence initial={false}>
          {row.cancellable ? (
            <motion.span
              key="stop"
              className="flex"
              initial={{ scale: 0.7 }}
              animate={{ scale: 1 }}
              transition={springs.snappy}
            >
              <button
                type="button"
                aria-label={t("overview.stopRequest")}
                title={t("overview.stopRequest")}
                onClick={() => onStop(row.id)}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[7px] text-ink3 opacity-70 transition-all hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad hover:opacity-100"
              >
                <Icon name="stop" size={11} weight="fill" />
              </button>
            </motion.span>
          ) : null}
        </AnimatePresence>
      </span>
    </div>
  );
}

function MaximizeIcon() {
  return <Icon name="maximize" size={14} className="block" />;
}

function MinimizeIcon() {
  return <Icon name="minimize" size={14} className="block" />;
}

/// 放大态的单张活跃会话卡片：阶段 / 协议、会话、进度条与速率 / 剩余。
/// 数据取自 useActiveRowDisplay，与表格行保持同一套文案和相位判断。
function ActiveRequestCard({
  row,
  onStop,
}: {
  row: ActiveRow;
  onStop: (id: string) => void;
}) {
  const { t } = useTranslation();
  const {
    meta,
    tint,
    animatedSpeed,
    speedText,
    elapsedText,
    progress,
    remainingText,
    remainingLabel,
  } = useActiveRowDisplay(row);
  const queued = row.phase === "queued";

  return (
    <article
      className={cx(
        "flex min-w-0 flex-col gap-2 rounded-[11px] border border-line px-3 py-2.5 transition-colors hover:border-line-strong",
        queued
          ? "bg-well/30 dark:bg-white/[0.022]"
          : "bg-well/50 dark:bg-white/[0.04]",
      )}
      title={`${row.id} · ${displayModel(row.model)} · ${progress.left} · ${t("overview.elapsed", { time: elapsedText })}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <PulseDot color={meta.color} size={5} active />
          <Pill tone={meta.tone} className="!h-[18px] !px-1.5 !text-[10px]">
            {t(meta.labelKey)}
          </Pill>
          <span
            className="inline-flex h-[18px] items-center justify-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
            style={{
              color: tint,
              background: `color-mix(in oklab, ${tint} 11%, transparent)`,
            }}
          >
            {row.protocol || "API"}
          </span>
        </span>
        {row.cancellable ? (
          <button
            type="button"
            aria-label={t("overview.stopRequest")}
            title={t("overview.stopRequest")}
            onClick={() => onStop(row.id)}
            className="-mr-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink3 opacity-70 outline-none transition-all hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad hover:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-ring/65"
          >
            <Icon name="stop" size={10} weight="fill" />
          </button>
        ) : null}
      </div>

      <span className="min-w-0">
        <span className="block truncate font-mono text-[11px] font-medium text-ink">
          {row.id}
        </span>
        {row.threadTitle ? (
          <span className="block truncate text-[10.5px] text-ink3">
            {row.threadTitle}
          </span>
        ) : null}
      </span>

      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-2">
          <span className="num min-w-0 truncate text-[11px] text-ink2">
            {progress.left}
          </span>
          {progress.share !== null ? (
            <span className="num shrink-0 text-[11px] text-ink2">
              {Math.round(progress.share * 100)}%
            </span>
          ) : null}
        </span>
        <span className="relative mt-1.5 block h-[4px] w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_7%,transparent)]">
          {progress.drifting ? (
            <span
              className="animate-indeterminate absolute inset-y-0 left-0 w-[28%] rounded-full"
              style={{
                background: `color-mix(in oklab, ${progress.color} 56%, transparent)`,
              }}
            />
          ) : (
            <span
              className="block h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.max(2, (progress.share ?? 0) * 100)}%`,
                background: progress.color,
              }}
            />
          )}
        </span>
      </span>

      <div className="flex items-end justify-between gap-3 border-t border-line/60 pt-2">
        <span className="flex min-w-0 flex-col">
          <span className="text-[9.5px] leading-[1.25] text-ink3">
            {t("overview.colRate")}
          </span>
          <span
            className={cx(
              "num truncate text-[11.5px] font-semibold",
              animatedSpeed ? "text-ink" : "text-ink3/60",
            )}
          >
            {speedText}
          </span>
        </span>
        <span className="flex min-w-0 flex-col items-end">
          <span className="text-[9.5px] leading-[1.25] text-ink3">
            {remainingLabel}
          </span>
          <span className="num truncate text-right text-[11.5px] font-medium text-ink2">
            {remainingText}
          </span>
        </span>
      </div>
    </article>
  );
}

// 最近请求区固定占满剩余高度，只让列表内部滚动；后台接口和媒体工具
// 会持续写入记录，不能因为超出可视行数就把较早的记录藏掉。
// 表头与行同处一个滚动容器：滚动条留在列网格之外，不会压进最后一列，
// 表头与行的内容宽度也随滚动条一起收窄，各列保持对齐。
function RecentRequestsList({ rows }: { rows: DoneRow[] }) {
  const { t } = useTranslation();
  return (
    <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain overflow-x-hidden">
      <div
        className="sticky top-0 z-10 grid h-[22px] shrink-0 items-center gap-2.5 border-b border-line/60 bg-surface text-[10.5px] font-medium text-ink3/85"
        style={{
          gridTemplateColumns: "12px 58px minmax(0,1fr) 54px 56px 52px 54px 44px",
        }}
      >
        <span />
        <span />
        <span className="truncate">{t("overview.colModel")}</span>
        <span className="truncate text-right">{t("overview.colTtft")}</span>
        <span className="truncate text-right">{t("overview.colDecode")}</span>
        <span className="truncate text-right">{t("overview.colContext")}</span>
        <span className="truncate text-right">{t("overview.colDuration")}</span>
        <span className="truncate text-right">{t("overview.colTime")}</span>
      </div>
      <div className="mt-0.5 flex flex-col divide-y divide-line/60">
        {rows.map((row, index) => (
          <DoneRequestRow key={row.id} row={row} animate={index === 0} />
        ))}
      </div>
    </div>
  );
}

function DoneRequestRow({
  row,
  animate = false,
}: {
  row: DoneRow;
  animate?: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const tint = dialectTint(row.dialect);
  const ttftText = row.ttftMs ? `${Math.round(row.ttftMs)} ms` : "—";
  const tpsText = row.decodeTps ? `${rate(row.decodeTps)} t/s` : "—";
  const summary = `${row.dialect} · ${row.model} · ${
    row.failed
      ? t("overview.failed")
      : t("overview.requestSummary", {
          ttft: ttftText,
          tps: tpsText,
          ctx: tokens(row.ctxTokens),
        })
  }`;

  return (
    <motion.button
      type="button"
      onClick={() => {
        void copyText(summary).then((ok) => {
          if (ok) {
            setCopied(true);
            toast.success(t("overview.summaryCopied"));
            window.setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      // 新请求从顶部渐入并撑开高度，把列表平滑往下推；更早的记录留在内部滚动区。
      initial={animate ? { opacity: 0, height: 0 } : false}
      animate={{ opacity: 1, height: 34 }}
      transition={springs.gentle}
      className="group grid h-[34px] shrink-0 items-center gap-2.5 overflow-hidden rounded-[8px] text-left transition-colors hover:bg-well/75 dark:hover:bg-white/[0.045] tactile"
      style={{
        gridTemplateColumns: "12px 58px minmax(0,1fr) 54px 56px 52px 54px 44px",
      }}
      title={t("overview.copySummaryHint")}
    >
      <span className="flex items-center justify-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={copied ? "check" : "dot"}
            className="flex items-center justify-center"
            initial={{ scale: 0.6 }}
            animate={{ scale: 1 }}
            transition={springs.snappy}
          >
            {copied ? (
              <Icon name="check" size={11} className="text-good" />
            ) : (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: row.failed ? "var(--bad)" : "var(--good)" }}
              />
            )}
          </motion.span>
        </AnimatePresence>
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{
            color: tint,
            background: `color-mix(in oklab, ${tint} 10%, transparent)`,
          }}
        >
          {row.dialect || "API"}
        </span>
      </span>
      <span className="truncate text-[12px] text-ink2 group-hover:text-ink">
        {displayModel(row.model)}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {ttftText}
      </span>
      <span
        className={cx(
          "num truncate text-right text-[10.5px]",
          row.failed ? "font-medium text-bad" : "font-medium text-ink",
        )}
      >
        {row.failed ? t("overview.failed") : tpsText}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {row.failed ? "—" : tokens(row.ctxTokens)}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {duration(row.durationMs / 1000)}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3/75">
        {relativeTime(row.at)}
      </span>
    </motion.button>
  );
}

/* ——— 系统状态：CPU/GPU 占用与温度 ——— */

/// 系统状态卡内部（卡片 py-3 以内）能完整容纳两档指标的最小高度：
/// 标题 20.25 + 上间距 10 + 指标区 + 下间距 10 + 接口区 61.5。
/// 指标瓦片 py-1.5 / gap-1.5 时单行 56，两行含 gap 120；三列两行与
/// 原来的两列两行同高，分档常量不变。
const SYSTEM_STATUS_FULL_MIN_HEIGHT = 222;
const SYSTEM_STATUS_METRICS_MIN_HEIGHT = 158;

type SystemReadings = {
  cpuUsage: number | null;
  gpuUsage: number | null;
  cpuTempC: number | null;
  gpuTempC: number | null;
  fanRpm: number | null;
  thermalState: number | null;
};

/// 热压力四级（`NSProcessInfo.thermalState` 0..3）的名称、含义与配色。
/// 正常用默认墨色 + good 色点，轻微 warn，严重橙，危急 bad。
const THERMAL_LEVELS = [
  {
    label: "thermalNominal",
    hint: "thermalNominalHint",
    valueClass: "text-ink",
    dotClass: "bg-good",
  },
  {
    label: "thermalFair",
    hint: "thermalFairHint",
    valueClass: "text-warn",
    dotClass: "bg-warn",
  },
  {
    label: "thermalSerious",
    hint: "thermalSeriousHint",
    valueClass: "text-[#fb923c]",
    dotClass: "bg-[#fb923c]",
  },
  {
    label: "thermalCritical",
    hint: "thermalCriticalHint",
    valueClass: "text-bad",
    dotClass: "bg-bad",
  },
] as const;

/// 热压力 tips 的最大宽度（px）；英文说明更长时在浮层内折行。
const THERMAL_TIP_WIDTH = 256;

function SystemStatusCard({
  metrics,
  base,
  claude,
}: {
  metrics: SystemReadings | null;
  base: string;
  claude: string;
}) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  // 按卡片自身高度（而不是视口高度）决定展示几档指标：卡高由下方工作台
  // 行比例与顶部内容共同决定，同一视口高度在不同宽高比下卡高不同；只查
  // 视口 max-height 会漏判，指标瓦片溢出覆盖下面的接口列表。
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    setHeight(el.getBoundingClientRect().height);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setHeight(entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const showMetrics = height >= SYSTEM_STATUS_METRICS_MIN_HEIGHT;
  const showTemps = height >= SYSTEM_STATUS_FULL_MIN_HEIGHT;

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col overflow-y-auto">
      <SectionTitle title={t("overview.systemStatus")} className="shrink-0" />
      {showMetrics ? (
        <div className="mt-2.5 grid min-h-0 flex-1 grid-cols-3 gap-2">
          <StatusTile
            icon="cpu"
            label={t("overview.cpuUsage")}
            value={metrics?.cpuUsage ?? null}
            unit="%"
          />
          <StatusTile
            icon="gauge"
            label={t("overview.gpuUsage")}
            value={metrics?.gpuUsage ?? null}
            unit="%"
          />
          <StatusTile
            icon="fan"
            label={t("overview.fanSpeed")}
            value={metrics?.fanRpm ?? null}
            unit="rpm"
          />
          {showTemps ? (
            <>
              <ThermalTile state={metrics?.thermalState ?? null} />
              <StatusTile
                icon="thermometer"
                label={t("overview.cpuTemp")}
                value={metrics?.cpuTempC ?? null}
                unit="°C"
              />
              <StatusTile
                icon="thermometer"
                label={t("overview.gpuTemp")}
                value={metrics?.gpuTempC ?? null}
                unit="°C"
              />
            </>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2.5 shrink-0 border-t border-line/70 pt-2">
        <div className="flex flex-col gap-0.5">
          <EndpointRow name="OpenAI" url={base} />
          <EndpointRow name="Claude" url={claude} />
        </div>
      </div>
    </div>
  );
}

function StatusTile({
  icon,
  label,
  value,
  unit,
}: {
  icon: IconName;
  label: string;
  value: number | null;
  unit: string;
}) {
  // 与预填充/解码卡同一秒拍平滑：读数走 rAF 插值不再文本跳变；探测失败
  // (null) 直落「—」，单位后缀做淡入淡出，文字色加 transition-colors。
  const animated = useAnimatedNumber(value, 280);
  const display = animated === null ? "—" : `${Math.round(animated)}`;
  return (
    <div className="flex min-w-0 flex-col justify-center gap-1.5 px-3 py-1.5">
      <div className="flex min-w-0 items-center justify-start gap-1.5">
        <Icon name={icon} size={12} className="shrink-0 text-ink3/80" />
        <span className="truncate text-[11px] font-medium text-ink3">{label}</span>
      </div>
      <div className="flex items-baseline justify-start gap-1">
        <span
          className={cx(
            "num text-[20px] leading-none font-semibold tracking-[-0.03em] transition-colors",
            animated === null ? "text-ink3" : "text-ink",
          )}
        >
          {display}
        </span>
        <AnimatePresence initial={false}>
          {animated !== null ? (
            <motion.span
              key="unit"
              className="num text-[11px] font-medium text-ink3"
            >
              {unit}
            </motion.span>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

function ThermalTile({ state }: { state: number | null }) {
  const { t } = useTranslation();
  const level =
    state !== null && Number.isInteger(state) && state >= 0 && state < THERMAL_LEVELS.length
      ? THERMAL_LEVELS[state]
      : null;
  return (
    <div className="flex min-w-0 flex-col justify-center gap-1.5 px-3 py-1.5">
      <div className="flex min-w-0 items-center justify-start gap-1">
        <Icon name="thermometer" size={12} className="shrink-0 text-ink3/80" />
        <span className="truncate text-[11px] font-medium text-ink3">
          {t("overview.thermalState")}
        </span>
        <Tooltip
          side="top"
          maxWidth={THERMAL_TIP_WIDTH}
          content={
            <span className="flex flex-col gap-1.5 py-1.5">
              {THERMAL_LEVELS.map((item) => (
                <span
                  key={item.label}
                  className="flex items-baseline gap-1.5 text-[11px] leading-[1.35]"
                >
                  <span
                    className={cx("h-1.5 w-1.5 shrink-0 self-center rounded-full", item.dotClass)}
                  />
                  <b className="shrink-0 font-semibold whitespace-nowrap text-ink">
                    {t(`overview.${item.label}`)}
                  </b>
                  <span className="text-ink3">{t(`overview.${item.hint}`)}</span>
                </span>
              ))}
            </span>
          }
        >
          <button
            type="button"
            aria-label={t("overview.thermalState")}
            className="flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded-full text-ink3/70 transition-colors hover:text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring/65"
          >
            <Icon name="info" size={11} />
          </button>
        </Tooltip>
      </div>
      <div className="flex items-baseline justify-start gap-1">
        <span
          className={cx(
            "num text-[20px] leading-none font-semibold tracking-[-0.03em] transition-colors",
            level ? level.valueClass : "text-ink3",
          )}
        >
          {level ? t(`overview.${level.label}`) : "—"}
        </span>
      </div>
    </div>
  );
}

function EndpointRow({ name, url }: { name: string; url: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(url).then((ok) => {
          if (ok) {
            setCopied(true);
            toast.success(t("overview.endpointCopied"));
            window.setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      className="group flex w-full items-center justify-between gap-2 rounded-[6px] px-1.5 py-1 text-left transition-colors hover:bg-well/70 dark:hover:bg-white/[0.05]"
      title={t("overview.copyEndpointHint")}
    >
      <span className="shrink-0 text-[11.5px] text-ink3">{name}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate font-mono text-[11px] text-ink2">{url}</span>
        <Icon
          name={copied ? "check" : "copy"}
          size={11}
          className={cx(
            "shrink-0 transition-opacity",
            copied
              ? "text-good opacity-100"
              : "text-ink3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        />
      </span>
    </button>
  );
}

/* ——— 近 7 日活跃 ——— */

function WeeklyActivityCard({
  days,
  settings,
}: {
  days: DayActivityPoint[];
  /// 设置-通用的三价（¥ / 百万 token）与缓存命中折扣。
  settings: {
    inputPrice: number;
    outputPrice: number;
    cacheDiscount: number;
  };
}) {
  const { t } = useTranslation();

  const { inputPrice, outputPrice, cacheDiscount } = settings;
  const pricesSet = inputPrice > 0 || outputPrice > 0;

  const total7dRequests = useMemo(
    () => days.reduce((sum, day) => sum + day.requests, 0),
    [days],
  );
  const total7dTokens = useMemo(
    () => days.reduce((sum, day) => sum + day.totalTokens, 0),
    [days],
  );

  // 每日折算节省金额（¥）：公式见 overviewMetrics.estimateSavings。
  const dailySavings = useMemo(
    () =>
      days.map((day) =>
        estimateSavings(
          day.promptTokens,
          day.cachedTokens,
          day.completionTokens,
          inputPrice,
          outputPrice,
          cacheDiscount,
        ),
      ),
    [days, inputPrice, outputPrice, cacheDiscount],
  );
  const total7dSavings = dailySavings.reduce((sum, v) => sum + v, 0);

  const chartLabels = useMemo(() => days.map((day) => day.shortLabel), [days]);
  // 未填价格时保持原样：单柱总 token；填了才拆三段堆叠。
  const chartSeries = useMemo(
    () =>
      pricesSet
        ? [
            {
              key: "inputUncached",
              label: t("overview.seriesInputUncached"),
              data: days.map((day) => day.promptTokens - day.cachedTokens),
              color: "var(--accent-fill)",
            },
            {
              key: "inputCached",
              label: t("overview.seriesInputCached"),
              data: days.map((day) => day.cachedTokens),
              color: "var(--warn)",
            },
            {
              key: "output",
              label: t("overview.seriesOutput"),
              data: days.map((day) => day.completionTokens),
              color: "var(--info)",
            },
          ]
        : [
            {
              key: "tokens",
              label: "Tokens",
              data: days.map((day) => day.totalTokens),
            },
          ],
    [days, t, pricesSet],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SectionTitle
        title={t("overview.weeklyActivity")}
        meta={
          <span className="num">
            {pricesSet
              ? t("overview.weekTotalSavings", {
                  requests: total7dRequests,
                  tokens: tokens(total7dTokens),
                  savings: total7dSavings.toFixed(2),
                })
              : t("overview.weekTotal", {
                  requests: total7dRequests,
                  tokens: tokens(total7dTokens),
                })}
          </span>
        }
      />

      <div className="relative mt-2 flex min-h-[72px] flex-1 flex-col">
        <BarChart
          labels={chartLabels}
          series={chartSeries}
          stacked={pricesSet}
          showGrid={false}
          showLegend={false}
          height="auto"
          formatValue={(v) => tokens(v)}
          totalLabel={t("overview.totalTokensLabel")}
          showZeroInTooltip
          showPercent={false}
          renderTooltipFooter={
            pricesSet
              ? ({ index }) => (
                  <div className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1.5 text-ink2">
                      <span
                        className="h-2 w-2 rounded-[3px]"
                        style={{ backgroundColor: "var(--accent)" }}
                      />
                      {t("overview.dailySavings")}
                    </span>
                    <span
                      className="num font-mono font-semibold"
                      style={{ color: "var(--accent)" }}
                    >
                      ¥{(dailySavings[index] ?? 0).toFixed(2)}
                    </span>
                  </div>
                )
              : undefined
          }
        />
      </div>
    </div>
  );
}
