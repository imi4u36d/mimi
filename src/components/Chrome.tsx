// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTranslation } from "react-i18next";

import {
  Button,
  cx,
  Icon,
  Reveal,
  Segmented,
  Spinner,
  springs,
  useTheme,
} from "midou-ui";
import { toast } from "../lib/toast";

import { api, errorMessage } from "../lib/api";
import { applyCustomAccent, clearCustomAccent } from "../lib/accent";
import { useAnimatedNumber } from "../lib/overviewMetrics";
import { useApp } from "../store";
import type { EngineView, PageId } from "../lib/types";
import { AppMark } from "./Brand";

export function Topbar() {
  const { t } = useTranslation();
  // 只订阅真正参与顶栏状态的对象；日志和下载进度不再带动顶栏重渲染。
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const historyOpen = useApp((state) => state.historyOpen);
  const setHistoryOpen = useApp((state) => state.setHistoryOpen);
  const startNewChat = useApp((state) => state.startNewChat);
  // 只订阅原始拼接值：流式分片不再逐帧带动顶栏重渲染（与对话页同口径）。
  const streamingKey = useApp((state) =>
    Object.values(state.streaming)
      .map((stream) => stream.threadId)
      .sort()
      .join("\0"),
  );
  const backgroundCount = streamingKey ? streamingKey.split("\0").length : 0;
  // 对话标题只订阅字符串：会话标题变化才带动顶栏重渲染。
  const threadTitle = useApp((state) => {
    const chat = state.snapshot?.chat;
    const activeThreadId = chat?.activeThreadId;
    return chat?.threads.find((thread) => thread.id === activeThreadId)?.title?.trim() ?? "";
  });
  const selectedEngine = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const liveDecodeRate = useApp((state) => state.liveDecodeRate);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const fullscreen = fullscreenMode !== "none";
  const lastFocusedAtRef = useRef<number>(
    typeof document !== "undefined" && document.hasFocus()
      ? -1000
      : Number.POSITIVE_INFINITY,
  );

  useEffect(() => {
    const onFocus = () => {
      lastFocusedAtRef.current = performance.now();
    };
    const onBlur = () => {
      lastFocusedAtRef.current = Number.POSITIVE_INFINITY;
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    let unlisten: Promise<() => void> | null = null;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
        if (payload) onFocus();
        else onBlur();
      });
    }
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      void unlisten?.then((off) => off()).catch(() => undefined);
    };
  }, []);

  const handleHeaderMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (fullscreen || event.button !== 0) return;
    if (!("__TAURI_INTERNALS__" in window)) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, select, textarea, [role="button"], [role="tab"]',
      )
    ) {
      return;
    }
    if (
      !document.hasFocus() ||
      performance.now() - lastFocusedAtRef.current < 140
    ) {
      return;
    }
    if (event.detail === 2) {
      void getCurrentWindow().toggleMaximize();
      return;
    }
    if (event.detail === 1) {
      event.preventDefault();
      void getCurrentWindow().startDragging();
    }
  };

  const running = engines.find((engine) => engine.runtime.state === "ready");
  const starting = engines.find(
    (engine) =>
      engine.runtime.state === "starting" || engine.runtime.state === "loading",
  );

  // 顶栏与概览解码大卡共用 store 的稳定读数：每秒一拍（EMA 平滑 + 断流
  // 保持），顶栏再套与大卡相同的 280ms 补间——两处的数字与节奏始终同步。
  const readoutTps = useAnimatedNumber(
    liveDecodeRate.isLive ? liveDecodeRate.value : null,
    280,
  );

  // 模型运行状态按钮：运行中显示「运行中」，悬浮变为「停止」；未运行时悬浮可快速启动。
  const powerTarget =
    running ??
    starting ??
    engines.find((engine) => engine.id === selectedEngine) ??
    engines.find((engine) => engine.active) ??
    engines.find((engine) => engine.installed) ??
    null;

  const statusPhase: "running" | "starting" | "failed" | "stopped" | "none" =
    switchingModel || starting
      ? "starting"
      : running
        ? "running"
        : powerTarget &&
            (powerTarget.runtime.state === "failed" ||
              powerTarget.runtime.state === "unreachable")
          ? "failed"
          : powerTarget
            ? "stopped"
            : "none";

  // 引擎属于设置页的「引擎」分区；没有可操作的引擎时直接把用户送到那里。
  const openEngines = () => openSettingsSection("engines");

  const togglePower = async () => {
    if (!powerTarget) {
      openEngines();
      return;
    }
    try {
      if (statusPhase === "stopped" || statusPhase === "failed") {
        const model =
          (selectedEngine === powerTarget.id ? selectedModel : null) ??
          powerTarget.lastModel ??
          powerTarget.runtime.model ??
          null;
        await api.startEngine(powerTarget.id, model);
        toast.info(t("common.engineStarting", { name: powerTarget.name }));
      } else {
        const activeTarget = running ?? starting;
        if (!activeTarget) return;
        await api.stopEngine(activeTarget.id);
        toast.success(t("common.engineStopped", { name: activeTarget.name }));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const showRate = Boolean(running ?? starting);

  return (
    <>
      <header
        onMouseDown={handleHeaderMouseDown}
        className={cx(
          // 库 Toolbar 的玻璃质感口径：canvas 80% + backdrop 模糊，描边 --line。
          "flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-[color-mix(in_oklab,var(--canvas)_80%,transparent)] pr-4 backdrop-blur-lg",
          // 给红绿灯留出左上角；全屏也不回收占位：红绿灯是悬浮显现的系统
          // 控件，回收成 pl-6 会盖住顶栏左簇。页名由各页自己画，顶栏不再重复。
          "pl-[84px]",
        )}
      >
        {/* 对话页专属左簇：折叠/展开与新建对话，落在红绿灯右侧。收起态的
            悬浮双键触发器与侧栏页头重复按钮都已退役，控制源只剩这里。
            切页时整簇淡入淡出而不是瞬挂瞬没：AP 常驻、条件写在它内部，exit
            才不会被父级条件渲染连 AP 一起卸载掉。右簇是 ml-auto，左簇在位与
            否都不改变它的位置，所以只动 opacity/位移，不收宽度（不收也不会
            挤压右簇，无需借 grid 0fr/1fr 那套技巧）。 */}
        <AnimatePresence initial={false}>
          {page === "chat" ? (
            <motion.div
              key="chat-cluster"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -6 }}
              transition={springs.gentle}
              className="flex min-w-0 flex-1 items-center gap-0.5"
            >
              <span className="relative inline-flex">
                <Button
                  variant="ghost"
                  size="iconSm"
                  icon="clock"
                  active={historyOpen}
                  aria-label={
                    historyOpen
                      ? t("chat.collapseHistory")
                      : t("chat.expandHistory")
                  }
                  aria-pressed={historyOpen}
                  onClick={() => setHistoryOpen(!historyOpen)}
                />
                {/* 后台推理流小圆点：启停由后台流驱动、可能在窗口隐藏时发生，
                    入场只位移不动 opacity、无 exit；内部脉冲环只在挂载后生效。 */}
                {backgroundCount > 0 ? (
                  <motion.span
                    key="bg-badge"
                    initial={{ y: 4 }}
                    animate={{ y: 0 }}
                    transition={springs.snappy}
                    aria-hidden="true"
                    className="pointer-events-none absolute right-[2px] top-[2px] z-10 flex h-[8px] w-[8px] rounded-full bg-accent-fill ring-[1.5px] ring-surface"
                  >
                    <span className="animate-pulse-ring absolute inset-0 rounded-full bg-accent-fill/65" />
                  </motion.span>
                ) : null}
              </span>
              <Button
                variant="ghost"
                size="iconSm"
                icon="compose"
                aria-label={t("chat.newChatAction")}
                onClick={() => {
                  setHistoryOpen(false);
                  void startNewChat();
                }}
              />
              {/* 对话标题紧跟新建按钮：超长截断，宽度由左簇与右簇之间的剩余
                  空间决定。标题的有无由后端自动命名推送驱动（可能在窗口
                  隐藏时到达），入场只位移、无 exit；标题文字本身变化（换
                  会话、改名）key 不变，原地更新不重播动画。 */}
              {threadTitle ? (
                <motion.span
                  key="thread-title"
                  initial={{ x: -4 }}
                  animate={{ x: 0 }}
                  transition={springs.snappy}
                  className="ml-2 min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-ink"
                >
                  {threadTitle}
                </motion.span>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div className="ml-auto flex shrink-0 items-center gap-3">
          <div className="flex h-[32px] shrink-0 items-center rounded-full p-[3px]">
            {/* 状态不再单独占一枚点：颜色信号并入右侧启停按钮的图标色
                （见 StatusGlyph），簇里只剩读数与按钮。 */}
            <RateReadout tps={readoutTps} show={showRate} />
            {/* 分隔线跟读数同节奏收放：常驻挂载只切宽度/外边距，透明度恒定
                ——showRate 由轮询驱动，opacity 过渡会在窗口隐藏时冻结在
                首帧；360ms + ease-spring 与 RateReadout 对齐。 */}
            <span
              aria-hidden="true"
              className={cx(
                "h-3.5 shrink-0 bg-line-strong/60 transition-[width,margin] duration-[360ms] ease-[var(--ease-spring)]",
                showRate ? "mx-1 w-px" : "mx-0 w-0",
              )}
            />
            <StatusGlyph
              phase={statusPhase}
              running={running}
              starting={starting}
              target={powerTarget}
              switching={switchingModel}
              onToggle={() => void togglePower()}
              onOpenEngines={openEngines}
            />
          </div>

          <PageSwitch page={page} onChange={setPage} />
        </div>
      </header>
    </>
  );
}

/// 顶栏右侧的页面切换：概览、对话、设置同属一组。选中指示交给库的
/// Segmented（共享元素弹簧药丸），切换页面时指示块带着弹簧缓动滑过去；
/// 按钮自带 role="tab"，顶栏的拖拽手势排除规则仍然生效。
function PageSwitch({
  page,
  onChange,
}: {
  page: PageId;
  onChange: (page: PageId) => void;
}) {
  const { t } = useTranslation();
  // 设置-对话里可以隐藏对话页：顶栏不再给入口，其余两页位置不变。
  const hideChat = useApp((state) => state.snapshot?.settings?.hideChatPage ?? false);
  return (
    <Segmented
      value={page}
      onChange={onChange}
      size="sm"
      className="shrink-0"
      options={[
        { value: "overview", label: t("common.overview"), icon: "overview" },
        ...(hideChat
          ? []
          : [{ value: "chat" as const, label: t("common.chat"), icon: "chat" as const }]),
        { value: "settings", label: t("common.settings"), icon: "settings" },
      ]}
    />
  );
}

/// 顶栏的实时解码速度。不是一枚按钮：没有底色、没有描边，只有一枚等宽数字，
/// 读起来像状态读数而不是可点的控件。数字前的闪电图标已去掉：`tok/s` 单位
/// 已经说明读数是什么，只剩图标在空闲读数 0.0 旁边额外占位。
///
/// `show` 跟着引擎运行状态走，不是跟着有没有在出 token 走：引擎起来了读数就
/// 常驻，空闲时显示 0.0。之前它是「有流量才出现、停发就整块塌成 0px」，于
/// 是引擎开着但没人说话时，页名会跟着读数一下一下地横跳。
///
/// 槽宽固定，不跟着位数走：`9.8` 和 `128.4` 之前差 15px，右侧的引擎状态符号
/// 就跟着左右挪。数字位固定 5 字符宽（`999.9`）并右对齐，所以读数变化时只
/// 有数字自己在动。
function RateReadout({ tps, show }: { tps: number | null; show: boolean }) {
  const { t } = useTranslation();
  // 12.5px 等宽数字每字符约 7.75px，5 字符约 39px；`tok/s` 约 26px。
  const text = (tps ?? 0).toFixed(1);
  const width = 39 + 6 + 26 + 2;
  return (
    <div
      className={cx(
        "h-[26px] shrink-0 transition-[width,opacity] duration-[360ms] ease-[var(--ease-spring)]",
        !show && "pointer-events-none opacity-0",
      )}
      style={{ width: show ? width : 0 }}
      aria-hidden={!show}
    >
      <div
        className="flex h-[26px] items-center gap-1.5 overflow-hidden whitespace-nowrap"
        title={t("common.decodeRate")}
      >
        {/* 入场只播一次，不跟着每个数值走：key 绑显隐而不是数值，读数每秒
            都在变也不会重新淡入，整块看起来不会一直在闪。 */}
        <motion.span
          key={show ? "on" : "off"}
          initial={{ opacity: 0, y: 3, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={springs.snappy}
          className={cx(
            "num w-[39px] shrink-0 text-right text-[12.5px] font-semibold tabular-nums",
            tps ? "text-ink" : "text-ink3",
          )}
        >
          {text}
        </motion.span>
        <span className="text-[10.5px] text-ink3">tok/s</span>
      </div>
    </div>
  );
}

/// 顶栏的引擎开关：图标直接就是动作——运行中是停止，停止时是启动，异常是
/// 重启，启动中显示转圈；图标颜色同时是状态灯（运行绿、启动中黄、异常红、
/// 停止中性），原先独立的顶栏状态点已并入这里。悬浮时按钮向左延展出当前
/// 引擎名，不再弹浮层：是哪台引擎、能不能点，已经由名字和图标说清楚了，
/// 多一层卡片只会挡视线。
function StatusGlyph({
  phase,
  running,
  starting,
  target,
  switching,
  onToggle,
  onOpenEngines,
}: {
  phase: "running" | "starting" | "failed" | "stopped" | "none";
  running: EngineView | undefined;
  starting: EngineView | undefined;
  target: EngineView | null;
  switching: { engineId: string; model: string } | null;
  onToggle: () => void;
  onOpenEngines: () => void;
}) {
  const { t } = useTranslation();
  // 截图工具不会真的把指针停在元素上，悬浮态只能由验证页固定住再看。
  const forced = (window as unknown as { __forceStatusHover?: boolean })
    .__forceStatusHover === true;
  const [hover, setHover] = useState(forced);

  const engine = running ?? starting ?? target;
  const name = engine?.name ?? t("common.noEngineInstalled");
  const stateText =
    phase === "running"
      ? t("common.stateRunning")
      : phase === "starting"
        ? starting?.runtime.phase ?? (switching ? t("common.switching") : t("common.stateStarting"))
        : phase === "failed"
          ? t("common.stateFailed")
          : phase === "stopped"
            ? t("common.stateStopped")
            : t("common.notInstalled");
  const actionText =
    phase === "running" || phase === "starting"
      ? t("common.stop")
      : phase === "failed"
        ? t("common.restart")
        : phase === "stopped"
          ? t("common.start")
          : t("common.goInstall");
  const actionIcon: "stop" | "refresh" | "play" =
    phase === "running" || phase === "starting"
      ? "stop"
      : phase === "failed"
        ? "refresh"
        : "play";
  // 图标颜色即状态灯：运行绿、启动中黄、异常红、停止/未安装中性。
  const tone =
    phase === "running"
      ? "text-good"
      : phase === "starting"
        ? "text-warn"
        : phase === "failed"
          ? "text-bad"
          : "text-ink2";

  const act = () => {
    if (phase === "none") onOpenEngines();
    else onToggle();
  };

  const hoverTone =
    phase === "running" || phase === "starting"
      ? "hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad"
      : phase === "stopped" || phase === "failed"
        ? "hover:bg-[color-mix(in_oklab,var(--good)_12%,transparent)] hover:text-good"
        : "hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink";

  return (
    <button
      type="button"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      onClick={act}
      aria-label={t("common.statusAria", { name, state: stateText, action: actionText })}
      title={t("common.statusTitle", { name, state: stateText, action: actionText })}
      className={cx(
        "flex h-[26px] shrink-0 items-center rounded-full transition-colors duration-[250ms] ease-[var(--ease-spring)] outline-none focus-visible:ring-2 focus-visible:ring-accent/25",
        hoverTone,
        tone,
      )}
    >
      {/* 名字在图标左边展开，按钮因此向左生长，图标本身位置不变。
          用 grid 的 0fr/1fr 过渡而不是 max-width：展开时长按名字实际宽度
          均匀走完，不会因为 max-width 远大于实际宽度而前几帧就冲到位。 */}
      <span
        className={cx(
          "grid items-center overflow-hidden whitespace-nowrap text-[11.5px] font-medium transition-[grid-template-columns,opacity,padding] duration-500 ease-[cubic-bezier(0.4,0,0.2,1)]",
          hover
            ? "grid-cols-[1fr] pl-2 pr-0.5 opacity-100"
            : "grid-cols-[0fr] px-0 opacity-0",
        )}
      >
        <span className="min-w-0 overflow-hidden">{name}</span>
      </span>
      {/* 中央图标随 phase 以 keyed 重挂载切换：phase 来自 snapshot 轮询，
          可能在窗口隐藏时切换，入场只位移、无 opacity、无 exit，旧图标
          即时卸载。key 把 starting 单独标成 spinner：running 与 starting
          的 actionIcon 同为 stop，不另设 key 就换不出动画。 */}
      <span className="relative grid h-[26px] w-[26px] shrink-0 place-items-center">
        <motion.span
          key={phase === "starting" ? "spinner" : actionIcon}
          initial={{ y: 4 }}
          animate={{ y: 0 }}
          transition={springs.snappy}
          className="absolute inset-0 grid place-items-center"
        >
          {phase === "starting" ? (
            <Spinner size={12} />
          ) : (
            <Icon name={actionIcon} size={11.5} />
          )}
        </motion.span>
      </span>
    </button>
  );
}

/// 同步窗口全屏状态。系统原生全屏（绿灯、⌃⌘F）不经过应用事件，只能靠窗口
/// 尺寸与焦点变化回查后端查询；这里在每拍前后各补一次，覆盖动画窗口期。
export function FullscreenSync() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const setFullscreenMode = useApp((state) => state.setFullscreenMode);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    const timers: number[] = [];
    const appWindow = getCurrentWindow();

    const sync = async () => {
      try {
        const next = await api.fullscreenMode();
        if (!cancelled) setFullscreenMode(next);
      } catch {
        // Ignore transient query errors during window teardown.
      }
    };

    const scheduleSync = () => {
      if (cancelled) return;
      void sync();
      for (const timer of timers) window.clearTimeout(timer);
      timers.length = 0;
      timers.push(
        window.setTimeout(() => void sync(), 180),
        window.setTimeout(() => void sync(), 550),
      );
    };

    void sync();
    const unlistenResize = appWindow.onResized(scheduleSync);
    const unlistenFocus = appWindow.onFocusChanged(scheduleSync);
    window.addEventListener("resize", scheduleSync);

    return () => {
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
      window.removeEventListener("resize", scheduleSync);
      void unlistenResize.then((unlisten) => unlisten()).catch(() => undefined);
      void unlistenFocus.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, [isTauri, setFullscreenMode]);

  return null;
}

/// .dark / data-accent / .reduce-motion 由 MidouProvider 负责；这里只管
/// 「自定义品牌色」的内联覆盖通道：选中自定义 seed 时按 seed 派生并覆盖
/// 根节点的 accent 变量（midou-ui 的派生色全部是 --accent / --accent-fill 的
/// color-mix，整条派生链自动重算）；切回预设色时清掉覆盖。
export function AccentSync() {
  const accentPreset = useApp(
    (state) => state.snapshot?.settings.accentPreset ?? "ember",
  );
  const accentSeed = useApp((state) => state.snapshot?.settings.accentSeed ?? null);
  const { resolvedMode } = useTheme();
  useEffect(() => {
    if (accentPreset === "custom" && typeof accentSeed === "number") {
      applyCustomAccent(accentSeed, resolvedMode === "dark");
      return;
    }
    clearCustomAccent();
  }, [accentPreset, accentSeed, resolvedMode]);
  return null;
}

export function BootScreen() {
  const { t } = useTranslation();
  const fatal = useApp((state) => state.fatal);
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas text-ink select-none antialiased">
      <Reveal>
        <div className="relative flex h-14 w-14 items-center justify-center">
          <motion.span
            animate={{ y: [0, -4, 0] }}
            transition={{ duration: 3.8, repeat: Infinity, ease: "easeInOut" }}
            className="relative inline-flex"
          >
            <AppMark size={54} />
          </motion.span>
        </div>
      </Reveal>
      {fatal ? (
        <Reveal delay={0.12}>
          <div className="max-w-[460px] text-center">
            <div className="text-[14px] font-semibold">{t("common.bootFatal")}</div>
            <p className="mt-1.5 text-[12.5px] leading-5 text-ink3">{fatal}</p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-4"
              onClick={() => window.location.reload()}
            >
              {t("common.retry")}
            </Button>
          </div>
        </Reveal>
      ) : (
        <Reveal delay={0.12}>
          <div className="flex items-center gap-2 text-[12.5px] text-ink3">
            <Spinner size={13} />
            {t("common.bootLoading")}
          </div>
        </Reveal>
      )}
    </div>
  );
}

export function useOpenPath() {
  return async (path: string) => {
    try {
      await api.openPath(path);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
}
