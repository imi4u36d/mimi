// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { FamilyMark } from "../components/FamilyMark";
import { EngineMark } from "../components/Brand";
import { isImageModel, isSpeechModel } from "../lib/capabilities";
import {
  BarChart,
  Button,
  CopyButton,
  copyText,
  cx,
  Icon,
  type IconName,
  IconButton,
  Magnetic,
  MiniRing,
  Modal,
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
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [gatewayLatencyMs, setGatewayLatencyMs] = useState<number | null>(null);
  const [testingGateway, setTestingGateway] = useState(false);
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

  const testGateway = async () => {
    setTestingGateway(true);
    const started = performance.now();
    try {
      const base = gatewayBase.replace(/\/v1\/?$/, "");
      const response = await fetch(`${base}/v1/models`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { data?: unknown[] };
      const elapsed = Math.max(1, Math.round(performance.now() - started));
      setGatewayLatencyMs(elapsed);
      toast.success(t("overview.gatewayOk", { count: payload.data?.length ?? 0, ms: elapsed }));
    } catch (error) {
      setGatewayLatencyMs(null);
      toast.error(t("overview.gatewayFail", { error: errorMessage(error) }));
    } finally {
      setTestingGateway(false);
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
                tone={
                  cacheHitInfo.rate !== null && cacheHitInfo.rate >= 0.7
                    ? "good"
                    : "accent"
                }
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
                    className="sticky top-0 grid h-[24px] shrink-0 items-center gap-2.5 border-b border-line/60 bg-surface px-1 text-[10.5px] font-medium text-ink3/85"
                    style={{ gridTemplateColumns: ACTIVE_GRID }}
                  >
                    <span>{t("overview.colPhase")}</span>
                    <span>{t("overview.colProtocol")}</span>
                    <span>{t("overview.colSession")}</span>
                    <span>{t("overview.colProgress")}</span>
                    <span className="truncate text-right">{t("overview.colRate")}</span>
                    <span className="truncate text-right">{t("overview.colRemaining")}</span>
                  </div>
                  <div className="divide-y divide-line/60">
                    {activeRows.map((row) => (
                      <ActiveRequestRow key={row.id} row={row} />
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

          {/* 右列：系统状态 + 近 7 日活跃与本机接口（合并卡） */}
          <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            <section
              className="surface-card flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3 lg:col-start-2 lg:row-start-1"
            >
              <SystemStatusCard
                metrics={systemMetrics}
                engineName={engine?.name ?? null}
                engineVersion={runtime?.version ?? null}
                cpuCores={hardware.cpuCores}
                totalMemory={hardware.memoryBytes}
              />
            </section>

            <section
              className="surface-card flex min-h-0 flex-col overflow-hidden rounded-card px-4 py-3 lg:col-start-2 lg:row-start-2"
            >
              <ActivityAndEndpointsCard
                days={sevenDays}
                base={gatewayBase}
                claude={gatewayClaude}
                running={gateway.running}
                latencyMs={gatewayLatencyMs}
                testing={testingGateway}
                onTest={gateway.running ? () => void testGateway() : undefined}
                onSnippets={() => setSnippetsOpen(true)}
              />
            </section>
          </aside>
        </div>
      </div>

      <SnippetModal
        open={snippetsOpen}
        onClose={() => setSnippetsOpen(false)}
        base={gatewayBase}
        claude={gatewayClaude}
        model={model ?? "model"}
      />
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

export type ActiveRow = {
  id: string;
  phase: "prefill" | "decode";
  protocol: string;
  model: string;
  threadTitle: string | null;
  elapsed: number;
  firstTokenSeconds: number | null;
  prefillShare: number | null;
  promptEstimated: boolean;
  promptTokens: number | null;
  promptProcessed: number | null;
  decodeTps: number | null;
  prefillTps: number | null;
  /// 预填充剩余秒数：剩余 token ÷ 预填速率，减去距上次上报的漂移时间。
  prefillRemaining: number | null;
  tokens: number;
};

export function buildActiveRows(
  active: ActiveProgress[],
  threads: ChatThread[],
  livePrefillTps: number | null,
  liveDecodeTps: number | null,
  elapsedDriftSeconds: number,
): ActiveRow[] {
  const decodeRows = active.filter(
    (row) => row.firstTokenSeconds !== null || row.enginePhase === "decode",
  ).length;

  return active.map((row) => {
    const thread = row.threadId
      ? threads.find((item) => item.id === row.threadId)
      : null;
    const phase: "prefill" | "decode" =
      row.firstTokenSeconds !== null || row.enginePhase === "decode"
        ? "decode"
        : "prefill";
    const total = row.promptTokens ?? 0;
    const processed = row.promptProcessed ?? null;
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
      decodeTps,
      prefillTps:
        phase === "prefill" && livePrefillTps !== null && livePrefillTps > 0
          ? livePrefillTps
          : null,
      prefillRemaining,
      tokens: row.tokens,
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
  { labelKey: string; color: string }
> = {
  prefill: { labelKey: "overview.phasePrefill", color: "var(--info)" },
  decode: { labelKey: "overview.phaseDecode", color: "var(--good)" },
};

/// 协议来源色：openai 走 info（蓝）、anthropic/claude 走 warn（琥珀），
/// 任何主题色下两者都可区分；其余协议用中性色。
function dialectTint(dialect: string): string {
  if (dialect === "openai") return "var(--info)";
  if (dialect === "anthropic" || dialect === "claude") return "var(--warn)";
  return "var(--ink2)";
}

/// 活跃会话表格的列模板：阶段 / 协议 / 会话 / 进度 / 速率 / 剩余，
/// 表头与行共用，保证各列对齐。
const ACTIVE_GRID = "52px 76px minmax(0,1fr) minmax(150px,220px) 92px 116px";

function ActiveRequestRow({ row }: { row: ActiveRow }) {
  const { t } = useTranslation();
  const meta = phaseMeta[row.phase];
  const tint = dialectTint(row.protocol);
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  const speedText = animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—";
  const elapsedText = duration(row.elapsed);

  const progress =
    row.phase === "prefill"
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
        };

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
      className="grid items-center gap-2.5 px-1 py-2.5"
      style={{ gridTemplateColumns: ACTIVE_GRID }}
      title={`${progress.left} · ${t("overview.elapsed", { time: elapsedText })}`}
    >
      <span className="flex items-center gap-1.5">
        <PulseDot color={meta.color} size={5} active />
        <Pill
          tone={row.phase === "prefill" ? "info" : "good"}
          className="!h-[18px] !px-1.5 !text-[10px]"
        >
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
        <span className="block truncate text-[12.5px] font-medium text-ink">
          {row.threadTitle ?? displayModel(row.model)}
        </span>
        {row.threadTitle ? (
          <span className="block truncate font-mono text-[10.5px] text-ink3">
            {displayModel(row.model)}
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
        className="mt-0.5 flex min-h-0 flex-1 flex-col divide-y divide-line/60 overflow-y-auto overscroll-contain"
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
  engineName,
  engineVersion,
  cpuCores,
  totalMemory,
}: {
  metrics: SystemReadings | null;
  engineName: string | null;
  engineVersion: string | null;
  cpuCores: number;
  totalMemory: number;
}) {
  const { t } = useTranslation();
  const reading = (value: number | null) => (value === null ? "—" : `${Math.round(value)}`);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <SectionTitle title={t("overview.systemStatus")} />
      <div className="mt-2.5 grid min-h-0 flex-1 grid-cols-2 gap-2">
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
        />
        <StatusTile
          icon="thermometer"
          label={t("overview.gpuTemp")}
          value={reading(metrics?.gpuTempC ?? null)}
          unit="°C"
        />
      </div>
      <div className="[@media(max-height:760px)]:hidden mt-2.5 shrink-0 border-t border-line/70 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink3">{t("overview.runtimeEnv")}</span>
          <span className="num font-medium text-ink2">
            {engineName
              ? engineVersion
                ? `${engineName} v${engineVersion}`
                : engineName
              : t("overview.noEngineConfigured")}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink3">{t("overview.hardware")}</span>
          <span className="num text-ink2">
            {t("overview.cpuMemory", { cores: cpuCores, memory: gb(totalMemory) })}
          </span>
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
  value: string;
  unit: string;
}) {
  return (
    <div className="flex min-w-0 flex-col justify-center gap-2 rounded-[11px] border border-line/60 bg-well/45 px-3 py-2.5 dark:bg-white/[0.025]">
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
      className="group flex w-full items-center gap-2.5 rounded-[10px] border border-line/70 bg-well/45 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-well/80 dark:bg-white/[0.03] dark:hover:bg-white/[0.06] tactile"
      title={t("overview.copyEndpointHint")}
    >
      <span className="inline-flex h-[20px] min-w-[54px] shrink-0 items-center justify-center rounded-[5px] bg-surface px-1.5 text-[11px] font-semibold text-ink2 shadow-[var(--shadow-control)] dark:bg-raised dark:shadow-none">
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink">
        {url}
      </span>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-ink3 transition-colors group-hover:text-ink">
        <Icon
          name={copied ? "check" : "copy"}
          size={11.5}
          className={cx(
            "transition-opacity",
            copied
              ? "text-good opacity-100"
              : "opacity-60 group-hover:opacity-100",
          )}
        />
      </span>
    </button>
  );
}

/* ——— 近 7 日活跃 + 本机接口（合并卡） ——— */

function ActivityAndEndpointsCard({
  days,
  base,
  claude,
  running,
  latencyMs,
  testing,
  onTest,
  onSnippets,
}: {
  days: DayActivityPoint[];
  base: string;
  claude: string;
  running: boolean;
  latencyMs: number | null;
  testing: boolean;
  onTest?: () => void;
  onSnippets: () => void;
}) {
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

      <div className="mt-2.5 flex shrink-0 flex-col border-t border-line/70 pt-2.5">
        <SectionTitle
          title={t("overview.localApi")}
          meta={
            <span className="inline-flex items-center gap-1.5">
              {running ? (
                <PulseDot color="var(--good)" size={5} active />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-ink3/45" />
              )}
              <span>{running ? t("overview.statusRunning") : t("overview.statusStopped")}</span>
              {latencyMs !== null ? (
                <span className="num rounded-full bg-[color-mix(in_oklab,var(--good)_12%,transparent)] px-1.5 py-0.5 text-[10px] font-medium text-good">
                  {latencyMs} ms
                </span>
              ) : null}
            </span>
          }
          actions={
            <>
              <IconButton icon="terminal" label={t("overview.snippets")} onClick={onSnippets} />
              {onTest ? (
                <IconButton
                  icon="pulse"
                  label={t("overview.testRequest")}
                  loading={testing}
                  onClick={onTest}
                />
              ) : null}
            </>
          }
        />
        <div className="mt-2 flex flex-col gap-1.5">
          <EndpointRow name="OpenAI" url={base} />
          <EndpointRow name="Claude" url={claude} />
        </div>
        <p className="[@media(max-height:760px)]:hidden pt-2 text-[11px] leading-relaxed text-ink3">
          {t("overview.endpointNote")}
        </p>
      </div>
    </div>
  );
}

function SnippetModal({
  open,
  onClose,
  base,
  claude,
  model,
}: {
  open: boolean;
  onClose: () => void;
  base: string;
  claude: string;
  model: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"curl" | "python" | "claude">("curl");
  const curl = `curl ${base}/chat/completions \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${model}",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": true
  }'`;
  const python = `from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="local")
stream = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "你好"}],
    stream=True,
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)`;
  const claudeCode = `export ANTHROPIC_BASE_URL="${claude}"
export ANTHROPIC_API_KEY="local"
claude --model "${model}"`;
  const code = tab === "curl" ? curl : tab === "python" ? python : claudeCode;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("overview.snippetTitle")}
      width={640}
      closeLabel={t("common.close")}
    >
      <div className="space-y-3">
        <Segmented
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "curl", label: "curl" },
            { value: "python", label: "Python · OpenAI SDK" },
            { value: "claude", label: "Claude Code" },
          ]}
        />
        <div className="relative overflow-hidden rounded-[11px] border border-line bg-well">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
            <span className="font-mono text-[10px] text-ink3">
              {tab === "python" ? "python" : "shell"}
            </span>
            <CopyButton
              text={code}
              label={t("overview.copy")}
              copiedLabel={t("common.copied")}
              size="sm"
            />
          </div>
          <pre className="select-text max-h-[320px] overflow-auto p-3 font-mono text-[11px] leading-5 text-ink">
            {code}
          </pre>
        </div>
        <p className="text-[10.5px] leading-4 text-ink3">
          {t("overview.anthropicNote", { base: claude })}
        </p>
      </div>
    </Modal>
  );
}
