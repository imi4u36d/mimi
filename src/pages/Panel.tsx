// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTranslation } from "react-i18next";

import { EngineMark } from "../components/Brand";
import {
  copyText,
  easings,
  GlowFrame,
  Icon,
  Spinner,
  type Tone,
} from "midou-ui";
import { toast } from "../lib/toast";
import {
  TrayActionButton,
  TrayActionGrid,
  TrayHeader,
  TrayMetricTile,
  TraySessionList,
  TraySessionRow,
  TrayTrendCard,
} from "../components/PanelTrayParts";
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
import { buildActiveRows, type ActiveRow } from "./Overview";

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

function runtimeStatusTone(
  state: EngineView["runtime"]["state"] | undefined,
): Tone {
  switch (state) {
    case "ready":
      return "good";
    case "starting":
    case "loading":
      return "warn";
    case "unreachable":
    case "failed":
      return "bad";
    default:
      return "neutral";
  }
}

function hidePanel() {
  try {
    // 关闭而非隐藏：隐藏的浮窗仍会保留一份 WebContent 进程，关闭后由托盘
    // 下次展开时按需重建。close 会经过 Rust 拦截并恢复窗口类后销毁。
    void getCurrentWindow().close().catch(() => undefined);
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

  const handleStopRequest = async (id: string) => {
    try {
      if (await api.cancelRequest(id)) {
        toast.info(t("overview.requestStopped"));
      }
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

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

  const ceiling = runtime?.contextWindow ?? null;
  const ctxShare =
    ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;
  const ctxPercent = ceiling ? `${Math.round(ctxShare * 100)}%` : "—";

  const engineMemoryBytes = running ? (runtime?.memoryBytes ?? null) : null;
  const totalMem =
    systemMemory?.totalBytes || snapshot?.hardware.memoryBytes || 0;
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

  const statusTone = runtimeStatusTone(runtime?.state);
  const statusText = engine
    ? stateLabel(runtime?.state ?? "stopped")
    : t("common.noEngineInstalled");
  const isPulsing = runtime?.state === "starting" || runtime?.state === "loading";

  return (
    <div className="flex h-screen flex-col overflow-hidden p-2 text-ink select-none antialiased">
      <AnimatePresence mode="wait" initial={false}>
        {!snapshot ? (
          <motion.div
            key="panel-loading"
            // 面板窗口启动即不可见（visible: false）：snapshot 到达时 panel-body
            // 在隐藏窗口里挂载入场，WKWebView 会把透明度动画冻结在首帧
            //（harness 实证），改位移入场。
            initial={{ y: 4 }}
            animate={{ y: 0 }}
            transition={{ duration: 0.18, ease: easings.out }}
            className="surface-card flex flex-1 flex-col items-center justify-center gap-2 rounded-card px-4 text-[12px] text-ink3"
          >
            {fatal ? (
              <p className="text-center leading-5 text-bad">{fatal}</p>
            ) : (
              <>
                <Spinner size={13} />
                {t("panel.loading")}
              </>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="panel-body"
            initial={{ y: 4 }}
            animate={{ y: 0 }}
            transition={{ duration: 0.22, ease: easings.out }}
            className="flex min-h-0 flex-1 flex-col"
          >
    <GlowFrame
      active={running}
      radius={16}
      className="flex min-h-0 flex-1 flex-col"
      // 卡片固定为窗口高度、不滚动：会话列表之外的区块全部 shrink-0，
      // 剩余高度全部让给活跃会话列表（列表内部滚动）。
      innerClassName="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden bg-surface p-2.5 shadow-[var(--shadow-card)]"
    >
        {/* 顶部：引擎徽标 + 状态点 + 滚动模型名 */}
        <header className="flex shrink-0 flex-col gap-2">
          <TrayHeader
            brand={
              engine ? (
                <EngineMark
                  engine={engine.id}
                  accent={engine.accent}
                  size={24}
                  className="rounded-[7px]"
                />
              ) : (
                <Icon name="chip" size={20} className="text-ink3" />
              )
            }
            title={engine?.name ?? t("common.noEngineInstalled")}
            status={statusText}
            statusTone={statusTone}
            pulse={isPulsing}
            subtitle={model ? displayModel(model) : undefined}
          />

          <TrayActionGrid cols={2} className="gap-1">
            <TrayActionButton
              icon="external"
              label={t("panel.showMain")}
              variant="accent"
              onClick={handleShowMain}
            />
            <TrayActionButton
              icon={powerOn ? "stop" : "play"}
              label={powerOn ? t("panel.stopEngine") : t("panel.startEngine")}
              variant={powerOn ? "default" : "accent"}
              loading={powerBusy}
              disabled={!engine}
              onClick={() => void handlePower()}
            />
            <TrayActionButton
              icon={copied ? "check" : "copy"}
              label={copied ? t("common.copied") : t("panel.copyGateway")}
              active={copied}
              onClick={() => void handleCopyGateway()}
            />
            <TrayActionButton
              icon="power"
              label={t("panel.quit")}
              variant="danger"
              onClick={handleQuit}
            />
          </TrayActionGrid>

          <AnimatePresence initial={false}>
            {actionError ? (
              <motion.div
                key="action-error"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: easings.smooth }}
                className="truncate text-[10.5px] leading-4 text-bad"
                title={actionError}
              >
                {actionError}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </header>

        {/* 解码速率：独占一行，流体面积波 */}
        <TrayTrendCard
          compact
          height={28}
          icon="pulse"
          title={t("overview.decodeRate")}
          badge={decode.isLive ? t("overview.live") : undefined}
          live={decode.isLive}
          value={animatedDecode ? rate(animatedDecode) : "—"}
          valueMuted={!animatedDecode}
          unit={animatedDecode ? "tok/s" : undefined}
          data={contiguousRateSeries(live.samples)}
          className="shrink-0"
        />

        {/* 预填速率 / 上下文 / 内存 / KV 缓存：2×2 紧凑磁贴 */}
        <div className="grid shrink-0 grid-cols-2 gap-1">
          <TrayMetricTile
            compact
            icon="bolt"
            title={t("overview.prefillRate")}
            badge={prefill.isLive ? t("overview.live") : undefined}
            live={prefill.isLive}
            value={animatedPrefill ? rate(animatedPrefill) : "—"}
            valueMuted={!animatedPrefill}
            unit={animatedPrefill ? "tok/s" : undefined}
            detail={
              prefill.pendingTokens > 0
                ? t("overview.pendingTokens", {
                    count: tokens(prefill.pendingTokens),
                  })
                : undefined
            }
            sparkline={{
              data: contiguousRateSeries(prefillSeries),
              live: prefill.isLive,
              height: 22,
            }}
          />
          <TrayMetricTile
            compact
            icon="book"
            title={t("overview.contextUsage")}
            value={
              contextUsed > 0
                ? tokens(contextUsed)
                : ceiling
                  ? "0"
                  : "—"
            }
            valueMuted={!ceiling && contextUsed <= 0}
            detail={
              ceiling
                ? `/ ${tokensShort(ceiling)}`
                : contextUsed > 0
                  ? "tokens"
                  : t("overview.unoccupied")
            }
            ring={{
              value: ceiling ? ctxShare * 100 : 0,
              tone: "auto",
              label: ctxPercent,
              muted: !ceiling,
            }}
          />
          <TrayMetricTile
            compact
            icon="chip"
            title={t("overview.memoryUsage")}
            value={systemMemory ? memory(systemMemory.usedBytes) : "—"}
            valueMuted={!systemMemory}
            detail={
              running && engineMemoryBytes
                ? t("overview.engineMemoryUsage", {
                    value: memory(engineMemoryBytes),
                  })
                : totalMem > 0
                  ? `/ ${gb(totalMem)}`
                  : t("overview.unoccupied")
            }
            ring={{
              value: memoryFraction * 100,
              tone: "auto",
              label: memoryPercent,
              muted: !(systemMemory && totalMem > 0),
            }}
          />
          <TrayMetricTile
            compact
            icon="spark"
            title={t("overview.kvCache")}
            value={kvPercent}
            valueMuted={kvRate === null}
            detail={
              cacheHitInfo.source === "engine"
                ? t("overview.kvEngineLive")
                : cacheHitInfo.source === "recent"
                  ? t("overview.kvRecentAvg")
                  : t("overview.kvNoData")
            }
            ring={{
              value: (kvRate ?? 0) * 100,
              tone: "accent",
              label: kvPercent,
              muted: kvRate === null,
            }}
          />
        </div>

        {/* 活跃会话：占满卡片剩余高度并内部滚动（卡片本身不滚动），
            剩余高度保证至少完整一行。 */}
        <TraySessionList
          fill
          maxVisible={Infinity}
          title={t("overview.activeSessions")}
          countLabel={
            activeRows.length > 0
              ? activeRows.some((row) => row.phase === "queued")
                ? `${t("overview.inProgress", { count: activeRows.length })} · ${t("overview.queuedCount", { count: activeRows.filter((row) => row.phase === "queued").length })}`
                : t("overview.inProgress", { count: activeRows.length })
              : undefined
          }
          statusRight={
            activeRows.length === 0
              ? running
                ? t("overview.standingBy")
                : t("overview.idle")
              : undefined
          }
          emptyIcon="pulse"
          emptyLabel={
            running
              ? t("overview.noActiveRequests")
              : t("overview.engineNotRunning")
          }
        >
          {activeRows.map((row) => (
            <PanelSessionItem
              key={row.id}
              row={row}
              onStop={(id) => void handleStopRequest(id)}
            />
          ))}
        </TraySessionList>
      </GlowFrame>
          </motion.div>
        )}
      </AnimatePresence>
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

function PanelSessionItem({
  row,
  onStop,
}: {
  row: ActiveRow;
  onStop: (id: string) => void;
}) {
  const { t } = useTranslation();
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  const phaseKey =
    row.phase === "prefill"
      ? "overview.phasePrefill"
      : row.phase === "decode"
        ? "overview.phaseDecode"
        : "overview.phaseQueued";
  // A queued row has generated nothing yet; its owed prompt is the useful
  // meta until the engine starts it.
  const metaLeft =
    row.phase === "queued" && row.owedTokens !== null && row.owedTokens > 0
      ? t("overview.queuedOwed", { tokens: tokens(row.owedTokens) })
      : t("overview.generated", { tokens: tokens(row.tokens) });
  return (
    <TraySessionRow
      phase={t(phaseKey)}
      phaseTone={
        row.phase === "prefill"
          ? "info"
          : row.phase === "decode"
            ? "good"
            : "neutral"
      }
      model={displayModel(row.model)}
      metaLeft={metaLeft}
      metaRight={animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—"}
      metaRightMuted={!animatedSpeed}
      onStop={row.cancellable ? () => onStop(row.id) : undefined}
      stopLabel={t("overview.stopRequest")}
    />
  );
}
