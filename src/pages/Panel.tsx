// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTranslation } from "react-i18next";

import { EngineMark } from "../components/Brand";
import {
  Button,
  copyText,
  cx,
  GlowFrame,
  Icon,
  type IconName,
  PulseDot,
  Sparkline,
  Spinner,
} from "midou";
import { api, errorMessage } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import {
  displayModel,
  gb,
  memory,
  rate,
  stateLabel,
  tokens,
  tokensShort,
} from "../lib/format";
import {
  appendSeriesPoint,
  useAnimatedNumber,
  useDocumentVisible,
  useNowTick,
  useStabilizedLiveRate,
} from "../lib/overviewMetrics";
import type { EngineView, MetricsSnapshot, RateSample } from "../lib/types";
import { useApp } from "../store";
import { buildActiveRows, ShareRing, type ActiveRow } from "./Overview";

const POLL_MS = 1000;

const EMPTY_METRICS: MetricsSnapshot = {
  recent: [],
  samples: [],
  active: [],
  usage: { days: {} },
  liveTps: 0,
};

function runtimeRunning(runtime: EngineView["runtime"] | undefined): boolean {
  return runtime
    ? runtime.state !== "stopped" && runtime.state !== "failed"
    : false;
}

function runtimeTone(state: EngineView["runtime"]["state"] | undefined): string {
  switch (state) {
    case "ready":
      return "var(--good)";
    case "starting":
    case "loading":
      return "var(--warn)";
    case "unreachable":
    case "failed":
      return "var(--bad)";
    default:
      return "var(--ink3)";
  }
}

function hidePanel() {
  try {
    void getCurrentWindow().hide().catch(() => undefined);
  } catch {
    // 非 Tauri 环境（纯浏览器预览）没有窗口可隐藏。
  }
}

export function PanelPage() {
  const { t } = useTranslation();
  const snapshot = useApp((state) => state.snapshot);
  const fatal = useApp((state) => state.fatal);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const selectEngine = useApp((state) => state.selectEngine);
  const engineThroughput = useApp((state) => state.engineThroughput);
  // 解码速率读 store 的共享稳定管线，与概览大卡、顶栏保持同一份数字。
  const decodeLive = useApp((state) => state.liveDecodeRate);
  const refresh = useApp((state) => state.refresh);
  const visible = useDocumentVisible();

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [metricsAtMs, setMetricsAtMs] = useState<number>(() => Date.now());
  const [systemMemory, setSystemMemory] = useState<{
    usedBytes: number;
    totalBytes: number;
  } | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [prefillSeries, setPrefillSeries] = useState<RateSample[]>([]);
  const prefillSeriesRef = useRef<RateSample[]>([]);
  const prefillValueRef = useRef<number | null>(null);
  const lastRefreshRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  // 面板每次显示（窗口获得焦点或从隐藏变为可见）都重新拉取 snapshot 与
  // 米器，打开时看到的不是上次隐藏前的旧数字。
  useEffect(() => {
    const refreshNow = () => {
      const now = performance.now();
      if (now - lastRefreshRef.current < 250) return;
      lastRefreshRef.current = now;
      void refresh();
      void api
        .metrics()
        .then((next) => {
          setMetrics(next);
          setMetricsAtMs(Date.now());
        })
        .catch(() => undefined);
      void api
        .systemMemory()
        .then((next) => setSystemMemory(next))
        .catch(() => undefined);
    };
    const onVisibility = () => {
      if (!document.hidden) refreshNow();
    };
    window.addEventListener("focus", refreshNow);
    document.addEventListener("visibilitychange", onVisibility);
    let unlisten: Promise<() => void> | null = null;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
        if (payload) refreshNow();
      });
    }
    return () => {
      window.removeEventListener("focus", refreshNow);
      document.removeEventListener("visibilitychange", onVisibility);
      void unlisten?.then((off) => off()).catch(() => undefined);
    };
  }, [refresh]);

  // 面板可见时每秒刷新米器与系统内存；隐藏后停止轮询，下次显示由上面的
  // 焦点/可见性监听立即补拍。
  useEffect(() => {
    let alive = true;
    const tickMetrics = async () => {
      try {
        const next = await api.metrics();
        if (!alive) return;
        setMetrics(next);
        setMetricsAtMs(Date.now());
      } catch {
        // 首帧可能抢在米器之前；下一拍恢复。
      }
    };
    const tickMemory = async () => {
      try {
        const next = await api.systemMemory();
        if (alive) setSystemMemory(next);
      } catch {
        // 瞬时探测失败无害；保留上一份读数。
      }
    };
    void tickMetrics();
    void tickMemory();
    if (!visible) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(() => {
      void tickMetrics();
      void tickMemory();
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Escape") return;
      event.preventDefault();
      hidePanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const engines = snapshot?.engines ?? [];
  const runningEngine =
    engines.find((row) => row.runtime.state === "ready") ??
    engines.find(
      (row) =>
        row.runtime.state === "starting" || row.runtime.state === "loading",
    ) ??
    null;
  const engine =
    runningEngine ??
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    engines.find((row) => row.installed) ??
    engines[0] ??
    null;
  const runtime = engine?.runtime;
  const running = runtimeRunning(runtime);
  const model =
    (selectedEngineId === engine?.id ? selectedModel : null) ??
    runtime?.model ??
    engine?.lastModel ??
    selectedModel ??
    null;
  const powerOn =
    runtime?.state === "ready" ||
    runtime?.state === "starting" ||
    runtime?.state === "loading";

  const live: MetricsSnapshot = metrics ?? snapshot?.metrics ?? EMPTY_METRICS;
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

  const effectiveThroughput = busy
    ? (engineThroughput ?? runtime?.throughput ?? null)
    : null;
  const lastPrefillTps =
    runtime?.state === "ready"
      ? ((engineThroughput ?? runtime?.throughput)?.lastPrefillTps ?? null)
      : null;
  const rawPrefillLive = effectiveThroughput?.livePrefillTps ?? null;
  const resetKey = `${engine?.id ?? ""}::${model ?? ""}::${running ? "1" : "0"}`;

  const prevScopeRef = useRef(resetKey);
  const lastDecodeRef = useRef<number | null>(null);
  if (prevScopeRef.current !== resetKey) {
    prevScopeRef.current = resetKey;
    lastDecodeRef.current = null;
  }

  const prefillLive = useStabilizedLiveRate(rawPrefillLive, busy, resetKey, 1200);

  const nowMs = useNowTick(visible, live.active.length > 0 ? 500 : 1000);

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
    return { value: isLive ? val : null, isLive };
  }, [decodeLive.isLive, decodeLive.value]);

  if (decode.value !== null && decodeLive.key === resetKey) {
    lastDecodeRef.current = decode.value;
  }
  const decodeDisplay = decode.value ?? lastDecodeRef.current;
  const prefillDisplay =
    prefill.value ??
    (lastPrefillTps !== null && lastPrefillTps > 0.05 ? lastPrefillTps : null);

  const animatedPrefill = useAnimatedNumber(prefillDisplay, 280);
  const animatedDecode = useAnimatedNumber(decodeDisplay, 280);

  const elapsedDriftSeconds = metrics
    ? Math.max(0, (nowMs - metricsAtMs) / 1000)
    : 0;
  const activeRows = useMemo(
    () =>
      buildActiveRows(
        live.active,
        snapshot?.chat.threads ?? [],
        prefill.value,
        decode.value,
        elapsedDriftSeconds,
      ),
    [
      live.active,
      snapshot?.chat.threads,
      prefill.value,
      decode.value,
      elapsedDriftSeconds,
    ],
  );

  // 服务端 60 秒采样只覆盖解码；预填速率在面板侧按同一秒拍攒出 60 秒曲线，
  // 空洞由 contiguousRateSeries 断线（库 Sparkline 无时间轴，见其定义）。
  prefillValueRef.current = prefill.value;
  useEffect(() => {
    if (!visible) return;
    const next = appendSeriesPoint(
      prefillSeriesRef.current,
      metricsAtMs / 1000,
      prefillValueRef.current ?? 0,
    );
    prefillSeriesRef.current = next;
    setPrefillSeries(next);
  }, [metricsAtMs, visible]);

  const contextUsed = useMemo(() => {
    if (!running) return 0;
    const engineId = engine?.id;
    let exact =
      runtime?.contextTokens && runtime.contextTokens > 0
        ? runtime.contextTokens
        : 0;
    let estimated = 0;
    for (const row of live.active) {
      if (engineId && row.engine !== engineId) continue;
      if (
        model &&
        row.model !== model &&
        displayModel(row.model) !== displayModel(model)
      ) {
        continue;
      }
      const carried = (row.promptTokens ?? 0) + row.tokens;
      if (row.promptEstimated || (row.promptTokens ?? 0) <= 0) {
        estimated = Math.max(estimated, carried);
      } else {
        exact = Math.max(exact, carried);
      }
    }
    return Math.max(exact, estimated);
  }, [running, engine?.id, model, runtime?.contextTokens, live.active]);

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
    for (const row of live.recent.slice(0, 20)) {
      cached += row.cachedTokens;
      prompt += row.promptTokens;
    }
    if (prompt <= 0) return { rate: null, source: null };
    return { rate: Math.min(1, cached / prompt), source: "recent" };
  }, [running, runtime?.cacheHitRate, live.recent]);

  const gatewayBase =
    snapshot?.gateway.baseUrl ||
    `http://127.0.0.1:${snapshot?.settings.gatewayPort ?? 9000}/v1`;

  const handleShowMain = () => {
    setActionError(null);
    void invoke("show_main_window").catch((error) =>
      setActionError(errorMessage(error)),
    );
  };

  const handleQuit = () => {
    setActionError(null);
    void invoke("quit_app").catch((error) =>
      setActionError(errorMessage(error)),
    );
  };

  const handleCopyGateway = useCallback(async () => {
    const ok = await copyText(gatewayBase);
    if (!ok) {
      setActionError(t("panel.copyFailed"));
      return;
    }
    setActionError(null);
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }, [gatewayBase, t]);

  const handlePower = async () => {
    if (!engine) return;
    setActionError(null);
    setPowerBusy(true);
    try {
      if (powerOn) {
        await api.stopEngine(engine.id);
      } else {
        const modelId =
          [engine.lastModel, ...engine.models.map((row) => row.id)].find(
            (id) =>
              Boolean(id) &&
              !isImageModel(engine.models.find((row) => row.id === id)),
          ) ?? null;
        if (!modelId) {
          setActionError(
            engine.models.length === 0
              ? t("engines.downloadModelFirst")
              : t("engines.imageOnlyNotice"),
          );
          return;
        }
        selectEngine(engine.id, modelId);
        await api.startEngine(engine.id, modelId);
      }
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setPowerBusy(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="panel-window-root flex h-screen flex-col overflow-hidden p-[10px] text-ink">
        <div className="overview-card flex flex-1 flex-col items-center justify-center gap-2 rounded-card px-4 text-[12px] text-ink3">
          {fatal ? (
            <p className="text-center leading-5 text-bad">{fatal}</p>
          ) : (
            <>
              <Spinner size={13} />
              {t("panel.loading")}
            </>
          )}
        </div>
      </div>
    );
  }

  const ceiling = runtime?.contextWindow ?? null;
  const ctxShare =
    ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;
  const ctxPercent = ceiling ? `${Math.round(ctxShare * 100)}%` : "—";

  const engineMemoryBytes = running ? (runtime?.memoryBytes ?? null) : null;
  const totalMem = systemMemory?.totalBytes || snapshot.hardware.memoryBytes || 0;
  const memoryFraction =
    systemMemory && totalMem > 0
      ? Math.min(1, systemMemory.usedBytes / totalMem)
      : 0;
  const memoryPercent =
    systemMemory && totalMem > 0
      ? `${Math.round(memoryFraction * 100)}%`
      : "—";

  const kvRate = cacheHitInfo.rate;
  const kvPercent = kvRate !== null ? `${Math.round(kvRate * 100)}%` : "—";

  const statusColor = runtimeTone(runtime?.state);
  const statusText = engine
    ? stateLabel(runtime?.state ?? "stopped")
    : t("common.noEngineInstalled");

  return (
    <div className="panel-window-root flex h-screen flex-col overflow-hidden p-[10px] text-ink">
      <GlowFrame
        active={running}
        radius={14}
        className="flex min-h-0 flex-1 flex-col"
        innerClassName="overview-card flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-3 py-2.5"
      >
        {/* 顶部：引擎名 + 状态点 + 操作按钮行 */}
        <header className="flex shrink-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {engine ? (
              <EngineMark
                engine={engine.id}
                accent={engine.accent}
                size={20}
                className="rounded-[6px]"
              />
            ) : (
              <Icon name="chip" size={18} className="shrink-0 text-ink3" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  {engine?.name ?? t("common.noEngineInstalled")}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-ink3">
                  {runtime?.state === "ready" ||
                  runtime?.state === "starting" ||
                  runtime?.state === "loading" ? (
                    <PulseDot
                      color={statusColor}
                      size={5}
                      active={runtime.state !== "ready"}
                    />
                  ) : (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: statusColor }}
                    />
                  )}
                  {statusText}
                </span>
              </div>
              {model ? (
                <div className="truncate text-[10.5px] text-ink3">
                  {displayModel(model)}
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              icon="external"
              onClick={handleShowMain}
            >
              {t("panel.showMain")}
            </Button>
            {engine ? (
              <Button
                size="xs"
                variant={powerOn ? "secondary" : "primary"}
                icon={powerOn ? "stop" : "play"}
                loading={powerBusy}
                onClick={() => void handlePower()}
              >
                {powerOn ? t("panel.stopEngine") : t("panel.startEngine")}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="secondary"
              icon={copied ? "check" : "copy"}
              onClick={() => void handleCopyGateway()}
            >
              {copied ? t("common.copied") : t("panel.copyGateway")}
            </Button>
            <Button size="xs" variant="ghost" onClick={handleQuit}>
              {t("panel.quit")}
            </Button>
          </div>

          {actionError ? (
            <div
              className="truncate text-[10.5px] leading-4 text-bad"
              title={actionError}
            >
              {actionError}
            </div>
          ) : null}
        </header>

        {/* 解码速率：独占一行，上下排列 */}
        <RateBlock
          icon="pulse"
          label={t("overview.decodeRate")}
          value={animatedDecode}
          isLive={decode.isLive}
          points={live.samples}
          sparklineLive={decode.isLive}
        />

        {/* 预填速率 / 上下文 / 内存 / KV 缓存：2×2 网格，省出的纵向空间让给活跃会话 */}
        <div className="grid shrink-0 grid-cols-2 gap-1.5">
          <RateBlock
            icon="bolt"
            label={t("overview.prefillRate")}
            value={animatedPrefill}
            isLive={prefill.isLive}
            pending={
              prefill.pendingTokens > 0
                ? t("overview.pendingTokens", {
                    count: tokens(prefill.pendingTokens),
                  })
                : null
            }
            points={prefillSeries}
            sparklineLive={prefill.isLive}
          />
          <RingMetric
            icon="book"
            label={t("overview.contextUsage")}
            value={
              ceiling
                ? ctxPercent
                : contextUsed > 0
                  ? tokens(contextUsed)
                  : "—"
            }
            muted={!ceiling && contextUsed <= 0}
            detail={
              ceiling
                ? `${tokens(contextUsed)} / ${tokensShort(ceiling)}`
                : contextUsed > 0
                  ? "tokens"
                  : t("overview.unoccupied")
            }
            share={ceiling ? ctxShare : 0}
            ringLabel={ctxPercent}
          />
          <RingMetric
            icon="chip"
            label={t("overview.memoryUsage")}
            value={systemMemory ? memory(systemMemory.usedBytes) : "—"}
            muted={!systemMemory}
            detail={
              running && engineMemoryBytes
                ? t("overview.engineMemoryUsage", {
                    value: memory(engineMemoryBytes),
                  })
                : totalMem > 0
                  ? `/ ${gb(totalMem)}`
                  : t("overview.unoccupied")
            }
            share={memoryFraction}
            ringLabel={memoryPercent}
          />
          <RingMetric
            icon="spark"
            label={t("overview.kvCache")}
            value={kvPercent}
            muted={kvRate === null}
            detail={
              cacheHitInfo.source === "engine"
                ? t("overview.kvEngineLive")
                : cacheHitInfo.source === "recent"
                  ? t("overview.kvRecentAvg")
                  : t("overview.kvNoData")
            }
            share={kvRate ?? 0}
            ringLabel={kvPercent}
          />
        </div>

        {/* 活跃会话：紧凑列表，超出滚动 */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[11px] border border-line/70 bg-well/35 px-2.5 py-2 dark:bg-white/[0.03]">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-[12px] font-semibold tracking-[-0.01em] text-ink">
              {t("overview.activeSessions")}
            </h2>
            {activeRows.length > 0 ? (
              <span className="inline-flex items-center gap-1 text-[10.5px] text-good">
                <PulseDot color="var(--good)" size={4} active />
                <span className="num">
                  {t("overview.inProgress", { count: activeRows.length })}
                </span>
              </span>
            ) : (
              <span className="text-[10.5px] text-ink3">
                {running
                  ? t("overview.standingBy")
                  : t("overview.idle")}
              </span>
            )}
          </div>

          {activeRows.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center gap-1.5 px-2 py-2 text-center text-[11px] text-ink3">
              <Icon name="pulse" size={13} className="shrink-0 text-ink3/60" />
              <span className="truncate">
                {running
                  ? t("overview.noActiveRequests")
                  : t("overview.engineNotRunning")}
              </span>
            </div>
          ) : (
            <div className="mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden pr-0.5">
              {activeRows.map((row) => (
                <PanelActiveRow key={row.id} row={row} />
              ))}
            </div>
          )}
        </section>
      </GlowFrame>
    </div>
  );
}

/// 库 Sparkline 无时间轴（点按下标均匀铺开）：只取距离现在最近的一段连续
/// 采样，间隔超过 2.5s 处断线，避免窗口重开后旧缓冲点跨未采样区间连成假直线。
function contiguousRateSeries(points: RateSample[]): number[] {
  const values: number[] = [];
  for (let index = points.length - 1; index >= 0; index -= 1) {
    // 新收进一个点时连出的线段跨的是 points[index] → points[index+1]
    // （已收的最新邻点），空洞要按这个间隔检查；values 非空时 index+1 必在界内。
    if (values.length > 0 && points[index + 1].at - points[index].at > 2.5) break;
    values.push(points[index].tps);
  }
  return values.reverse();
}

function RateBlock({
  icon,
  label,
  value,
  isLive,
  pending,
  points,
  sparklineLive,
}: {
  icon: IconName;
  label: string;
  value: number | null;
  isLive: boolean;
  pending?: string | null;
  points: RateSample[];
  sparklineLive: boolean;
}) {
  const { t } = useTranslation();
  // Sparkline 需要显式宽度；RateBlock 既独占整行（解码）也落在 2×2 半宽格
  // （预填），用 ResizeObserver 跟随容器实际宽度，避免固定值溢出或留白。
  // observe() 会立即派发一次初始尺寸，首帧由 width 的回落值兜底。
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(0);
  useEffect(() => {
    const node = chartRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setChartWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <section className="flex shrink-0 flex-col rounded-[11px] border border-line/70 bg-well/35 px-2.5 py-1.5 dark:bg-white/[0.03]">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[6px]"
          style={{
            color: "var(--accent)",
            background: "color-mix(in oklab, var(--accent) 12%, transparent)",
          }}
        >
          <Icon name={icon} size={11} />
        </span>
        <span className="shrink-0 text-[11.5px] font-medium text-ink2">
          {label}
        </span>
        {isLive ? (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-[5px] py-[1.5px] text-[9px] font-medium leading-none"
            style={{
              color: "var(--accent)",
              background:
                "color-mix(in oklab, var(--accent) 12%, transparent)",
            }}
          >
            <span
              className="h-1 w-1 rounded-full breathing-dot"
              style={{ background: "var(--accent)" }}
            />
            {t("overview.live")}
          </span>
        ) : null}
        {pending ? (
          <span className="num ml-auto min-w-0 truncate text-[10px] font-medium text-ink3">
            {pending}
          </span>
        ) : null}
      </div>
      <div className="mt-0.5 flex items-baseline gap-1.5 px-0.5">
        <span
          className={cx(
            "num text-[24px] leading-none font-semibold tracking-[-0.035em]",
            value ? "text-ink" : "text-ink3",
          )}
        >
          {value ? rate(value) : "—"}
        </span>
        {value ? (
          <span className="text-[11px] font-medium text-ink3">tok/s</span>
        ) : null}
      </div>
      <div ref={chartRef} className="min-w-0">
        <Sparkline
          className="mt-1"
          data={contiguousRateSeries(points)}
          width={chartWidth > 0 ? chartWidth : 160}
          color="var(--accent)"
          height={26}
          live={sparklineLive}
        />
      </div>
    </section>
  );
}

function RingMetric({
  icon,
  label,
  value,
  muted,
  detail,
  share,
  ringLabel,
}: {
  icon: IconName;
  label: string;
  value: string;
  muted: boolean;
  detail: string;
  share: number;
  ringLabel: string;
}) {
  return (
    <section className="flex min-w-0 flex-col justify-center gap-1 rounded-[11px] border border-line/70 bg-well/35 px-2 py-1.5 dark:bg-white/[0.03]">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[6px]"
          style={{
            color: "var(--accent)",
            background: "color-mix(in oklab, var(--accent) 12%, transparent)",
          }}
        >
          <Icon name={icon} size={11} />
        </span>
        <span className="truncate text-[11px] font-medium text-ink2">
          {label}
        </span>
        <span
          className={cx(
            "num ml-auto shrink-0 text-[13px] font-semibold tracking-[-0.02em]",
            muted ? "text-ink3" : "text-ink",
          )}
        >
          {value}
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="num min-w-0 flex-1 truncate text-[10px] leading-4 text-ink3">
          {detail}
        </span>
        <ShareRing
          share={share}
          color="var(--accent)"
          size={36}
          label={ringLabel}
        />
      </div>
    </section>
  );
}

function PanelActiveRow({ row }: { row: ActiveRow }) {
  const { t } = useTranslation();
  const color = row.phase === "prefill" ? "var(--info)" : "var(--good)";
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  return (
    <div className="flex shrink-0 items-start gap-2 rounded-[8px] border border-line/60 bg-surface/70 px-2 py-1.5 dark:bg-white/[0.03]">
      <span
        className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full breathing-dot"
        style={{ background: color }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-flex h-[16px] shrink-0 items-center rounded-[4px] px-1 text-[9px] font-medium"
            style={{
              color,
              background: `color-mix(in oklab, ${color} 12%, transparent)`,
            }}
          >
            {t(
              row.phase === "prefill"
                ? "overview.phasePrefill"
                : "overview.phaseDecode",
            )}
          </span>
          <span className="truncate text-[11.5px] font-medium text-ink">
            {displayModel(row.model)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px]">
          <span className="num truncate text-ink3">
            {t("overview.generated", { tokens: tokens(row.tokens) })}
          </span>
          <span
            className={cx(
              "num shrink-0 font-semibold",
              animatedSpeed ? "text-ink2" : "text-ink3/60",
            )}
          >
            {animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—"}
          </span>
        </div>
      </div>
    </div>
  );
}
