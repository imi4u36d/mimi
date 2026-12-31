// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { AnimatePresence, motion } from "motion/react";
import {
  Button,
  Callout,
  Icon,
  IconButton,
  Input,
  MenuDivider,
  MenuItem,
  Modal,
  Pill,
  Popover,
  PulseDot,
  Switch,
  cx,
  easings,
  springs,
  useClickOutside,
} from "midou-ui";
import { toast } from "../lib/toast";
import { EngineMark } from "../components/Brand";
import { FamilyMark } from "../components/FamilyMark";
import { SettingsHeader } from "../components/SettingsHeader";
import { api, errorMessage, on } from "../lib/api";
import { isChatEngine } from "../lib/capabilities";
import { bytes, displayModel, stateLabel } from "../lib/format";
import type {
  EngineView,
  PackIndexView,
  PackTaskView,
  Tuning,
} from "../lib/types";
import { useApp } from "../store";
import i18n from "../i18n";

const CAPABILITY_LABEL_KEYS: Record<string, string> = {
  chat: "engines.capabilityChat",
  vision: "engines.capabilityVision",
  image: "engines.capabilityImage",
  video: "engines.capabilityVideo",
  speech: "engines.capabilitySpeech",
  audio: "engines.capabilityAudio",
  "3d": "engines.capability3d",
};

function runtimeRunning(runtime: EngineView["runtime"]): boolean {
  return runtime.state !== "stopped" && runtime.state !== "failed";
}

function runtimeTone(state: EngineView["runtime"]["state"]): {
  color: string;
  label: string;
} {
  switch (state) {
    case "ready":
      return { color: "var(--good)", label: i18n.t("engines.statusRunning") };
    case "starting":
    case "loading":
      return { color: "var(--warn)", label: stateLabel(state) };
    case "unreachable":
    case "failed":
      return { color: "var(--bad)", label: stateLabel(state) };
    default:
      return { color: "var(--ink3)", label: i18n.t("engines.statusStopped") };
  }
}

export function EnginesPage() {
  const { t } = useTranslation();
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const issues = useApp((state) => state.snapshot?.issues) ?? [];
  const defaultEngine = useApp((state) => state.snapshot?.settings.defaultEngine) ?? null;
  const selectEngine = useApp((state) => state.selectEngine);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const refresh = useApp((state) => state.refresh);

  const [installTargetId, setInstallTargetId] = useState<string | null>(null);
  const [packIndex, setPackIndex] = useState<PackIndexView | null>(null);
  const [packTasks, setPackTasks] = useState<PackTaskView[]>([]);
  const [removeTarget, setRemoveTarget] = useState<{ engine: EngineView; version: string } | null>(null);
  const [confirm, setConfirm] = useState<EngineView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuFor(null));
  // Read the live engine view by id, so removing a version inside the sheet
  // updates the list instead of leaving a stale installed snapshot behind.
  const installTarget = installTargetId
    ? engines.find((engine) => engine.id === installTargetId) ?? null
    : null;

  const installed = engines.filter((engine) => engine.installed);
  const running = engines.filter((engine) => engine.runtime.state === "ready");
  const modelCount = installed.reduce((count, engine) => count + engine.models.length, 0);
  const totalBytes = installed.reduce(
    (sum, engine) => sum + engine.models.reduce((bytesSum, model) => bytesSum + model.bytes, 0),
    0,
  );
  const updateCount = engines.filter((engine) =>
    Boolean(latestNewer(engine, packIndex)),
  ).length;

  // 同一屏上的入口（进页、打开安装弹窗、重新检查）共用一次在途请求，
  // 避免缓存未命中时同时发多遍网络请求。
  const packIndexRun = useRef<{
    promise: Promise<PackIndexView | null>;
  } | null>(null);

  const loadPackIndex = (force = false): Promise<PackIndexView | null> => {
    if (packIndexRun.current) return packIndexRun.current.promise;
    const promise = (async () => {
      try {
        const next = await api.packIndex(force);
        setPackIndex(next);
        return next;
      } catch (error) {
        toast.error(errorMessage(error));
        return null;
      } finally {
        packIndexRun.current = null;
      }
    })();
    packIndexRun.current = { promise };
    return promise;
  };

  /// 进页时已经先读缓存再后台刷新，打开安装面板只复用现有结果，不再重复走网络。
  const openInstall = (engine: EngineView) => {
    setInstallTargetId(engine.id);
    void loadPackIndex(false);
  };

  const openExternal = (url: string | null | undefined) => {
    if (!url) return;
    void api.openPath(url).catch((error) => toast.error(errorMessage(error)));
  };

  useEffect(() => {
    let disposed = false;
    // 先用磁盘缓存把更新徽标和安装列表画出来；只有命中新鲜缓存时才在后台
    // 强制刷新，刚发布的 runtime 仍不用等六小时 TTL，也不会在冷启动时连发两次请求。
    void (async () => {
      const cached = await loadPackIndex(false);
      if (!disposed && cached?.cached) void loadPackIndex(true);
    })();
    void api.packTasks().then(setPackTasks).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    void on<PackTaskView>("pack://progress", (task) => {
      setPackTasks((current) => {
        const exists = current.some((row) => row.id === task.id);
        return exists ? current.map((row) => (row.id === task.id ? task : row)) : [...current, task];
      });
      if (task.state === "done") {
        toast.success(t("engines.packInstalled", { engine: task.engine, version: task.version }));
        void refresh();
        void loadPackIndex();
      } else if (task.state === "failed") {
        toast.error(task.error ?? t("engines.installFailed"));
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    void on<{ engine: string }>("packs://changed", () => {
      void refresh();
      void loadPackIndex();
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, []);

  const checkAll = async () => {
    setChecking(true);
    try {
      await Promise.allSettled([loadPackIndex(true), refresh()]);
    } finally {
      setChecking(false);
    }
  };

  const restart = async (engine: EngineView) => {
    setBusy(`restart:${engine.id}`);
    try {
      await api.restartEngine(
        engine.id,
        !isChatEngine(engine)
          ? (engine.runtime.model ?? engine.lastModel)
          : engine.runtime.auxiliary
            ? engine.lastModel
            : (engine.runtime.model ?? engine.lastModel),
      );
      toast.success(t("engines.restartingToast", { name: engine.name }));
      setConfirm(null);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const stop = async (engine: EngineView) => {
    setBusy(`stop:${engine.id}`);
    try {
      await api.stopEngine(engine.id);
      toast.success(t("common.engineStopped", { name: engine.name }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const setDefault = async (engine: EngineView) => {
    try {
      await api.setDefaultEngine(engine.id);
      await refresh();
      toast.success(t("engines.defaultSetToast", { name: engine.name }));
      setMenuFor(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const preset = async (engine: EngineView) => {
    setBusy(`preset:${engine.id}`);
    try {
      const result = await api.applyOptimalPreset(
        engine.id,
        engine.runtime.model ?? engine.lastModel,
      );
      await refresh();
      const detail = result.restartRequired
        ? `${result.summary} · ${t("engines.presetRestartHint")}`
        : result.summary;
      toast.success(t("engines.presetToast", { name: engine.name, detail }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
      setMenuFor(null);
    }
  };

  const openModels = (engine: EngineView, model?: string | null) => {
    selectEngine(engine.id, model ?? null);
    openSettingsSection("models");
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-auto w-full max-w-[1120px] shrink-0 px-1">
        <SettingsHeader
          title={t("settings.navEngines")}
          detail={t("engines.pageDetail")}
          actions={
            <>
              {updateCount > 0 ? (
                <motion.span
                  key="update-count"
                  initial={{ y: 4 }}
                  animate={{ y: 0 }}
                  transition={springs.snappy}
                  className="rounded-full border border-accent-line bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent"
                >
                  {t("engines.updateCount", { count: updateCount })}
                </motion.span>
              ) : null}
              <Button
                size="sm"
                variant="secondary"
                icon="refresh"
                loading={checking}
                onClick={() => void checkAll()}
              >
                {t("engines.checkUpdates")}
              </Button>
            </>
          }
        />

        <div className="mt-4 grid grid-cols-2 gap-y-2.5 border-y border-line py-2.5 sm:grid-cols-4 sm:divide-x sm:divide-line">
          <div className="sm:pr-4">
            <div className="flex items-baseline gap-1 font-semibold leading-tight text-ink">
              <span className="num text-[15px]">{installed.length}</span>
              <span className="text-[11.5px] font-medium text-ink3">/ {engines.length}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-ink3">{t("engines.installedCount")}</div>
          </div>
          <div className="sm:px-4">
            <div
              className={cx(
                "num text-[15px] font-semibold leading-tight",
                running.length > 0 ? "text-good" : "text-ink",
              )}
            >
              {running.length}
            </div>
            <div className="mt-0.5 text-[11px] text-ink3">{t("engines.runningMetricLabel")}</div>
          </div>
          <div className="sm:px-4">
            <div className="num text-[15px] font-semibold leading-tight text-ink">
              {modelCount}
            </div>
            <div className="mt-0.5 text-[11px] text-ink3">{t("engines.localModels")}</div>
          </div>
          <div className="sm:pl-4">
            <div className="font-mono text-[15px] font-semibold leading-tight text-ink">
              {bytes(totalBytes)}
            </div>
            <div className="mt-0.5 text-[11px] text-ink3">{t("engines.storageUsed")}</div>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1120px] min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-1 pb-10 pt-4">
        <section className="surface-card rounded-card px-5 py-1">
          <div>
            {engines.map((engine) => (
              <EngineRow
                key={engine.id}
                engine={engine}
                defaultEngine={defaultEngine}
                packUpdate={latestNewer(engine, packIndex)}
                expanded={expanded === engine.id}
                menuOpen={menuFor === engine.id}
                menuRef={menuRef}
                onToggle={() =>
                  setExpanded((current) => (current === engine.id ? null : engine.id))
                }
                onToggleMenu={() =>
                  setMenuFor((current) => (current === engine.id ? null : engine.id))
                }
                onInstall={() => openInstall(engine)}
                onRestart={() => setConfirm(engine)}
                onStop={() => void stop(engine)}
                stopping={busy === `stop:${engine.id}`}
                onSetDefault={() => void setDefault(engine)}
                onPreset={() => void preset(engine)}
                onUninstall={() => {
                  if (engine.installed) {
                    setRemoveTarget({ engine, version: engine.installed.version });
                  }
                }}
                onReveal={() => {
                  if (engine.installed) void api.revealPath(engine.installed.root);
                }}
                onExternal={() => {
                  if (engine.upstreamRepository) {
                    openExternal(`https://github.com/${engine.upstreamRepository}`);
                  }
                }}
                onOpenModels={(model) => openModels(engine, model)}
                onSaved={async () => {
                  await refresh();
                }}
              />
            ))}
          </div>
        </section>

        {issues.length ? (
          <motion.div
            key="issues"
            initial={{ y: 6 }}
            animate={{ y: 0 }}
            transition={springs.gentle}
          >
            <Callout
              tone="warn"
              title={issues.join(" · ")}
              className="mt-3 py-2.5 text-[11.5px]"
            />
          </motion.div>
        ) : null}
      </div>

      <PackSheet
        engine={installTarget}
        index={packIndex}
        tasks={packTasks}
        onClose={() => setInstallTargetId(null)}
        onReload={() => {
          void loadPackIndex(true);
        }}
        onInstall={async (version) => {
          if (!installTarget) return;
          try {
            const task = await api.installPack(installTarget.id, version);
            setPackTasks((current) => [...current.filter((row) => row.id !== task.id), task]);
          } catch (error) {
            toast.error(errorMessage(error));
          }
        }}
        onCancel={(id) =>
          void api.cancelPackInstall(id).catch((error) => toast.error(errorMessage(error)))
        }
        onRemove={(version) => {
          if (installTarget) setRemoveTarget({ engine: installTarget, version });
        }}
      />

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title={t("engines.uninstallRuntimeTitle")}
        closeLabel={t("common.close")}
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              {t("engines.cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!removeTarget) return;
                try {
                  await api.removePack(removeTarget.engine.id, removeTarget.version);
                  toast.success(t("engines.uninstallToast"));
                  setRemoveTarget(null);
                  await refresh();
                  await loadPackIndex();
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            >
              {t("engines.uninstall")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("engines.removeConfirm", {
            id: removeTarget?.engine.id,
            version: removeTarget?.version,
          })}
        </p>
      </Modal>

      <Modal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={t("engines.restartEngineTitle")}
        closeLabel={t("common.close")}
        width={410}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t("engines.cancel")}
            </Button>
            <Button
              variant="primary"
              loading={Boolean(busy)}
              onClick={() => {
                if (!confirm) return;
                void restart(confirm);
              }}
            >
              {t("engines.restart")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">{t("engines.restartWarning")}</p>
      </Modal>
    </div>
  );
}

function EngineRow({
  engine,
  defaultEngine,
  packUpdate,
  expanded,
  menuOpen,
  menuRef,
  onToggle,
  onToggleMenu,
  onInstall,
  onRestart,
  onStop,
  stopping,
  onSetDefault,
  onPreset,
  onUninstall,
  onReveal,
  onExternal,
  onOpenModels,
  onSaved,
}: {
  engine: EngineView;
  defaultEngine: string | null;
  packUpdate: string | null;
  expanded: boolean;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onToggleMenu: () => void;
  onInstall: () => void;
  onRestart: () => void;
  onStop: () => void;
  stopping: boolean;
  onSetDefault: () => void;
  onPreset: () => void;
  onUninstall: () => void;
  onReveal: () => void;
  onExternal: () => void;
  onOpenModels: (model?: string | null) => void;
  onSaved: () => Promise<void>;
}) {
  const { t, i18n: activeI18n } = useTranslation();
  const runtime = engine.runtime;
  const running = runtimeRunning(runtime);
  const tone = runtimeTone(runtime.state);
  const chatEngine = isChatEngine(engine);
  const defaultIsHere =
    chatEngine && Boolean(defaultEngine) && defaultEngine === engine.id;
  const detailOpen = expanded && engine.installed;
  const [detailEntered, setDetailEntered] = useState(false);
  // 详情面板高度动画期间需要 overflow:hidden 裁剪内容，但常驻 hidden 会让面板
  // 内两个 sticky 元素（左栏、底部操作条）失效；入场结束后恢复 visible。
  useEffect(() => {
    if (!detailOpen) setDetailEntered(false);
  }, [detailOpen]);
  const statusText = runtime.auxiliary
    ? `${t(engine.id === "nuomi" ? "engines.model3dService" : "engines.imageService")} · ${tone.label}`
    : tone.label;
  const statusPillTone =
    runtime.state === "ready"
      ? "border-[color-mix(in_oklab,var(--good)_30%,transparent)] bg-[color-mix(in_oklab,var(--good)_10%,transparent)] text-good"
      : runtime.state === "starting" || runtime.state === "loading"
        ? "border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_11%,transparent)] text-warn"
        : runtime.state === "unreachable" || runtime.state === "failed"
          ? "border-[color-mix(in_oklab,var(--bad)_28%,transparent)] bg-[color-mix(in_oklab,var(--bad)_9%,transparent)] text-bad"
          : "border-line bg-well/70 text-ink3 dark:bg-white/[0.04]";
  const summaryText = useMemo(() => {
    const isZh = activeI18n.language.startsWith("zh");
    if (isZh && engine.summary.trim()) {
      return engine.summary.replace(/[。.]\s*$/, "");
    }
    const labels: string[] = [];
    for (const cap of engine.capabilities) {
      const key = CAPABILITY_LABEL_KEYS[cap];
      if (!key) continue;
      const label = t(key);
      if (!labels.includes(label)) labels.push(label);
    }
    if (labels.length > 0) return labels.join(" · ");
    return engine.summary.replace(/[。.]\s*$/, "");
  }, [activeI18n.language, engine.capabilities, engine.summary, t]);
  const engineBytes = useMemo(
    () => engine.models.reduce((sum, model) => sum + model.bytes, 0),
    [engine.models],
  );
  const menuAction = (action: () => void) => () => {
    onToggleMenu();
    action();
  };

  return (
    <article className={cx("relative border-b border-line last:border-b-0", menuOpen && "z-20")}>
      <div className="-mx-3 my-1 flex flex-col gap-3 rounded-[10px] px-3 py-3 transition-colors hover:bg-well/45 sm:flex-row sm:items-center sm:gap-4 dark:hover:bg-white/[0.025]">
        <EngineMark engine={engine.id} accent={engine.accent} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[14.5px] font-semibold tracking-[-0.012em] text-ink">
              {engine.name}
            </h3>
            <span className="font-mono text-[11px] text-ink3">
              {engine.installed ? `v${engine.installed.version}` : t("engines.notInstalled")}
            </span>
            <AnimatePresence initial={false}>
              {defaultIsHere ? (
                <motion.span
                  key="default-pill"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.14 } }}
                  transition={springs.snappy}
                  className="inline-flex"
                >
                  <Pill className="h-[18px] px-1.5 text-[9.5px]">{t("engines.defaultPill")}</Pill>
                </motion.span>
              ) : null}
            </AnimatePresence>
            {engine.installed ? (
              <motion.span
                key="runtime-status"
                initial={{ y: 4 }}
                animate={{ y: 0 }}
                transition={springs.snappy}
                className={cx(
                  "inline-flex h-[20px] items-center gap-1.5 rounded-full border px-2 text-[10.5px] font-medium",
                  statusPillTone,
                )}
              >
                {running ? (
                  <PulseDot
                    color={tone.color}
                    size={5}
                    active={runtime.state === "ready"}
                  />
                ) : (
                  <span
                    className="h-1.5 w-1.5 rounded-full transition-colors duration-200"
                    style={{ backgroundColor: tone.color }}
                  />
                )}
                <motion.span
                  key={statusText}
                  initial={{ y: 3 }}
                  animate={{ y: 0 }}
                  transition={{ duration: 0.16, ease: easings.smooth }}
                >
                  {statusText}
                </motion.span>
              </motion.span>
            ) : null}
            {packUpdate ? (
              <motion.button
                key="pack-update"
                type="button"
                onClick={onInstall}
                initial={{ y: 4 }}
                animate={{ y: 0 }}
                transition={springs.snappy}
                className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent transition-colors hover:brightness-95"
              >
                {t("engines.packUpdateBadge", { version: packUpdate })}
              </motion.button>
            ) : null}
          </div>
          {summaryText || engine.installed ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink3">
              {summaryText ? <span className="truncate">{summaryText}</span> : null}
              {summaryText && engine.installed ? <span className="text-ink3/40">·</span> : null}
              {engine.installed ? (
                engine.models.length > 0 ? (
                  <span className="font-medium text-ink2">
                    {t("engines.rowModelsMeta", {
                      count: engine.models.length,
                      bytes: bytes(engineBytes),
                    })}
                  </span>
                ) : (
                  <span>{t("engines.rowNoModels")}</span>
                )
              ) : null}
            </div>
          ) : null}
          {runtime.error && (runtime.state === "failed" || runtime.state === "unreachable") ? (
            <motion.div
              key="runtime-error"
              initial={{ y: 6 }}
              animate={{ y: 0 }}
              transition={springs.gentle}
            >
              <div className="mt-1 line-clamp-2 text-[10.5px] leading-4 text-bad">
                {runtime.error}
              </div>
            </motion.div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-center">
          {engine.installed ? (
            <motion.div
              key="installed-actions"
              layout
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="flex items-center gap-1.5"
            >
              {running ? (
                <motion.div
                  key="stop"
                  layout
                  initial={{ y: 4 }}
                  animate={{ y: 0 }}
                  transition={springs.snappy}
                >
                  <Button
                    size="xs"
                    variant="secondary"
                    icon="stop"
                    loading={stopping}
                    onClick={onStop}
                  >
                    {t("engines.stop")}
                  </Button>
                </motion.div>
              ) : null}
              <motion.div layout>
                <Button size="xs" variant="secondary" icon="sliders" onClick={onToggle}>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={expanded ? "collapse" : "configure"}
                      initial={{ opacity: 0, y: 2 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -2 }}
                      transition={springs.snappy}
                      className="inline-flex"
                    >
                      {expanded ? t("engines.collapse") : t("engines.configure")}
                    </motion.span>
                  </AnimatePresence>
                </Button>
              </motion.div>
              <motion.div
                layout
                className="relative"
                ref={menuOpen ? menuRef : undefined}
              >
                <IconButton
                  size="xs"
                  variant="secondary"
                  icon="more"
                  label={t("engines.more")}
                  onClick={onToggleMenu}
                />
                <Popover
                  open={menuOpen}
                  className="absolute right-0 top-[30px] z-30 w-[186px]"
                >
                  <MenuItem icon="refresh" label={t("engines.restart")} onClick={menuAction(onRestart)} />
                  {engine.id !== "nuomi" ? (
                    <MenuItem icon="spark" label={t("engines.presetMenu")} onClick={menuAction(onPreset)} />
                  ) : null}
                  {chatEngine ? (
                    <>
                      <MenuDivider />
                      <MenuItem icon="pin" label={t("engines.setDefault")} onClick={menuAction(onSetDefault)} />
                    </>
                  ) : null}
                  <MenuItem
                    icon="download"
                    label={t("engines.installOrUpdate")}
                    onClick={menuAction(onInstall)}
                  />
                </Popover>
              </motion.div>
            </motion.div>
          ) : (
            <motion.div
              key="download-actions"
              layout
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
            >
              <Button size="xs" variant="primary" icon="download" onClick={onInstall}>
                {t("engines.downloadRuntime")}
              </Button>
            </motion.div>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {detailOpen ? (
          <motion.div
            key="engine-detail"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: easings.smooth }}
            style={{ overflow: detailOpen && detailEntered ? "visible" : "hidden" }}
            onAnimationComplete={() => {
              if (detailOpen) setDetailEntered(true);
            }}
          >
            <EngineDetail
              engine={engine}
              packUpdate={packUpdate}
              onInstall={onInstall}
              onUninstall={onUninstall}
              onReveal={onReveal}
              onExternal={onExternal}
              onOpenModels={onOpenModels}
              onSaved={onSaved}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </article>
  );
}

function EngineDetail({
  engine,
  packUpdate,
  onInstall,
  onUninstall,
  onReveal,
  onExternal,
  onOpenModels,
  onSaved,
}: {
  engine: EngineView;
  packUpdate: string | null;
  onInstall: () => void;
  onUninstall: () => void;
  onReveal: () => void;
  onExternal: () => void;
  onOpenModels: (model?: string | null) => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [tuning, setTuning] = useState<Tuning>(engine.tuning ?? {});
  const [port, setPort] = useState(String(engine.configuredPort ?? engine.defaultPort));
  const [autoStart, setAutoStart] = useState(engine.autoStart);
  const [enabled, setEnabled] = useState(engine.enabled);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => tuningGroups(engine.id), [engine.id]);

  const resolvedPort = Number(port) || engine.defaultPort;
  const signature = JSON.stringify({
    tuning,
    port: resolvedPort,
    autoStart,
    enabled,
  });
  const [baseline, setBaseline] = useState(signature);
  const dirty = signature !== baseline;

  const recentModels = useMemo(
    () => [...engine.models].sort((left, right) => right.modified - left.modified).slice(0, 4),
    [engine.models],
  );
  const capabilityCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of engine.models) {
      for (const capability of model.capabilities) {
        const label = CAPABILITY_LABEL_KEYS[capability];
        if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries());
  }, [engine.models]);

  const applyResult = (result: EngineView) => {
    const nextTuning = result.tuning ?? {};
    const nextPort = result.configuredPort ?? result.defaultPort;
    setTuning(nextTuning);
    setPort(String(nextPort));
    setAutoStart(result.autoStart);
    setEnabled(result.enabled);
    setBaseline(
      JSON.stringify({
        tuning: nextTuning,
        port: nextPort,
        autoStart: result.autoStart,
        enabled: result.enabled,
      }),
    );
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await api.updateEngineConfig({
        engine: engine.id,
        enabled,
        autoStart,
        port: resolvedPort,
        tuning,
      });
      applyResult(result);
      toast.success(t("engines.configSaved"));
      await onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      const result = await api.updateEngineConfig({
        engine: engine.id,
        enabled,
        autoStart,
        port: resolvedPort,
        tuning: {},
      });
      applyResult(result);
      toast.success(t("engines.argsReset"));
      await onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-line pb-5 pt-4 sm:ml-[54px]">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
        <section className="self-start lg:sticky lg:top-3">
          <DetailHeading title={t("engines.process")} meta={t("engines.effectiveNextStart")} />
          <div className="divide-y divide-line/60">
            <ConfigRow
              title={t("engines.enable")}
              detail={t("engines.enableDetail")}
              control={
                <Switch checked={enabled} onChange={setEnabled} label={t("engines.enable")} />
              }
            />
            {isChatEngine(engine) ? (
              <ConfigRow
                title={t("engines.autoStart")}
                detail={t("engines.autoStartDetail")}
                control={
                  <Switch checked={autoStart} onChange={setAutoStart} label={t("engines.autoStart")} />
                }
              />
            ) : null}
            <ConfigRow
              title={t("engines.preferredPort")}
              detail={t("engines.preferredPortDetail", { port: engine.defaultPort })}
              control={
                <Input
                  size="sm"
                  value={port}
                  onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))}
                  className="!w-[120px] !text-[11px] text-right font-mono"
                />
              }
            />
          </div>

          <section className="mt-5">
            <DetailHeading
              title={t("engines.localModels")}
              meta={t("engines.localModelsMeta", {
                count: engine.models.length,
                bytes: bytes(engine.models.reduce((sum, model) => sum + model.bytes, 0)),
              })}
              action={
                <Button
                  size="xs"
                  variant="ghost"
                  icon="chevronRight"
                  onClick={() => onOpenModels(null)}
                >
                  {t("engines.manage")}
                </Button>
              }
            />
            {engine.models.length ? (
              <>
                <div className="flex flex-wrap gap-1">
                  {capabilityCounts.map(([label, count]) => (
                    <span
                      key={label}
                      className="inline-flex h-[20px] items-center rounded-full border border-line px-1.5 text-[9.5px] text-ink3"
                    >
                      {t(label)} {count}
                    </span>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {recentModels.map((model) => (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => onOpenModels(model.id)}
                      className="flex min-w-0 items-center gap-2 rounded-[7px] border border-line px-2 py-1.5 text-left transition-colors hover:bg-well/50"
                    >
                      <FamilyMark id={model.id} hint={model.family} size={18} />
                      <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink2">
                        {displayModel(model.id)}
                      </span>
                      {model.quantization ? (
                        <span className="shrink-0 font-mono text-[8.5px] text-ink3">
                          {model.quantization}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                {engine.models.length > recentModels.length ? (
                  <button
                    type="button"
                    onClick={() => onOpenModels(null)}
                    className="mt-1.5 text-[10px] text-ink3 transition-colors hover:text-ink"
                  >
                    {t("engines.moreModels", { count: engine.models.length - recentModels.length })}
                  </button>
                ) : null}
              </>
            ) : (
              <div className="border-t border-line/60 py-4 text-[10.5px] leading-4 text-ink3">
                {t("engines.noWeights")}
              </div>
            )}
          </section>
        </section>

        <section>
          <DetailHeading title={t("engines.launchArgs")} meta={t("engines.launchArgsMeta")} />
          <div className="space-y-4">
            {groups.map((group) => (
              <div
                key={group.titleKey}
                className="border-t border-line/60 pt-3 first:border-t-0 first:pt-0"
              >
                <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                  {t(group.titleKey)}
                </div>
                <div className="mt-0.5 divide-y divide-line/60">
                  {group.rows.map((row) => (
                    <ConfigField
                      key={row.key}
                      row={row}
                      tuning={tuning}
                      onChange={(patch) =>
                        setTuning((current) => ({ ...current, ...patch }))
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] leading-4 text-ink3">
            {t("engines.launchArgsNote")}
          </p>
        </section>
      </div>

      <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas/95 pb-2 pt-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink3">
          <span>{t("engines.runtime")}</span>
          <span className="font-mono text-ink2">v{engine.installed?.version ?? "—"}</span>
          <span className="text-ink3/50">·</span>
          <span>{engine.installed?.source ?? "—"}</span>
          {packUpdate ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="text-accent">{t("engines.packAvailable", { version: packUpdate })}</span>
            </>
          ) : null}
          <span className="text-ink3/50">·</span>
          <span>{t("engines.effectiveNextStart")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <AnimatePresence initial={false}>
            {dirty ? (
              <motion.span
                key="unsaved"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.14 } }}
                transition={springs.snappy}
                className="mr-0.5 inline-flex items-center gap-1 text-[10px] text-accent"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                {t("engines.unsaved")}
              </motion.span>
            ) : null}
          </AnimatePresence>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void reset()}
          >
            {t("engines.restoreDefaults")}
          </Button>
          <Button
            size="xs"
            variant="primary"
            loading={busy}
            disabled={!dirty}
            onClick={() => void save()}
          >
            {t("engines.save")}
          </Button>
          <Button size="xs" variant="secondary" icon="download" onClick={onInstall}>
            {packUpdate ? t("engines.installUpdates") : t("engines.runtimeVersion")}
          </Button>
          <Button size="xs" variant="ghost" icon="folder" onClick={onReveal}>
            pack
          </Button>
          <Button
            size="xs"
            variant="ghost"
            icon="external"
            disabled={!engine.upstreamRepository}
            onClick={onExternal}
          >
            {t("engines.upstream")}
          </Button>
          {engine.installed?.removable ? (
            <Button size="xs" variant="danger" icon="trash" onClick={onUninstall}>
              {t("engines.uninstall")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DetailHeading({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink3">
        {title}
      </span>
      {meta ? <span className="text-[9.5px] text-ink3">{meta}</span> : null}
      {action ? <span className="ml-auto">{action}</span> : null}
    </div>
  );
}

function ConfigRow({
  title,
  detail,
  control,
}: {
  title: string;
  detail: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="flex w-[120px] shrink-0 justify-end">{control}</div>
    </div>
  );
}

interface TuningRow {
  key: keyof Tuning;
  titleKey: string;
  detailKey: string;
  type: "bool" | "text" | "number";
  placeholder?: string;
  min?: number;
  max?: number;
}

interface TuningGroup {
  titleKey: string;
  rows: TuningRow[];
}

function tuningGroups(engine: string): TuningGroup[] {
  const groups: TuningGroup[] = [];
  if (engine === "splash") {
    groups.push({
      titleKey: "engines.tuningAccelTitle",
      rows: [
        { key: "dflash", titleKey: "engines.dflashTitle", detailKey: "engines.dflashDetail", type: "bool" },
        { key: "pleSsdOffload", titleKey: "engines.pleSsdOffloadTitle", detailKey: "engines.pleSsdOffloadDetail", type: "bool" },
        { key: "pleMemory", titleKey: "engines.pleMemoryTitle", detailKey: "engines.pleMemoryDetail", type: "text", placeholder: "2G" },
        { key: "maxMemory", titleKey: "engines.maxMemoryTitle", detailKey: "engines.maxMemoryDetail", type: "text", placeholder: "24G" },
        { key: "maxConcurrentRequests", titleKey: "engines.maxConcurrentRequestsTitle", detailKey: "engines.maxConcurrentRequestsDetail", type: "number", placeholder: "16", min: 1, max: 64 },
        { key: "idleReleaseOff", titleKey: "engines.idleReleaseOffTitle", detailKey: "engines.idleReleaseOffDetail", type: "bool" },
      ],
    });
    groups.push({
      titleKey: "engines.tuningContextTitle",
      rows: [
        { key: "maxContext", titleKey: "engines.maxContextTitle", detailKey: "engines.maxContextDetail", type: "text", placeholder: "256K" },
        { key: "languageOnly", titleKey: "engines.languageOnlyTitle", detailKey: "engines.languageOnlyDetail", type: "bool" },
      ],
    });
  }
  if (engine === "mtplx") {
    groups.push({
      titleKey: "engines.tuningSpecTitle",
      rows: [
        { key: "mtp", titleKey: "engines.mtpTitle", detailKey: "engines.mtpDetailMtplx", type: "bool" },
        { key: "loadMtp", titleKey: "engines.loadMtpTitle", detailKey: "engines.loadMtpDetail", type: "bool" },
        { key: "mtpQuantBits", titleKey: "engines.mtpQuantBitsTitle", detailKey: "engines.mtpQuantBitsDetail", type: "number", placeholder: "4" },
      ],
    });
  }
  if (engine === "mlx-serve") {
    groups.push({
      titleKey: "engines.tuningSpecTitle",
      rows: [
        { key: "mtp", titleKey: "engines.mtpTitle", detailKey: "engines.mtpDetailMlx", type: "bool" },
      ],
    });
  }
  const cacheRows: TuningRow[] = [];
  // NUOMI has no disk prefix cache; only its extra launch arguments apply.
  if (engine !== "nuomi") {
    cacheRows.push({ key: "prefixCacheDiskGb", titleKey: "engines.prefixCacheDiskGbTitle", detailKey: "engines.prefixCacheDiskGbDetail", type: "number", placeholder: "20" });
  }
  cacheRows.push({ key: "extraArguments", titleKey: "engines.extraArgumentsTitle", detailKey: "engines.extraArgumentsDetail", type: "text", placeholder: "--flag value" });
  groups.push({
    titleKey: "engines.tuningCacheTitle",
    rows: cacheRows,
  });
  return groups;
}

function ConfigField({
  row,
  tuning,
  onChange,
}: {
  row: TuningRow;
  tuning: Tuning;
  onChange: (patch: Partial<Tuning>) => void;
}) {
  const { t } = useTranslation();
  if (row.type === "bool") {
    return (
      <ConfigRow
        title={t(row.titleKey)}
        detail={t(row.detailKey)}
        control={
          <Switch
            checked={tuning[row.key] === true}
            onChange={(next) => onChange({ [row.key]: next } as Partial<Tuning>)}
            label={t(row.titleKey)}
          />
        }
      />
    );
  }
  const value = tuning[row.key];
  const wide = row.key === "extraArguments";
  const input = (
    <Input
      type="text"
      inputMode={row.type === "number" ? "numeric" : undefined}
      value={value === null || value === undefined ? "" : String(value)}
      placeholder={row.placeholder}
      onChange={(event) => {
        const raw =
          row.type === "number" ? event.target.value.replace(/\D/g, "") : event.target.value;
        if (row.type === "number") {
          if (raw === "") {
            onChange({ [row.key]: null } as Partial<Tuning>);
          } else {
            let next = Number(raw);
            if (row.min !== undefined || row.max !== undefined) {
              next = Math.min(row.max ?? Number.MAX_SAFE_INTEGER, Math.max(row.min ?? 0, next));
            }
            onChange({ [row.key]: next } as Partial<Tuning>);
          }
        } else {
          onChange({ [row.key]: raw === "" ? null : raw } as Partial<Tuning>);
        }
      }}
      className={
        wide
          ? "mt-1.5 !h-[30px] w-full font-mono text-[11px]"
          : "!h-[30px] !w-[120px] text-right font-mono text-[11px]"
      }
    />
  );
  if (wide) {
    return (
      <div className="py-2.5">
        <div className="text-[11.5px] font-medium text-ink2">{t(row.titleKey)}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{t(row.detailKey)}</div>
        {input}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{t(row.titleKey)}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{t(row.detailKey)}</div>
      </div>
      <div className="flex w-[120px] shrink-0 justify-end">{input}</div>
    </div>
  );
}

function latestNewer(engine: EngineView, index: PackIndexView | null): string | null {
  if (!engine.installed || !index) return null;
  const latest = index.engines[engine.id]?.[0]?.version;
  if (!latest) return null;
  return compareVersion(latest, engine.installed.version) > 0 ? latest : null;
}

function compareVersion(left: string, right: string): number {
  const parts = (value: string) =>
    value
      .split(/[^0-9A-Za-z]+/)
      .filter(Boolean)
      .map((part) => {
        const number = Number(part);
        return Number.isNaN(number) ? part.toLowerCase() : number;
      });
  const a = parts(left);
  const b = parts(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const one = a[index] ?? 0;
    const two = b[index] ?? 0;
    if (one === two) continue;
    if (typeof one === "number" && typeof two === "number") return one - two;
    return String(one).localeCompare(String(two));
  }
  return 0;
}

function PackSheet({
  engine,
  index,
  tasks,
  onClose,
  onReload,
  onInstall,
  onCancel,
  onRemove,
}: {
  engine: EngineView | null;
  index: PackIndexView | null;
  tasks: PackTaskView[];
  onClose: () => void;
  onReload: () => void;
  onInstall: (version: string) => Promise<void>;
  onCancel: (id: string) => void;
  onRemove: (version: string) => void;
}) {
  const { t } = useTranslation();
  const releases = engine && index ? index.engines[engine.id] ?? [] : [];
  const installed = new Set(
    engine?.installedVersions.map((pack) => pack.version) ?? [],
  );
  const installedPacks = new Map<string, EngineView["installedVersions"][number]>();
  for (const pack of engine?.installedVersions ?? []) {
    // The same version can exist as a user install and as a bundled pack; the
    // sheet offers deletion for the copy the backend can actually remove.
    const previous = installedPacks.get(pack.version);
    if (!previous || (pack.removable && !previous.removable)) {
      installedPacks.set(pack.version, pack);
    }
  }
  const [selected, setSelected] = useState("");
  const [starting, setStarting] = useState(false);
  const active = tasks.find(
    (task) =>
      task.engine === engine?.id &&
      ["waiting", "downloading", "verifying", "extracting"].includes(task.state),
  );
  const selectedTask = tasks.find(
    (task) => task.engine === engine?.id && task.version === selected,
  );
  const hiddenInstalled = (engine?.installedVersions ?? []).filter(
    (pack) =>
      pack.root !== engine?.installed?.root &&
      !releases.some((row) => row.version === pack.version),
  );
  // 打开面板会强制刷新索引；只有版本集合或已安装集合变化时才重置选择，
  // 否则一次异步刷新会把用户刚点中的版本顶回去。重置时默认勾选当前
  // 启用的版本；索引里没有它时退回最新一版。
  const releaseKey = releases.map((row) => row.version).join(",");
  const installedKey = Array.from(installed).sort().join(",");

  useEffect(() => {
    if (!engine) return;
    const enabled = engine.installed?.version;
    setSelected(
      enabled && releases.some((row) => row.version === enabled)
        ? enabled
        : releases[0]?.version ?? "",
    );
  }, [engine?.id, releaseKey, installedKey]);

  if (!engine) return null;
  return (
    <Modal
      open={Boolean(engine)}
      onClose={onClose}
      title={t("engines.packSheetTitle", { name: engine.name })}
      closeLabel={t("common.close")}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("engines.close")}
          </Button>
          <Button variant="ghost" icon="refresh" onClick={onReload}>
            {t("engines.recheck")}
          </Button>
          {active ? (
            <motion.span
              key="cancel-install"
              initial={{ y: 2 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="inline-flex"
            >
              <Button variant="danger" onClick={() => onCancel(active.id)}>
                {t("engines.cancelInstall")}
              </Button>
            </motion.span>
          ) : (
            <motion.span
              key="install"
              initial={{ y: 2 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="inline-flex"
            >
              <Button
                variant="primary"
                icon="download"
                loading={starting}
                disabled={!selected || !index?.available || installed.has(selected)}
                onClick={async () => {
                  if (!selected) return;
                  setStarting(true);
                  try {
                    await onInstall(selected);
                  } finally {
                    setStarting(false);
                  }
                }}
              >
                <motion.span
                  key={installed.has(selected) ? "installed" : "install"}
                  initial={{ y: 2 }}
                  animate={{ y: 0 }}
                  transition={{ duration: 0.16, ease: easings.smooth }}
                  className="inline-flex"
                >
                  {installed.has(selected) ? t("engines.installed") : t("engines.install")}
                </motion.span>
              </Button>
            </motion.span>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {index?.error ? (
          <motion.div
            key="index-error"
            initial={{ y: -3 }}
            animate={{ y: 0 }}
            transition={springs.snappy}
            className="flex items-start gap-1.5 rounded-[10px] border border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_8%,transparent)] px-3 py-2 text-[10.5px] leading-4 text-warn"
          >
            <Icon name="warning" size={11} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-all">{index.error}</span>
          </motion.div>
        ) : null}

        {hiddenInstalled.length ? (
          <motion.div
            key="other-installed"
            initial={{ y: -3 }}
            animate={{ y: 0 }}
            transition={springs.snappy}
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="text-[10px] text-ink3">{t("engines.otherInstalled")}</span>
            {hiddenInstalled.map((pack) => (
              <span
                key={`${pack.root}-${pack.version}`}
                className="inline-flex h-[22px] items-center gap-1 rounded-full border border-line bg-well px-2 font-mono text-[9.5px] text-ink2"
              >
                v{pack.version}
                <span className="text-ink3">{pack.source}</span>
                {pack.removable ? (
                  <button
                    type="button"
                    title={t("engines.removeVersion", { version: pack.version })}
                    onClick={() => onRemove(pack.version)}
                    className="inline-flex h-[14px] w-[14px] items-center justify-center rounded-full text-ink3 transition-colors hover:text-bad"
                  >
                    <Icon name="trash" size={8} />
                  </button>
                ) : null}
              </span>
            ))}
          </motion.div>
        ) : null}

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-medium text-ink2">{t("engines.installableVersions")}</span>
            <span className="num rounded-full bg-well px-1.5 py-px font-mono text-[9.5px] text-ink3">{t("engines.releaseCount", { count: releases.length })}</span>
          </div>
          <div className="max-h-[340px] space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
            {releases.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-line px-3 py-6 text-center text-[10.5px] text-ink3">
                {t("engines.noArchives")}
              </div>
            ) : (
              releases.map((release) => {
                const isInstalled = installed.has(release.version);
                const task = selectedTask?.version === release.version ? selectedTask : null;
                return (
                  <div key={release.version}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelected(release.version)}
                        className={[
                          "group flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-150",
                          selected === release.version
                            ? "border-accent-line bg-accent-soft shadow-[0_1px_6px_color-mix(in_oklab,var(--accent)_14%,transparent)]"
                            : "border-line hover:border-line-strong hover:bg-well/45",
                        ].join(" ")}
                      >
                        <span
                          className={[
                            "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                            selected === release.version
                              ? "border-accent bg-accent text-on-accent"
                              : "border-line-strong group-hover:border-ink3",
                          ].join(" ")}
                        >
                          {selected === release.version ? (
                            <Icon name="check" size={9} />
                          ) : null}
                        </span>
                        <span className="font-mono text-[12px] font-medium text-ink">
                          v{release.version}
                        </span>
                        {isInstalled ? (
                          <Pill tone="neutral" className="h-[18px] px-1.5 text-[9px]">
                            {t("engines.installed")}
                          </Pill>
                        ) : null}
                        {release.version === releases[0]?.version ? (
                          <Pill tone="accent" className="h-[18px] px-1.5 text-[9px]">
                            {t("engines.latest")}
                          </Pill>
                        ) : null}
                        {release.minMacos ? (
                          <span className="shrink-0 text-[9.5px] text-ink3">
                            macOS {release.minMacos}+
                          </span>
                        ) : null}
                        {release.notes ? (
                          <span className="min-w-0 flex-1 truncate text-[9.5px] text-ink3">
                            {release.notes}
                          </span>
                        ) : (
                          <span className="flex-1" />
                        )}
                        <span className="num shrink-0 font-mono text-[10px] text-ink3">
                          {bytes(release.bytes)}
                        </span>
                      </button>
                      {isInstalled && installedPacks.get(release.version)?.removable ? (
                        <IconButton
                          size="iconXs"
                          variant="ghost"
                          icon="trash"
                          label={t("engines.removeVersion", { version: release.version })}
                          onClick={() => onRemove(release.version)}
                        />
                      ) : null}
                    </div>
                    {task ? (
                      <motion.div
                        key="install-progress"
                        initial={{ y: 6 }}
                        animate={{ y: 0 }}
                        transition={springs.gentle}
                      >
                        <div className="px-3 pb-1.5 pt-1">
                          <div className="flex items-center justify-between text-[9.5px] text-ink3">
                            <span>{task.phase || task.state}</span>
                            <span className="num">
                              {task.total > 0
                                ? `${Math.round((task.received / task.total) * 100)}%`
                                : ""}
                            </span>
                          </div>
                          <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]">
                            <div
                              className="h-full rounded-full bg-accent-fill transition-[width] duration-200"
                              style={{
                                width: `${
                                  task.total > 0
                                    ? Math.min(100, (task.received / task.total) * 100)
                                    : 4
                                }%`,
                              }}
                            />
                          </div>
                          {task.error ? (
                            <motion.div
                              key="task-error"
                              initial={{ y: 4 }}
                              animate={{ y: 0 }}
                              transition={springs.snappy}
                            >
                              <div className="mt-1 text-[9.5px] text-bad">{task.error}</div>
                            </motion.div>
                          ) : null}
                        </div>
                      </motion.div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
