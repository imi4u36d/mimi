// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { createPortal } from "react-dom";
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
  SpotlightCard,
  springs,
  SwitcherList,
  toast,
} from "midou-ui";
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
  tokens,
  tokensShort,
  uptime,
} from "../lib/format";
import {
  buildSevenDayActivity,
  useAnimatedNumber,
  useDocumentVisible,
  useNowTick,
  useStabilizedLiveRate,
  type DayActivityPoint,
} from "../lib/overviewMetrics";
import type {
  ActiveProgress,
  ChatThread,
  MetricsSnapshot,
  RequestRecord,
} from "../lib/types";
import { useApp } from "../store";

type RequestFilter = "all" | "chat" | "api";

// 概览的实时轮询统一为一秒一拍：解码读数由 store 的共享管线驱动，
// 米器采样跟同一节奏。
const METRICS_POLL_MS = 1000;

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
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelMenuAnchor, setModelMenuAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const modelButtonRef = useRef<HTMLDivElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);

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
  // engine the same way the chat page's picker does.
  const modelGroups = useMemo(
    () =>
      engines
        .map((row) => ({
          engine: row,
          models: row.models.filter(
            (model) => !isImageModel(model) && !isSpeechModel(model),
          ),
        }))
        .filter((group) => group.models.length > 0),
    [engines],
  );

  useEffect(() => {
    if (!modelMenuOpen) return;
    const close = () => setModelMenuOpen(false);
    // Capture-phase scroll follows the whole document so the menu closes when
    // its anchor moves. The menu's own list scrolls too, though, and its scroll
    // events land in the same capture phase — only outside scrolls should
    // dismiss it.
    const closeOnScroll = (event: Event) => {
      if (modelMenuRef.current?.contains(event.target as Node)) return;
      close();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.metrics();
        if (alive) {
          setMetrics(next);
          setMetricsAtMs(Date.now());
        }
      } catch {
        // First paint can race the meter; next tick recovers.
      }
    };
    void tick();
    if (!visible) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(tick, METRICS_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible]);

  // 系统内存占用：内存卡的主数字是整机实际占用 / 总内存，与引擎生命周期
  // 无关，跟米器同一秒一拍独立轮询。
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.systemMemory();
        if (alive) setSystemMemory(next);
      } catch {
        // 瞬时探测失败无害；保留上一份读数。
      }
    };
    void tick();
    if (!visible) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(tick, METRICS_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible]);

  // 系统状态：CPU/GPU 占用与温度，与米器同一秒一拍；任一通道探测失败
  // 保留上一份读数，读不到的瓦片显示「—」。
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.systemMetrics();
        if (alive) setSystemMetrics(next);
      } catch {
        // 瞬时探测失败无害；保留上一份读数。
      }
    };
    void tick();
    if (!visible) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(tick, METRICS_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible]);

  const live: MetricsSnapshot = metrics ??
    snapshotMetrics ?? {
      samples: [],
      recent: [],
      active: [],
      usage: { days: {} },
      liveTps: 0,
    };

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

  const nowMs = useNowTick(visible, live.active.length > 0 ? 500 : 1000);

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
  const todayUsage = sevenDays[sevenDays.length - 1];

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
  const runUptime = running ? uptime(runtime?.startedAt) : "";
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

  if (onboardingVisible) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_4.5%,transparent),transparent_72%)] dark:bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_7.5%,transparent),transparent_72%)]">
        <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] items-center justify-center px-5 pb-4 pt-4">
          <OnboardingCard
            engine={engine}
            phase={onboardAllDone ? "ready" : "steps"}
            onFinish={() => setOnboardingClosed(true)}
          />
        </div>
      </div>
    );
  }

  return (
    // 舞台底色：画布令牌 + 顶部一抹强调色环境光（color-mix 派生自库令牌），
    // 夜间光晕略强。
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_4.5%,transparent),transparent_72%)] dark:bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_7.5%,transparent),transparent_72%)]">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] flex-col gap-3 px-5 pb-4 pt-4">
        {/* 1. 顶部动态 Hero 舞台 */}
        <SpotlightCard
          className="shrink-0 px-5 py-3.5"
          padding="none"
        >
          {/* 相位响应式环境光晕 */}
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
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1
                    className={cx(
                      "truncate text-[19px] leading-tight font-semibold tracking-[-0.025em] sm:text-[21px]",
                      model ? "text-ink" : "text-ink3",
                    )}
                  >
                    {model ? displayModel(model) : engine ? t("overview.noModelSelected") : t("overview.noEngineInstalled")}
                  </h1>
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
              {running ? (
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
              ) : (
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
              )}
              {engine ? (
                <div ref={modelButtonRef}>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="models"
                    onClick={() => {
                      if (!modelMenuOpen) {
                        const rect = modelButtonRef.current?.getBoundingClientRect();
                        if (rect) {
                          setModelMenuAnchor({
                            top: rect.bottom + 6,
                            right: Math.max(8, window.innerWidth - rect.right),
                          });
                        }
                      }
                      setModelMenuOpen((value) => !value);
                    }}
                  >
                    {t("overview.switchModel")}
                  </Button>
                </div>
              ) : null}
              {engine && modelMenuOpen && modelMenuAnchor
                ? createPortal(
                    <>
                      <div
                        className="fixed inset-0 z-[70]"
                        onMouseDown={() => setModelMenuOpen(false)}
                      />
                      <div
                        ref={modelMenuRef}
                        className="glass-panel animate-popover-in fixed z-[71] w-[300px] overflow-hidden rounded-[12px] p-1"
                        style={{
                          top: modelMenuAnchor.top,
                          right: modelMenuAnchor.right,
                        }}
                      >
                        <SwitcherList
                          label={t("overview.switchTo")}
                          groups={modelGroups.map((group) => {
                            const isCurrentEngine = group.engine.id === engine?.id;
                            return {
                              key: group.engine.id,
                              icon: (
                                <EngineMark
                                  engine={group.engine.id}
                                  accent={group.engine.accent}
                                  size={12}
                                />
                              ),
                              name: group.engine.name,
                              badge: isCurrentEngine
                                ? t("overview.current")
                                : undefined,
                              rows: group.models.map((row) => {
                                const active = isCurrentEngine && row.id === model;
                                const switching =
                                  switchingModel?.engineId === group.engine.id &&
                                  switchingModel.model === row.id;
                                return {
                                  key: row.id,
                                  label: displayModel(row.id),
                                  meta: row.quantization ? (
                                    <span className="num shrink-0 text-[10px] text-ink3">
                                      {row.quantization}
                                    </span>
                                  ) : undefined,
                                  selected: active,
                                  note: switching ? (
                                    <span className="shrink-0 text-[10px] text-ink3">
                                      {t("overview.switching")}
                                    </span>
                                  ) : undefined,
                                  disabled: Boolean(switchingModel),
                                  onSelect: () => {
                                    setModelMenuOpen(false);
                                    void switchModel(group.engine.id, row.id);
                                  },
                                };
                              }),
                            };
                          })}
                          empty={
                            <div className="px-2 py-2 text-[11.5px] text-ink3">
                              {t("overview.noChatModels")}
                            </div>
                          }
                        />
                      </div>
                    </>,
                    document.body,
                  )
                : null}
            </div>
          </div>

        </SpotlightCard>

        {/* 2. 双主遥测大卡：预填充 & 解码 */}
        <div className="grid shrink-0 grid-cols-5 gap-3">
          {/* 预填充速率 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                  style={{
                    color: "var(--accent)",
                    background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                  }}
                >
                  <Icon name="bolt" size={13} />
                </span>
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.prefillRate")}</span>
                {prefill.isLive ? <LiveBadge color="var(--accent)" /> : null}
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
              {prefill.pendingTokens > 0 ? (
                // Pending tokens belong beside the value, not in the header:
                // squeezing the header forced the title and this chip to wrap,
                // and their width changed every poll, so the card flickered.
                <span className="num ml-auto min-w-0 truncate text-[10.5px] font-medium text-ink3">
                  {t("overview.pendingTokens", { count: tokens(prefill.pendingTokens) })}
                </span>
              ) : null}
            </div>
          </SpotlightCard>

          {/* 解码速率 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                  style={{
                    color: "var(--accent)",
                    background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                  }}
                >
                  <Icon name="pulse" size={13} />
                </span>
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.decodeRate")}</span>
                {decode.isLive ? <LiveBadge color="var(--accent)" /> : null}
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
            <div className="flex items-center gap-2">
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                style={{
                  color: "var(--accent)",
                  background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                }}
              >
                <Icon name="book" size={13} />
              </span>
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.contextUsage")}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div
                  className={cx(
                    "num text-[26px] leading-none font-semibold tracking-[-0.035em]",
                    ceiling || contextDisplay > 0 ? "text-ink" : "text-ink3",
                  )}
                >
                  {ceiling
                    ? `${Math.round(animatedCtxPct ?? ctxShare * 100)}%`
                    : contextDisplay > 0
                      ? tokens(contextDisplay)
                      : "—"}
                </div>
                <div className="num mt-1 truncate text-[11px] font-medium text-ink3">
                  {ceiling
                    ? `${tokens(contextDisplay)} / ${tokensShort(ceiling)}`
                    : contextDisplay > 0
                      ? "tokens"
                      : t("overview.unoccupied")}
                </div>
              </div>
              <MiniRing
                value={ceiling ? ctxShare * 100 : 0}
                size={46}
                thickness={4}
                tone="auto"
                label={ceiling ? `${Math.round(ctxShare * 100)}%` : "—"}
                muted={!ceiling}
              />
            </div>
          </SpotlightCard>

          {/* 内存占用：主数字为整机实际占用 / 总内存，小字为引擎占用 */}
          <SpotlightCard
            className="flex min-h-0 flex-col px-4 py-3"
            padding="none"
          >
            <div className="flex items-center gap-2">
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                style={{
                  color: "var(--accent)",
                  background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                }}
              >
                <Icon name="chip" size={13} />
              </span>
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.memoryUsage")}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1">
                  <span
                    className={cx(
                      "num text-[26px] leading-none font-semibold tracking-[-0.035em]",
                      systemMemory ? "text-ink" : "text-ink3",
                    )}
                  >
                    {systemMemory ? memory(systemMemory.usedBytes) : "—"}
                  </span>
                  {totalMem > 0 ? (
                    <span className="num truncate text-[11.5px] font-medium text-ink3">
                      / {gb(totalMem)}
                    </span>
                  ) : null}
                </div>
                <div className="num mt-1 truncate text-[11px] font-medium text-ink3">
                  {running && memoryBytes
                    ? t("overview.engineMemoryUsage", { value: memory(memoryBytes) })
                    : totalMem > 0 && systemMemory
                      ? `${Math.round(memoryFraction * 100)}%`
                      : t("overview.unoccupied")}
                </div>
              </div>
              <MiniRing
                value={memoryFraction * 100}
                size={46}
                thickness={4}
                tone="auto"
                label={
                  systemMemory && totalMem > 0
                    ? `${Math.round(memoryFraction * 100)}%`
                    : "—"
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
            <div className="flex items-center gap-2">
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                style={{
                  color: "var(--accent)",
                  background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                }}
              >
                <Icon name="spark" size={13} />
              </span>
              <span className="truncate text-[12.5px] font-medium text-ink2">
                {t("overview.kvCache")}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div
                  className={cx(
                    "num text-[26px] leading-none font-semibold tracking-[-0.035em]",
                    cacheHitInfo.rate !== null ? "text-ink" : "text-ink3",
                  )}
                >
                  {cacheHitInfo.rate !== null
                    ? `${Math.round(cacheHitInfo.rate * 100)}%`
                    : "—"}
                </div>
                <div className="mt-1 truncate text-[11px] font-medium text-ink3">
                  {cacheHitInfo.source === "engine"
                    ? t("overview.kvEngineLive")
                    : cacheHitInfo.source === "recent"
                      ? t("overview.kvRecentAvg")
                      : t("overview.kvNoData")}
                </div>
              </div>
              <MiniRing
                value={(cacheHitInfo.rate ?? 0) * 100}
                size={46}
                thickness={4}
                tone="accent"
                label={
                  cacheHitInfo.rate !== null
                    ? `${Math.round(cacheHitInfo.rate * 100)}%`
                    : "—"
                }
                muted={cacheHitInfo.rate === null}
              />
            </div>
          </SpotlightCard>
        </div>

        {/* 4. 下半区工作台分栏 */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,0.92fr)_minmax(0,1fr)]">
          {/* 左列：活跃会话 + 最近请求 */}
          <div className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            {/* 活跃会话 */}
            <section
              className="surface-card flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3 lg:col-start-1 lg:row-start-1"
            >
              <SectionTitle
                title={t("overview.activeSessions")}
                meta={
                  activeRows.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-good">
                      <PulseDot color="var(--good)" size={5} active />
                      <span className="num">{t("overview.inProgress", { count: activeRows.length })}</span>
                      {queuedCount > 0 ? (
                        <span className="num text-ink3">
                          · {t("overview.queuedCount", { count: queuedCount })}
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span>{running ? t("overview.standingBy") : t("overview.idle")}</span>
                  )
                }
              />

              {activeRows.length === 0 ? (
                <div className="mt-2.5 flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1.5 rounded-[11px] border border-line/60 bg-well/45 px-4 py-5 text-center dark:bg-white/[0.025]">
                  <Icon name="pulse" size={16} className="text-ink3/65" />
                  <span className="text-[12px] text-ink2">
                    {running ? t("overview.noActiveRequests") : t("overview.engineNotRunning")}
                  </span>
                  <span className="num text-[10.5px] text-ink3/75">
                    {t("overview.todaySummary", {
                      requests: todayUsage?.requests ?? 0,
                      tokens: tokens(todayUsage?.totalTokens ?? 0),
                      port: gatewayPort,
                    })}
                  </span>
                </div>
              ) : (
                <div className="mt-2 flex max-h-[190px] min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden lg:max-h-none">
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
                </div>
              )}
            </section>

            {/* 最近请求 */}
            <section
              className="surface-card flex min-h-0 flex-1 flex-col rounded-card px-4 py-3 lg:col-start-1 lg:row-start-2"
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

              {filteredDone.length === 0 ? (
                <div className="mt-2.5 flex flex-1 flex-col items-center justify-center gap-1.5 rounded-[11px] border border-line/60 bg-well/45 py-6 text-center text-[12px] text-ink3 dark:bg-white/[0.025]">
                  <Icon name="clock" size={15} className="text-ink3/65" />
                  <span>{t("overview.noRequests")}</span>
                </div>
              ) : (
                <RecentRequestsList rows={filteredDone} />
              )}
            </section>
          </div>

          {/* 右列：系统状态 + 近 7 日活跃 */}
          <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            <section
              className="surface-card flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3 lg:col-start-2 lg:row-start-1"
            >
              <SystemStatusCard
                metrics={systemMetrics}
                base={gatewayBase}
                claude={gatewayClaude}
              />
            </section>

            <section
              className="surface-card flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3 lg:col-start-2 lg:row-start-2"
            >
              <WeeklyActivityCard days={sevenDays} />
            </section>
          </aside>
        </div>
      </div>
    </div>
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
          <span className="truncate text-[11.5px] text-ink3">{meta}</span>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      ) : null}
    </div>
  );
}

function LiveBadge(_props: { color: string }) {
  const { t } = useTranslation();
  return (
    <Pill tone="accent" dot pulse className="!h-[18px] !px-1.5 !text-[10px]">
      {t("overview.live")}
    </Pill>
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

function ActiveRequestRow({
  row,
  onStop,
}: {
  row: ActiveRow;
  onStop: (id: string) => void;
}) {
  const { t } = useTranslation();
  const meta = phaseMeta[row.phase];
  const tint = dialectTint(row.protocol);
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  const speedText = animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—";
  const elapsedText = duration(row.elapsed);

  // A queued row is held by the engine but its prompt has not started: show
  // what it owes and that it waits — never a prefill rate or a fake share.
  const queuedProgress =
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

  return (
    <div
      className="grid items-center gap-2 px-1 py-2.5"
      style={{ gridTemplateColumns: ACTIVE_GRID }}
      title={`${row.id} · ${displayModel(row.model)} · ${progress.left} · ${t("overview.elapsed", { time: elapsedText })}`}
    >
      <span className="flex items-center gap-1.5">
        <PulseDot color={meta.color} size={5} active />
        <Pill tone={meta.tone} className="!h-[18px] !px-1.5 !text-[10px]">
          {t(meta.labelKey)}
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
        {row.cancellable ? (
          <button
            type="button"
            aria-label={t("overview.stopRequest")}
            title={t("overview.stopRequest")}
            onClick={() => onStop(row.id)}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[7px] text-ink3 opacity-70 transition-all hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad hover:opacity-100"
          >
            <Icon name="stop" size={11} weight="fill" />
          </button>
        ) : null}
      </span>
    </div>
  );
}

// 最近请求区固定占满剩余高度，只让列表内部滚动；后台接口和媒体工具
// 会持续写入记录，不能因为超出可视行数就把较早的记录藏掉。
// 表头与行都用容器全宽：行在滚动容器内，负 margin 外扩会制造横向滚动。
function RecentRequestsList({ rows }: { rows: DoneRow[] }) {
  const { t } = useTranslation();
  return (
    <div className="mt-2 flex min-h-0 flex-1 flex-col">
      <div
        className="grid h-[22px] shrink-0 items-center gap-2.5 border-b border-line/60 text-[10.5px] font-medium text-ink3/85"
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
      <div
        className="mt-0.5 flex min-h-0 flex-1 flex-col divide-y divide-line/60 overflow-y-auto overscroll-contain overflow-x-hidden"
      >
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
        {copied ? (
          <Icon name="check" size={11} className="text-good" />
        ) : (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: row.failed ? "var(--bad)" : "var(--good)" }}
          />
        )}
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

type SystemReadings = {
  cpuUsage: number | null;
  gpuUsage: number | null;
  cpuTempC: number | null;
  gpuTempC: number | null;
};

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
  const reading = (value: number | null) => (value === null ? "—" : `${Math.round(value)}`);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <SectionTitle title={t("overview.systemStatus")} />
      <div className="[@media(max-height:700px)]:hidden mt-2.5 grid min-h-0 flex-1 grid-cols-2 gap-2">
        <StatusTile
          icon="cpu"
          label={t("overview.cpuUsage")}
          value={reading(metrics?.cpuUsage ?? null)}
          unit="%"
        />
        <StatusTile
          icon="gauge"
          label={t("overview.gpuUsage")}
          value={reading(metrics?.gpuUsage ?? null)}
          unit="%"
        />
        <StatusTile
          icon="thermometer"
          label={t("overview.cpuTemp")}
          value={reading(metrics?.cpuTempC ?? null)}
          unit="°C"
          className="[@media(max-height:760px)]:hidden"
        />
        <StatusTile
          icon="thermometer"
          label={t("overview.gpuTemp")}
          value={reading(metrics?.gpuTempC ?? null)}
          unit="°C"
          className="[@media(max-height:760px)]:hidden"
        />
      </div>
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
  className,
}: {
  icon: IconName;
  label: string;
  value: string;
  unit: string;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex min-w-0 flex-col justify-center gap-2 rounded-[11px] border border-line/60 bg-well/45 px-3 py-2.5 dark:bg-white/[0.025]",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Icon name={icon} size={12} className="shrink-0 text-ink3/80" />
        <span className="truncate text-[11px] font-medium text-ink3">{label}</span>
      </div>
      <div className="flex items-baseline gap-1">
        <span
          className={cx(
            "num text-[20px] leading-none font-semibold tracking-[-0.03em]",
            value === "—" ? "text-ink3" : "text-ink",
          )}
        >
          {value}
        </span>
        {value === "—" ? null : (
          <span className="num text-[11px] font-medium text-ink3">{unit}</span>
        )}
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

function WeeklyActivityCard({ days }: { days: DayActivityPoint[] }) {
  const { t } = useTranslation();

  const total7dRequests = useMemo(
    () => days.reduce((sum, day) => sum + day.requests, 0),
    [days],
  );
  const total7dTokens = useMemo(
    () => days.reduce((sum, day) => sum + day.totalTokens, 0),
    [days],
  );

  const chartLabels = useMemo(() => days.map((day) => day.shortLabel), [days]);
  const chartSeries = useMemo(
    () => [
      {
        key: "tokens",
        label: "Tokens",
        data: days.map((day) => day.totalTokens),
      },
    ],
    [days],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SectionTitle
        title={t("overview.weeklyActivity")}
        meta={
          <span className="num">
            {t("overview.weekTotal", {
              requests: total7dRequests,
              tokens: tokens(total7dTokens),
            })}
          </span>
        }
      />

      <div className="mt-2 flex min-h-[72px] flex-1 flex-col">
        <BarChart
          labels={chartLabels}
          series={chartSeries}
          showGrid={false}
          showLegend={false}
          height="auto"
          formatValue={(v) => tokens(v)}
        />
      </div>
    </div>
  );
}
