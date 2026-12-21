// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTranslation } from "react-i18next";

import { api, errorMessage } from "../lib/api";
import { cx } from "../lib/format";
import { useAnimatedNumber } from "../lib/overviewMetrics";
import { useApp } from "../store";
import type { EngineView, PageId } from "../lib/types";
import { applyAccent } from "../lib/accent";
import type { IconName } from "./Icon";
import { Icon } from "./Icon";
import { AppMark, Button, Spinner } from "./ui";

export function Topbar() {
  const { t } = useTranslation();
  // 只订阅真正参与顶栏状态的对象；日志和下载进度不再带动顶栏重渲染。
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);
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
        'button, a, input, select, textarea, [role="button"], [role="tab"], .no-drag',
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
        toast("info", t("common.engineStarting", { name: powerTarget.name }));
      } else {
        const activeTarget = running ?? starting;
        if (!activeTarget) return;
        await api.stopEngine(activeTarget.id);
        toast("success", t("common.engineStopped", { name: activeTarget.name }));
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const showRate = Boolean(running ?? starting);

  return (
    <>
      <header
        onMouseDown={handleHeaderMouseDown}
        className={cx(
          "app-topbar flex h-[52px] shrink-0 items-center gap-3 pr-4",
          // 非全屏时给红绿灯留出左上角；页名由各页自己画，顶栏不再重复。
          fullscreen ? "pl-6" : "pl-[84px]",
        )}
      >
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <div className="topbar-cluster flex h-[32px] shrink-0 items-center rounded-full p-[3px]">
            {/* 状态点只在运行/启动中/异常时出现：停止与未安装时 ▶ 图标已经
                说明状态，一枚灰色静态点只是多余装饰。 */}
            {statusPhase === "running" ||
            statusPhase === "starting" ||
            statusPhase === "failed" ? (
              <span
                aria-hidden="true"
                className={cx(
                  "ml-2.5 shrink-0 rounded-full",
                  showRate ? "mr-1.5 h-1.5 w-1.5" : "mr-0.5 h-1.5 w-1.5",
                  statusPhase === "running"
                    ? "bg-good breathing-dot"
                    : statusPhase === "starting"
                      ? "bg-warn breathing-dot"
                      : "bg-bad",
                )}
              />
            ) : null}
            <RateReadout tps={readoutTps} show={showRate} />
            {showRate ? (
              <span
                aria-hidden="true"
                className="mx-1 h-3.5 w-px shrink-0 bg-line-strong/60"
              />
            ) : null}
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

/// 顶栏右侧的页面切换：概览、对话、设置同属一组，样式完全一致。选中指示
/// 是一枚在按钮下方滑动的暖色药丸（测量按钮实际位置后 transform 平移），
/// 切换页面时指示块带着弹簧缓动滑过去，而不是原地换底色。
function PageSwitch({
  page,
  onChange,
}: {
  page: PageId;
  onChange: (page: PageId) => void;
}) {
  const { t } = useTranslation();
  const options: Array<{ id: PageId; label: string; icon: IconName; title?: string }> = [
    { id: "overview", label: t("common.overview"), icon: "overview" },
    { id: "chat", label: t("common.chat"), icon: "chat" },
    {
      id: "settings",
      label: t("common.settings"),
      icon: "settings",
      title: t("common.settingsTooltip"),
    },
  ];
  const groupRef = useRef<HTMLDivElement | null>(null);
  const buttonsRef = useRef<Partial<Record<PageId, HTMLButtonElement | null>>>({});
  const [thumb, setThumb] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const group = groupRef.current;
      const button = buttonsRef.current[page];
      if (!group || !button) return;
      const groupBox = group.getBoundingClientRect();
      const buttonBox = button.getBoundingClientRect();
      setThumb({
        x: buttonBox.left - groupBox.left,
        y: buttonBox.top - groupBox.top,
        w: buttonBox.width,
        h: buttonBox.height,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (groupRef.current) observer.observe(groupRef.current);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [page, t]);

  return (
    <div
      ref={groupRef}
      role="tablist"
      aria-label={t("common.pageSwitch")}
      className="topbar-cluster page-switch relative flex h-[32px] shrink-0 items-center rounded-full p-[3px]"
    >
      {thumb ? (
        <span
          aria-hidden="true"
          className="page-switch-thumb absolute left-0 top-0 rounded-full"
          style={{
            width: thumb.w,
            height: thumb.h,
            transform: `translate(${thumb.x}px, ${thumb.y}px)`,
          }}
        />
      ) : null}
      {options.map((option) => {
        const active = page === option.id;
        return (
          <button
            key={option.id}
            ref={(node) => {
              buttonsRef.current[option.id] = node;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            data-icon={option.id}
            data-active={active ? "true" : "false"}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={cx(
              "page-tab relative z-10 flex h-[26px] items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium transition-colors duration-[250ms]",
              active ? "text-ink" : "text-ink3 hover:text-ink2",
            )}
          >
            <Icon
              name={option.icon}
              size={12.5}
              className={cx(
                "page-tab-icon shrink-0 transition-colors duration-[250ms]",
                active ? "text-accent" : "opacity-75",
              )}
            />
            {option.label}
          </button>
        );
      })}
    </div>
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
        {/* 入场只播一次，不跟着每个数值走：读数每秒都在变，key 绑数值会让
            它每次变化都从 opacity 0 淡入一遍，整块看起来一直在闪。 */}
        <span
          className={cx(
            "num w-[39px] shrink-0 text-right text-[12.5px] font-semibold tabular-nums",
            tps ? "animate-rate-in text-ink" : "text-ink3",
          )}
        >
          {text}
        </span>
        <span className="text-[10.5px] text-ink3">tok/s</span>
      </div>
    </div>
  );
}

/// 顶栏的引擎开关：图标直接就是动作——运行中是停止，停止时是启动，异常是
/// 重启，启动中显示转圈。悬浮时按钮向左延展出当前引擎名，不再弹浮层：是哪台
/// 引擎、能不能点，已经由名字和图标说清楚了，多一层卡片只会挡视线。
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
  const tone =
    phase === "starting"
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
      <span className="grid h-[26px] w-[26px] shrink-0 place-items-center">
        {phase === "starting" ? (
          <Spinner size={12} />
        ) : (
          <Icon name={actionIcon} size={11.5} strokeWidth={1.9} />
        )}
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

/// WKWebView 会把 backdrop-filter 的结果缓成瓦片：切换 Space / 显示器后回到
/// 窗口，第一帧可能拼出旧瓦片（中间撕裂），等下一次重绘才恢复。回到前台时
/// 把遮罩模糊半径微调一次，强制重建 backdrop 图层，省掉那段修复期。只在有
/// 全屏遮罩时动作，平时切窗口没有额外开销。
export function GlassRepaintSync() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  useEffect(() => {
    let cancelled = false;
    let followup = 0;
    let last = Number.NEGATIVE_INFINITY;

    const repaint = () => {
      if (cancelled) return;
      if (!document.querySelector(".glass-scrim, .glass-scrim-soft")) return;
      const root = document.documentElement;
      root.classList.add("glass-repaint");
      // 逼一次样式计算，确保新半径进入本帧提交。
      void root.offsetWidth;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => root.classList.remove("glass-repaint"));
      });
    };

    const schedule = () => {
      if (cancelled) return;
      // 回焦 / 结束遮挡 / scale 变化经常同时到达，合并成一次。
      if (performance.now() - last < 120) return;
      last = performance.now();
      repaint();
      // 第一帧仍可能拿到窗口服务器缓存的旧画面，补一次。
      window.clearTimeout(followup);
      followup = window.setTimeout(repaint, 240);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", schedule);

    const unlisten: Array<Promise<() => void>> = [];
    if (isTauri) {
      const appWindow = getCurrentWindow();
      unlisten.push(
        appWindow.onFocusChanged(({ payload }) => {
          if (payload) schedule();
        }),
      );
      unlisten.push(appWindow.onResized(schedule));
      unlisten.push(appWindow.onMoved(schedule));
      unlisten.push(appWindow.onScaleChanged(schedule));
    }

    return () => {
      cancelled = true;
      window.clearTimeout(followup);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", schedule);
      for (const pending of unlisten) {
        void pending.then((off) => off()).catch(() => undefined);
      }
    };
  }, [isTauri]);

  return null;
}

export function ThemeSync() {
  const appearance = useApp((state) => state.snapshot?.settings.appearance ?? "system");
  const preset = useApp((state) => state.snapshot?.settings.accentPreset ?? "iconOrange");
  const seed = useApp((state) => state.snapshot?.settings.accentSeed ?? null);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark =
        appearance === "dark" || (appearance === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
      applyAccent(preset, seed, dark);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance, preset, seed]);
  return null;
}

export function BootScreen() {
  const { t } = useTranslation();
  const fatal = useApp((state) => state.fatal);
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas text-ink animate-fade-in">
      <div className="relative flex h-14 w-14 items-center justify-center">
        <AppMark size={54} className="animate-float-slow relative" />
      </div>
      {fatal ? (
        <div className="max-w-[460px] text-center animate-fade-up">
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
      ) : (
        <div className="flex items-center gap-2 text-[12.5px] text-ink3 animate-fade-up">
          <Spinner size={13} />
          {t("common.bootLoading")}
        </div>
      )}
    </div>
  );
}

export { ToastHost } from "./ToastHost";

export function useOpenPath() {
  return async (path: string) => {
    try {
      await api.openPath(path);
    } catch (error) {
      useApp.getState().toast("error", errorMessage(error));
    }
  };
}
