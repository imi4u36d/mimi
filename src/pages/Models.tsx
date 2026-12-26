// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { motion } from "motion/react";
import i18n from "../i18n";
import { FamilyMark } from "../components/FamilyMark";
import { HubSheet } from "../components/HubSheet";
import { EngineMark } from "../components/Brand";
import {
  Button,
  Collapsible,
  Empty,
  Field,
  Icon,
  IconButton,
  Input,
  MarqueeText,
  MenuDivider,
  MenuItem,
  Modal,
  Pill,
  Progress,
  SearchInput,
  Select,
  Segmented,
  Spinner,
  Switch,
  Tag,
  copyText,
  cx,
  easings,
  toast,
} from "midou-ui";
import { api, errorMessage } from "../lib/api";
import { isSpeechModel } from "../lib/capabilities";
import { bytes, displayModel, eta, relativeTime, shortModel } from "../lib/format";
import type {
  DownloadSource,
  DownloadTask,
  DraftOptions,
  EngineView,
  ModelRow,
  ModelSettingField,
  OmlxModelSettings,
  OmlxSettingsResult,
} from "../lib/types";
import { useApp } from "../store";

interface ModelPair {
  engine: EngineView;
  model: ModelRow;
}

const CAPABILITY_LABELS: Record<string, string> = {
  chat: "models.capChat",
  vision: "models.capVision",
  image: "models.capImage",
  video: "models.capVideo",
  speech: "models.capSpeech",
  audio: "models.capSpeech",
};

const CAPABILITY_FILTERS = [
  { id: "chat", labelKey: "models.capChat" },
  { id: "vision", labelKey: "models.capVision" },
  { id: "image", labelKey: "models.capImage" },
  { id: "video", labelKey: "models.capVideo" },
  { id: "speech", labelKey: "models.capSpeech" },
];

const keyOf = (engine: string, model: string) => `${engine}\u0000${model}`;

function capabilityNames(model: ModelRow): string[] {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const capability of model.capabilities) {
    const label = CAPABILITY_LABELS[capability];
    if (label && !seen.has(label)) {
      seen.add(label);
      rows.push(label);
    }
  }
  return rows;
}

export function ModelsPage() {
  const { t } = useTranslation();
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const downloads = useApp((state) => state.snapshot?.downloads) ?? [];
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectEngine = useApp((state) => state.selectEngine);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const refresh = useApp((state) => state.refresh);
  const modelSquareOpen = useApp((state) => state.modelSquareOpen);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);

  const installed = useMemo(
    () => engines.filter((engine) => engine.installed),
    [engines],
  );

  const [scope, setScope] = useState<string>(() =>
    selectedEngineId && engines.some((engine) => engine.id === selectedEngineId)
      ? selectedEngineId
      : "all",
  );
  const [query, setQuery] = useState("");
  const [capability, setCapability] = useState("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [settingsTarget, setSettingsTarget] = useState<ModelPair | null>(null);
  const [draftTarget, setDraftTarget] = useState<ModelPair | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModelPair | null>(null);
  const [switchTarget, setSwitchTarget] = useState<ModelPair | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (modelSquareOpen) {
      setHubOpen(true);
      setModelSquareOpen(false);
    }
  }, [modelSquareOpen, setModelSquareOpen]);

  // An engine uninstalled while selected would leave the page pointing at an
  // empty scope.
  useEffect(() => {
    if (scope !== "all" && !installed.some((engine) => engine.id === scope)) {
      setScope("all");
    }
  }, [installed, scope]);

  const pairs = useMemo<ModelPair[]>(() => {
    const rows = scope === "all" ? installed : installed.filter((engine) => engine.id === scope);
    return rows.flatMap((engine) =>
      engine.models.map((model) => ({ engine, model })),
    );
  }, [installed, scope]);

  const filteredPairs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return pairs.filter((pair) => {
      if (capability !== "all" && !pair.model.capabilities.includes(capability)) {
        return false;
      }
      if (!needle) return true;
      const haystack = [
        pair.model.id,
        pair.model.name,
        pair.model.family ?? "",
        pair.model.quantization ?? "",
        pair.engine.name,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [pairs, capability, query]);

  // Grouping by engine only reads when several engines are in scope: one engine
  // is already the scope heading, so a second identical heading is noise.
  const groups = useMemo(() => {
    if (scope !== "all") {
      return filteredPairs.length
        ? [{ engine: installed.find((engine) => engine.id === scope) ?? filteredPairs[0].engine, rows: filteredPairs }]
        : [];
    }
    const map = new Map<string, { engine: EngineView; rows: ModelPair[] }>();
    for (const pair of filteredPairs) {
      const row = map.get(pair.engine.id);
      if (row) row.rows.push(pair);
      else map.set(pair.engine.id, { engine: pair.engine, rows: [pair] });
    }
    return Array.from(map.values());
  }, [filteredPairs, installed, scope]);

  const activeTasks = downloads.filter(
    (task) =>
      task.state === "downloading" || task.state === "pending" || task.state === "paused",
  );
  const wholeDownloading = activeTasks.some(
    (task) => task.state === "downloading" || task.state === "pending",
  );
  const totalModels = installed.reduce((count, engine) => count + engine.models.length, 0);

  const useModel = async (engine: EngineView, model: ModelRow) => {
    // Image models are a drawing capability, not chat weights: using one only
    // records the default for generate_images. The chat model, its resident
    // weights and the composer selection all stay untouched.
    if (isSpeechModel(model)) {
      toast.info(t("models.speechModelToast", { model: shortModel(model.id) }));
      return;
    }
    if (model.capabilities.includes("image")) {
      setBusy(`use:${engine.id}:${model.id}`);
      try {
        await api.setImageModel(engine.id, model.id);
        toast.info(t("models.imageModelToast", { model: shortModel(model.id) }));
      } catch (error) {
        toast.error(errorMessage(error));
      } finally {
        setBusy(null);
      }
      return;
    }
    if (engine.runtime.state === "ready") {
      if (engine.runtime.model === model.id) {
        selectEngine(engine.id, model.id);
        return;
      }
      // Selecting before the swap is confirmed would leave the composer bound
      // to a model the engine is not serving if the user cancels.
      setSwitchTarget({ engine, model });
      return;
    }
    selectEngine(engine.id, model.id);
    setBusy(`use:${engine.id}:${model.id}`);
    try {
      await api.startEngine(engine.id, model.id);
      toast.info(t("models.engineLoadingModel", { engine: engine.name, model: shortModel(model.id) }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const confirmSwitch = async () => {
    if (!switchTarget) return;
    // The chat page can still be mid-stream while this page is open; swapping
    // the resident weights would cut the reply short.
    if (Object.keys(useApp.getState().streaming).length > 0) {
      setSwitchTarget(null);
      toast.warning(t("app.stopBeforeSwitch"));
      return;
    }
    setBusy("switch");
    try {
      await api.switchModel(switchTarget.engine.id, switchTarget.model.id);
      selectEngine(switchTarget.engine.id, switchTarget.model.id);
      toast.success(t("models.switchedTo", { model: shortModel(switchTarget.model.id) }));
      setSwitchTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const removeModel = async () => {
    if (!deleteTarget) return;
    setBusy("delete");
    try {
      if (deleteTarget.model.shared) {
        await api.deleteSharedModel(deleteTarget.model.id);
        toast.success(t("models.sharedDeleted"));
      } else {
        await api.deleteModel(deleteTarget.engine.id, deleteTarget.model.id);
        toast.success(t("models.weightsDeleted"));
      }
      setDeleteTarget(null);
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const toggleHidden = (pair: ModelPair) => {
    const key = keyOf(pair.engine.id, pair.model.id);
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="mx-auto w-full max-w-[1120px] space-y-4 px-1 pb-12 pt-0.5">
        {/* 库 Toolbar 的左右槽各占一半宽（flex-1）：模型页顶栏的五枚引擎分段
            （全部 + 四引擎，带模型数）单行要约 560px，被压进左槽半宽（1120px
            内容列下约 405px）后 flex-wrap 折成两行，58px 高的分段控件溢出
            48px 定高顶栏——第二行压过分隔线贴到筛选卡上，与右侧动作纵向错开；
            右槽占着半宽却只装得下约 150px 内容，中间留出一大段空白。改用同款
            视觉规格、按内容取宽的顶栏：左槽随分段取宽，右侧动作固定不缩；
            窗口窄到放不下时整栏换行加高，不再溢出裁切。 */}
        <header className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line bg-surface px-4">
          <nav className="flex min-w-0 items-center">
            <Segmented
              value={scope}
              size="sm"
              className="min-w-0 flex-wrap"
              onChange={setScope}
              options={[
                {
                  value: "all",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <Icon name="models" size={13} />
                      <span>{t("models.all")}</span>
                      <span
                        className={cx(
                          "num font-mono text-[10.5px]",
                          scope === "all" ? "text-accent" : "text-ink3",
                        )}
                      >
                        {totalModels}
                      </span>
                    </span>
                  ),
                },
                ...engines.map((engine) => {
                  const active = scope === engine.id;
                  const running =
                    engine.runtime.state !== "stopped" && engine.runtime.state !== "failed";
                  return {
                    value: engine.id,
                    disabled: !engine.installed,
                    label: (
                      <span className="inline-flex items-center gap-1.5">
                        <EngineMark engine={engine.id} accent={engine.accent} size={14} />
                        <span>{engine.name}</span>
                        {engine.installed ? (
                          <span
                            className={cx(
                              "num font-mono text-[10.5px]",
                              active ? "text-accent" : "text-ink3",
                            )}
                          >
                            {engine.models.length}
                          </span>
                        ) : (
                          <span className="text-[10px] text-ink3">{t("models.notInstalled")}</span>
                        )}
                        {running ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: "var(--good)" }}
                            title={t("models.engineRunning")}
                          />
                        ) : null}
                      </span>
                    ),
                  };
                }),
              ]}
            />
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {downloads.length ? (
              <Button
                size="sm"
                variant="secondary"
                icon={wholeDownloading ? undefined : "download"}
                onClick={() => setDownloadsOpen(true)}
              >
                {wholeDownloading ? <Spinner size={11} /> : null}
                {t("models.downloadCenter")}
                {activeTasks.length ? ` ${activeTasks.length}` : ""}
              </Button>
            ) : null}
            <Button size="sm" variant="primary" icon="download" onClick={() => setHubOpen(true)}>
              {t("models.modelHub")}
            </Button>
            <IconButton
              size="iconMd"
              variant="ghost"
              icon="refresh"
              label={t("models.refresh")}
              onClick={() => void refresh()}
            />
          </div>
        </header>

        {installed.length === 0 ? (
          <Empty
            className="surface-card rounded-card px-5 py-10"
            icon="engines"
            title={t("models.noEnginesTitle")}
            detail={t("models.noEnginesDetail")}
            action={
              <Button variant="primary" size="sm" onClick={() => openSettingsSection("engines")}>
                {t("models.goEngineSettings")}
              </Button>
            }
          />
        ) : (
          <section className="surface-card rounded-card px-5 py-4">
            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                size="sm"
                value={query}
                onChange={setQuery}
                placeholder={t("models.searchModels")}
                clearLabel={t("common.clearSearch")}
                containerClassName="w-[200px]"
              />
              <Select
                size="sm"
                icon="filter"
                value={capability}
                onChange={setCapability}
                className="w-[124px]"
                options={[
                  { value: "all", label: t("models.capAll") },
                  ...CAPABILITY_FILTERS.map((item) => ({
                    value: item.id,
                    label: t(item.labelKey),
                  })),
                ]}
              />
              {filteredPairs.length !== pairs.length ? (
                <span className="ml-auto num font-mono text-[11px] text-ink3">
                  {filteredPairs.length} / {pairs.length}
                </span>
              ) : null}
            </div>

            {/* Library */}
            <div className="mt-3">
              {groups.length === 0 ? (
                <div className="py-10 text-center text-[11.5px] text-ink3">
                  {pairs.length === 0
                    ? t("models.engineNoWeights")
                    : t("models.noMatchModels")}
                </div>
              ) : (
                groups.map((group) => (
                  <div key={group.engine.id}>
                    {scope === "all" ? (
                      <div className="flex items-center gap-1.5 border-b border-line py-2 text-[10.5px] font-medium text-ink3">
                        <EngineMark
                          engine={group.engine.id}
                          accent={group.engine.accent}
                          size={12}
                        />
                        <span className="text-ink2">{group.engine.name}</span>
                        <span className="num font-mono">{group.rows.length}</span>
                        {group.engine.runtime.state !== "stopped" &&
                        group.engine.runtime.state !== "failed" ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                group.engine.runtime.state === "ready"
                                  ? "var(--good)"
                                  : "var(--warn)",
                            }}
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {group.rows.map((pair, index) => {
                      const key = keyOf(pair.engine.id, pair.model.id);
                      const open = expanded === key;
                      const current =
                        selectedEngineId === pair.engine.id &&
                        (pair.engine.runtime.model === pair.model.id ||
                          pair.engine.lastModel === pair.model.id);
                      return (
                        <div key={key}>
                          <ModelRowView
                            pair={pair}
                            index={index}
                            allEngines={scope === "all"}
                            open={open}
                            current={current}
                            loaded={pair.engine.runtime.model === pair.model.id}
                            imageDefault={
                              pair.model.capabilities.includes("image") &&
                              pair.engine.imageModel === pair.model.id
                            }
                            hidden={hidden.has(key)}
                            onToggle={() => setExpanded(open ? null : key)}
                          />
                          <Collapsible open={open}>
                            <ModelDetail
                              pair={pair}
                              current={current}
                              busy={busy === `use:${pair.engine.id}:${pair.model.id}`}
                              onUse={() => void useModel(pair.engine, pair.model)}
                              onReveal={() => void api.revealPath(pair.model.path)}
                              onToggleHidden={() => toggleHidden(pair)}
                              onDelete={() => setDeleteTarget(pair)}
                              onSettings={() => setSettingsTarget(pair)}
                              onDraft={
                                pair.engine.id === "splash"
                                  ? () => setDraftTarget(pair)
                                  : undefined
                              }
                            />
                          </Collapsible>
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>

      <HubSheet
        open={hubOpen}
        onClose={() => setHubOpen(false)}
        onManual={() => {
          setHubOpen(false);
          setManualOpen(true);
        }}
      />

      <CustomDownloadModal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        engines={installed}
        initialEngine={scope !== "all" ? scope : selectedEngineId ?? installed[0]?.id ?? ""}
        onStart={async (targets, repo, variant, shared, source) => {
          try {
            if (shared) {
              await api.downloadSharedModel(
                targets,
                repo,
                variant || null,
                null,
                source,
                true,
              );
              toast.info(t("models.manualSharedStart", { repo, count: targets.length }));
            } else {
              await api.downloadModel(targets[0], repo, variant || null, null, source, true);
              toast.info(t("models.manualStart", { repo }));
            }
            setManualOpen(false);
          } catch (error) {
            toast.error(errorMessage(error));
          }
        }}
      />

      <Modal
        open={downloadsOpen}
        onClose={() => setDownloadsOpen(false)}
        title={t("models.downloadCenter")}
        closeLabel={t("common.close")}
        width={480}
      >
        <div className="space-y-2">
          {downloads.length === 0 ? (
            <div className="py-8 text-center text-[11px] text-ink3">{t("models.noDownloads")}</div>
          ) : (
            downloads.map((task) => (
              <DownloadTaskCard
                key={task.id}
                task={task}
                engines={engines}
                onPause={() =>
                  void api.pauseDownload(task.id).catch((error) =>
                    toast.error(errorMessage(error)),
                  )
                }
                onResume={() =>
                  void api.resumeDownload(task.id).catch((error) =>
                    toast.error(errorMessage(error)),
                  )
                }
                onCancel={() =>
                  void api.cancelDownload(task.id).catch((error) =>
                    toast.error(errorMessage(error)),
                  )
                }
                onRemove={() =>
                  void api
                    .removeDownload(task.id)
                    .then(() => refresh())
                    .catch((error) => toast.error(errorMessage(error)))
                }
              />
            ))
          )}
        </div>
      </Modal>

      <ModelSettingsModal
        target={settingsTarget}
        onClose={() => setSettingsTarget(null)}
      />

      <DraftBindingModal target={draftTarget} onClose={() => setDraftTarget(null)} />

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget?.model.shared ? t("models.deleteSharedTitle") : t("models.deleteWeightsTitle")}
        closeLabel={t("common.close")}
        width={440}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              {t("models.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={busy === "delete"}
              onClick={() => void removeModel()}
            >
              {deleteTarget?.model.shared ? t("models.deleteSharedTitle") : t("models.delete")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {deleteTarget?.model.shared
            ? t("models.deleteSharedConfirm")
            : t("models.deleteWeightsConfirm")}
        </p>
        <div className="mt-2 space-y-1 rounded-lg bg-well px-2.5 py-2">
          <div className="font-mono text-[11px] text-ink">{deleteTarget?.model.id}</div>
          <div className="select-text break-all font-mono text-[9.5px] text-ink3">
            {deleteTarget?.model.path}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(switchTarget)}
        onClose={() => setSwitchTarget(null)}
        title={t("models.switchModelTitle")}
        closeLabel={t("common.close")}
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSwitchTarget(null)}>
              {t("models.cancel")}
            </Button>
            <Button
              variant="primary"
              loading={busy === "switch"}
              onClick={() => void confirmSwitch()}
            >
              {t("models.switchAction")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("models.switchConfirm", { engine: switchTarget?.engine.name ?? "" })}
        </p>
        <div className="mt-2 rounded-lg bg-well px-2.5 py-2 font-mono text-[11px] text-ink">
          {switchTarget?.model.id}
        </div>
      </Modal>
    </div>
  );
}

function ModelRowView({
  pair,
  index,
  allEngines,
  open,
  current,
  loaded,
  imageDefault,
  hidden,
  onToggle,
}: {
  pair: ModelPair;
  index: number;
  allEngines: boolean;
  open: boolean;
  current: boolean;
  loaded: boolean;
  imageDefault: boolean;
  hidden: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const { engine, model } = pair;
  const capabilities = capabilityNames(model).filter((key) => key !== "models.capChat");
  const lastUsed = engine.lastModel === model.id;
  return (
    <motion.button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: hidden ? 0.5 : 1, y: 0 }}
      transition={{
        delay: Math.min(index, 10) * 0.034,
        duration: 0.28,
        ease: easings.smooth,
      }}
      className="group relative flex w-full items-center gap-3 border-b border-line/65 px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-well/45"
    >
      {open ? (
        <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-accent" />
      ) : null}
      <FamilyMark id={model.id} hint={model.family} size={30} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-semibold text-ink">
            {displayModel(model.id)}
          </span>
          {model.quantization ? <Tag className="shrink-0">{model.quantization}</Tag> : null}
          {model.shared ? (
            <span className="shrink-0 rounded-full border border-line px-1.5 text-[9px] leading-[16px] text-ink3">
              {t("models.sharedTag")}
            </span>
          ) : null}
          {hidden ? (
            <span className="shrink-0 rounded-full border border-line px-1.5 text-[9px] leading-[16px] text-ink3">
              {t("models.dimmedTag")}
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[10.5px] text-ink3">
          {allEngines ? (
            <>
              <EngineMark engine={engine.id} accent={engine.accent} size={11} />
              <span className="shrink-0 text-ink2">{engine.name}</span>
              <span className="text-ink3/50">·</span>
            </>
          ) : null}
          <span className="shrink-0 font-mono">{bytes(model.bytes)}</span>
          {capabilities.length ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="truncate">{capabilities.map((key) => t(key)).join(" / ")}</span>
            </>
          ) : null}
          <span className="text-ink3/50">·</span>
          <span className="shrink-0">{relativeTime(model.modified)}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {current && loaded ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[10.5px] font-medium text-ink2">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-good" />
            {t("models.inUse")}
          </span>
        ) : imageDefault ? (
          <Pill tone="accent" className="h-[18px] px-1.5 text-[9.5px]">
            {t("models.imageDefaultTag")}
          </Pill>
        ) : lastUsed ? (
          <span className="text-[9.5px] text-ink3">{t("models.lastUsed")}</span>
        ) : null}
        <Icon
          name={open ? "chevronDown" : "chevronRight"}
          size={13}
          className={cx("text-ink3 transition-transform duration-150", open && "text-ink2")}
        />
      </div>
    </motion.button>
  );
}

/* ——— Expanded row: files and actions ——— */

function ModelDetail({
  pair,
  current,
  busy,
  onUse,
  onReveal,
  onToggleHidden,
  onDelete,
  onSettings,
  onDraft,
}: {
  pair: ModelPair;
  current: boolean;
  busy: boolean;
  onUse: () => void;
  onReveal: () => void;
  onToggleHidden: () => void;
  onDelete: () => void;
  onSettings: () => void;
  onDraft?: () => void;
}) {
  const { t } = useTranslation();
  const { engine, model } = pair;
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const menuButtonRef = useRef<HTMLDivElement>(null);

  // 展开行与滚动容器都会裁剪绝对定位的子元素，菜单必须 teleport 到 body；
  // 窗口一动位置就会失效，所以滚动或缩放时直接收起。
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menuOpen]);

  const runtime = engine.runtime;
  const loaded = runtime.model === model.id || runtime.loadedModels.includes(model.id);
  const speech = isSpeechModel(model);
  const imageDefault = model.capabilities.includes("image") && engine.imageModel === model.id;
  const capabilities = capabilityNames(model);

  const copyId = async () => {
    const ok = await copyText(model.id);
    if (ok) {
      toast.success(t("models.idCopied"));
    } else {
      toast.error(t("models.copyFailed"));
    }
  };

  return (
    <div className="border-b border-line/65 bg-well/25 px-2.5 pb-3 pt-3 sm:px-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {speech ? (
          <Pill className="h-[28px] px-2.5 text-[11px]">{t("models.speechModelPill")}</Pill>
        ) : model.capabilities.includes("image") ? (
          imageDefault ? (
            <Pill tone="accent" dot className="h-[28px] px-2.5 text-[11px]">
              {t("models.defaultImageModel")}
            </Pill>
          ) : (
            <Button size="sm" variant="primary" icon="image" loading={busy} onClick={onUse}>
              {t("models.setAsImageModel")}
            </Button>
          )
        ) : loaded && !current ? (
          <span className="inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap pr-1 text-[11.5px] font-medium text-ink2">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-good" />
            {t("models.loaded")}
          </span>
        ) : loaded ? null : (
          <Button size="sm" variant="primary" icon="play" loading={busy} onClick={onUse}>
            {t("models.useAction")}
          </Button>
        )}
        <Button size="sm" variant="secondary" icon="sliders" onClick={onSettings}>
          {t("models.modelSettings")}
        </Button>
        <Button size="sm" variant="secondary" icon="folder" onClick={onReveal}>
          {t("models.directory")}
        </Button>
        <div ref={menuButtonRef}>
          <IconButton
            size="iconMd"
            variant="secondary"
            icon="more"
            label={t("models.moreActions")}
            onClick={() => {
              if (!menuOpen) {
                const rect = menuButtonRef.current?.getBoundingClientRect();
                if (rect) {
                  setMenuAnchor({
                    top: rect.bottom + 6,
                    right: Math.max(8, window.innerWidth - rect.right),
                  });
                }
              }
              setMenuOpen((value) => !value);
            }}
          />
          {menuOpen && menuAnchor
            ? createPortal(
                <>
                  <div
                    className="fixed inset-0 z-[70]"
                    onMouseDown={() => setMenuOpen(false)}
                  />
                  <div
                    className="glass-panel animate-popover-in fixed z-[71] w-[190px] overflow-hidden rounded-[12px] p-1"
                    style={{ top: menuAnchor.top, right: menuAnchor.right }}
                  >
                    <MenuItem
                      icon="copy"
                      label={t("models.copyModelId")}
                      onClick={() => {
                        setMenuOpen(false);
                        void copyId();
                      }}
                    />
                    {onDraft ? (
                      <MenuItem
                        icon="spark"
                        label={t("models.dflashDraftHead")}
                        onClick={() => {
                          setMenuOpen(false);
                          onDraft();
                        }}
                      />
                    ) : null}
                    <MenuItem
                      icon="eye"
                      label={t("models.dimInList")}
                      onClick={() => {
                        setMenuOpen(false);
                        onToggleHidden();
                      }}
                    />
                    <MenuDivider />
                    <MenuItem
                      icon="trash"
                      label={t("models.deleteModel")}
                      danger
                      onClick={() => {
                        setMenuOpen(false);
                        onDelete();
                      }}
                    />
                  </div>
                </>,
                document.body,
              )
            : null}
        </div>
      </div>

      {/* 容器有 1120px 宽，元信息不跟着摊满：两列的标签与取值挨在一起才读得
          成对，路径也因此在宽窗口里不被截断。 */}
      <dl className="mt-3 grid max-w-[720px] grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[11.5px]">
        <dt className="text-ink3">{t("models.engineLabel")}</dt>
        <dd className="flex min-w-0 items-center gap-1.5 text-ink2">
          <EngineMark engine={engine.id} accent={engine.accent} size={12} />
          <span>{engine.name}</span>
          <span className="text-ink3">· {runtime.state === "ready" ? t("models.running") : stateText(runtime.state)}</span>
        </dd>
        <dt className="text-ink3">{t("models.capabilitiesLabel")}</dt>
        <dd className="flex flex-wrap gap-1">
          {capabilities.length ? (
            capabilities.map((key) => <Tag key={key}>{t(key)}</Tag>)
          ) : (
            <span className="text-ink3">—</span>
          )}
        </dd>
        <dt className="text-ink3">{t("models.weightsLabel")}</dt>
        <dd className="text-ink2">{model.shared ? t("models.sharedCopy") : t("models.enginePrivate")}</dd>
        <dt className="text-ink3">{t("models.pathLabel")}</dt>
        <dd className="select-text break-all font-mono text-[10px] leading-4 text-ink3">
          {model.path}
        </dd>
      </dl>
    </div>
  );
}

function stateText(state: string): string {
  switch (state) {
    case "starting":
    case "loading":
      return i18n.t("models.stateStarting");
    case "failed":
      return i18n.t("models.stateStartFailed");
    case "unreachable":
      return i18n.t("models.stateUnreachable");
    default:
      return i18n.t("models.stateStopped");
  }
}

/* ——— Per-model settings ——— */

/// Per-model settings, in their own dialog rather than parked on the page.
///
/// Three storage paths behind one interface:
///
/// - **The alias** is MIMI-level: it lives in `engines.json` and the gateway
///   resolves it in place of the model id, so every engine shows the same
///   field, a stopped engine hides nothing, and saving needs no restart.
/// - **oMLX** owns a settings API. The page reads and writes its store, so a
///   change made in oMLX's own web UI shows up here and the reverse.
/// - **Splash, MTPLX, MLX-Serve** take these as `serve` arguments, so the values
///   live in `engines.json` and land on the next launch.
///
/// Sampling defaults are in no path: every engine resolves them as "the
/// request wins" and MIMI's gateway sends all six on every request, so a
/// per-model value could never take effect. See docs/model-settings.md.
function ModelSettingsModal({
  target,
  onClose,
}: {
  target: ModelPair | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const refresh = useApp((state) => state.refresh);
  const engine = target?.engine ?? null;
  const model = target?.model ?? null;
  const isOmlx = engine?.id === "omlx";
  // oMLX keeps these settings behind its admin API, so a stopped engine has no
  // store to read. Say that plainly instead of showing a connection error. The
  // other engines store them in engines.json, which is readable while stopped.
  const omlxIdle =
    isOmlx &&
    engine?.runtime.state !== "ready" &&
    engine?.runtime.state !== "starting" &&
    engine?.runtime.state !== "loading";
  const [omlx, setOmlx] = useState<OmlxModelSettings | null>(null);
  const [fields, setFields] = useState<ModelSettingField[] | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  // The alias is MIMI-level state: `undefined` untouched, `null` cleared, a
  // string set. Loaded from engines.json whatever the engine's state is.
  const [alias, setAlias] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!engine || !model) return;
    if (omlxIdle) {
      setLoading(false);
      setError(null);
      setFields(null);
      setOmlx(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setFields(null);
    setOmlx(null);
    const load = isOmlx
      ? api.omlxModelSettings(engine.id).then((rows) => {
          const match = rows.find((item) => item.id === model.id);
          if (!match) {
            throw new Error(t("models.omlxModelMissing"));
          }
          if (!cancelled) setOmlx(match);
        })
      : api.modelSettingsFields(engine.id, model.id).then((rows) => {
          if (!cancelled) setFields(rows);
        });
    load
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // omlxIdle folds the engine's run state in: a dialog left open across a stop
    // has to notice there is no store to read any more.
  }, [engine?.id, model?.id, isOmlx, nonce, omlxIdle, engine?.runtime.state, target]);

  // The alias lives in engines.json, not in any engine's store, so it loads
  // and saves whatever the engine's state is — including a stopped oMLX.
  // Both values clear before loading: reopening on another model must not show
  // the previous model's alias while the new one is in flight.
  useEffect(() => {
    setAlias(null);
    setAliasDraft(undefined);
    if (!model) return;
    let cancelled = false;
    api
      .modelAlias(model.id)
      .then((next) => {
        if (!cancelled) setAlias(next);
      })
      .catch(() => {
        if (!cancelled) setAlias(null);
      });
    return () => {
      cancelled = true;
    };
  }, [model?.id]);

  // oMLX's current values live in its settings object; the other engines' in the
  // rows the backend returned, each already carrying its stored value.
  const current = useMemo<Record<string, unknown>>(() => {
    if (isOmlx) return (omlx?.settings ?? {}) as Record<string, unknown>;
    return Object.fromEntries((fields ?? []).map((field) => [field.key, field.value]));
  }, [isOmlx, omlx, fields]);

  // Only what the user changed is sent. oMLX's request model tells "field
  // absent" (leave it) apart from "field sent as null" (reset to its default),
  // so sending every field would silently reset the ones this dialog does not
  // show.
  const changed = useMemo(() => {
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (JSON.stringify(value) !== JSON.stringify(current[key])) {
        patch[key] = value;
      }
    }
    return patch;
  }, [draft, current]);

  const value = (key: string): unknown => (key in draft ? draft[key] : current[key]);
  const aliasDirty = aliasDraft !== undefined && aliasDraft !== alias;
  const dirty = Object.keys(changed).length > 0 || aliasDirty;

  const applyOmlxResult = (result: OmlxSettingsResult) => {
    // The save/update response normally carries the new settings. If upstream
    // ever answers without them, refetch rather than leave the dialog showing
    // the values the user just replaced.
    if (result.settings === null) {
      setNonce((count) => count + 1);
      return;
    }
    setOmlx((previous) =>
      previous ? { ...previous, settings: result.settings } : previous,
    );
  };

  const save = async () => {
    if (!engine || !model || !dirty) return;
    setSaving(true);
    try {
      if (aliasDirty) {
        await api.setModelAlias(model.id, aliasDraft ?? null);
        setAlias(aliasDraft ?? null);
      }
      const settingsChanged = Object.keys(changed).length > 0;
      if (isOmlx) {
        // A stopped oMLX has no store to write; the alias above already went
        // to engines.json, so there is nothing else to save.
        if (settingsChanged && !omlxIdle) {
          const result = await api.updateOmlxModelSettings(engine.id, model.id, changed);
          applyOmlxResult(result);
          // Saving is not applying. A speculative setting needs the model reloaded,
          // and a busy engine defers that; say which of those happened.
          if (result.reloadDeferred) {
            toast.warning(t("models.settingsSavedBusy"));
          } else {
            toast.success(
              result.requiresReload
                ? result.autoReloaded
                  ? t("models.settingsReloaded")
                  : t("models.settingsUnloaded")
                : t("models.settingsSaved"),
            );
          }
        }
      } else if (settingsChanged) {
        const next = await api.updateModelSettings(engine.id, model.id, changed);
        setFields(next);
        toast.success(
          engine.id === "mlx-serve"
            ? t("models.settingsSavedOnLoad")
            : t("models.settingsSavedOnRestart"),
        );
      }
      if (aliasDirty && !settingsChanged) {
        toast.success(t("models.aliasSaved"));
      }
      setDraft({});
      setAliasDraft(undefined);
      void refresh();
    } catch (reason) {
      toast.error(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (!engine || !model) return;
    setSaving(true);
    try {
      if (isOmlx) {
        const result = await api.resetOmlxModelSettings(engine.id, model.id);
        applyOmlxResult(result);
      } else {
        const next = await api.resetModelSettings(engine.id, model.id);
        setFields(next);
      }
      setDraft({});
      toast.success(t("models.defaultsRestored"));
      void refresh();
    } catch (reason) {
      toast.error(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    setDraft({});
    setAliasDraft(undefined);
    onClose();
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={close}
      title={t("models.modelSettings")}
      closeLabel={t("common.close")}
      width={560}
      footer={
        <>
          <span className="mr-auto flex items-center gap-1.5 text-[10.5px] text-ink3">
            {engine ? (
              <>
                <EngineMark engine={engine.id} accent={engine.accent} size={13} />
                <span className="truncate">{engine.name}</span>
              </>
            ) : null}
            {dirty ? (
              <>
                <span className="text-ink3/50">·</span>
                <span className="text-accent">{t("models.unsaved")}</span>
              </>
            ) : null}
          </span>
          <Button variant="ghost" onClick={close}>
            {t("models.close")}
          </Button>
          <Button
            variant="secondary"
            disabled={saving || loading || Boolean(error) || omlxIdle}
            onClick={() => void reset()}
          >
            {t("models.resetDefaults")}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!dirty || loading || Boolean(error) || (omlxIdle && !aliasDirty)}
            onClick={() => void save()}
          >
            {t("models.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-[10px] bg-well px-3 py-2">
          <div className="select-text break-all font-mono text-[11px] text-ink">
            {model?.id}
          </div>
        </div>

        {/* The alias is resolved by MIMI's gateway, not by any engine, so it
            sits above the engine-specific sections and is editable in every
            state — a stopped oMLX included. */}
        <SettingText
          label={t("models.modelAlias")}
          hint={t("models.modelAliasHint")}
          value={aliasDraft === undefined ? alias : aliasDraft}
          placeholder={model?.id}
          onChange={(next) => setAliasDraft(next)}
        />

        {omlxIdle ? (
          <SettingsNote>
            {t("models.omlxIdleNote", {
              where: t("models.omlxIdleWhereOmlx"),
            })}
          </SettingsNote>
        ) : loading ? (
          <div className="flex h-[140px] items-center justify-center text-[11px] text-ink3">
            <Spinner size={12} />
            <span className="ml-2">{t("models.loadingSettings")}</span>
          </div>
        ) : error ? (
          <div className="rounded-[9px] border border-bad/30 px-3 py-2 text-[10.5px] leading-4 text-bad">
            {error}
          </div>
        ) : isOmlx && omlx ? (
          <div className="space-y-4">
            <SettingsNote>
              {t("models.omlxSettingsNote")}
            </SettingsNote>

            <SettingGroup title={t("models.basicSettings")}>
              <SettingNumber
                label={t("models.contextWindow")}
                hint={
                  omlx.contextLength
                    ? t("models.contextHintNative", { length: omlx.contextLength })
                    : t("models.contextHintFollow")
                }
                value={value("max_context_window")}
                placeholder={t("models.followModel")}
                onChange={(next) =>
                  setDraft((patch) => ({ ...patch, max_context_window: next }))
                }
              />
              <SettingSwitch
                label={t("models.trustRemoteCode")}
                detail={t("models.trustRemoteCodeDetail")}
                value={value("trust_remote_code")}
                defaultValue={current["trust_remote_code"]}
                onChange={(next) =>
                  setDraft((patch) => ({ ...patch, trust_remote_code: next }))
                }
              />
            </SettingGroup>

            {/* Sampling defaults are deliberately absent. oMLX resolves them as
                request > model > global, and MIMI's gateway sends all six on
                every request (chat.rs and gateway.rs), so a per-model value here
                could never win. See docs/model-settings.md. */}
            <SettingGroup
              title={t("models.thinking")}
              detail={
                omlx.reasoningEfforts.length
                  ? t("models.thinkingSupported", { efforts: omlx.reasoningEfforts.join(" / ") })
                  : undefined
              }
            >
              <SettingSwitch
                label={t("models.enableThinking")}
                detail={
                  omlx.thinkingDefault == null
                    ? undefined
                    : omlx.thinkingDefault
                      ? t("models.thinkingDefaultOnHint")
                      : t("models.thinkingDefaultOffHint")
                }
                value={value("enable_thinking")}
                defaultValue={omlx.thinkingDefault}
                onChange={(next) =>
                  setDraft((patch) => ({ ...patch, enable_thinking: next }))
                }
              />
              <SettingNumber
                label={t("models.thinkingBudget")}
                hint={t("models.thinkingBudgetHint")}
                value={value("thinking_budget_tokens")}
                placeholder={t("models.unlimited")}
                onChange={(next) =>
                  setDraft((patch) => ({ ...patch, thinking_budget_tokens: next }))
                }
              />
              {/* oMLX only reads the budget when this is on, so setting a number
                  alone would be a field that changes nothing. */}
              <SettingSwitch
                label={t("models.enableThinkingBudget")}
                detail={t("models.thinkingBudgetDetail")}
                value={value("thinking_budget_enabled")}
                defaultValue={current["thinking_budget_enabled"]}
                onChange={(next) =>
                  setDraft((patch) => ({ ...patch, thinking_budget_enabled: next }))
                }
              />
            </SettingGroup>
          </div>
        ) : fields && engine ? (
          <div className="space-y-3">
            <SettingsNote>
              {engine.id === "mlx-serve"
                ? t("models.settingsNoteServe")
                : t("models.settingsNoteEngines")}
            </SettingsNote>
            <SettingGroup title={t("models.launchArgs")}>
              {fields.map((field) =>
                // An engine with no argument for a setting shows it greyed out and
                // says why, rather than hiding it: the user can see the capability
                // exists and what it lacks. Same rule oMLX's own UI follows.
                field.flag === null ? (
                  <div key={field.key} className="py-2 opacity-45">
                    <div className="text-[12px] font-medium text-ink2">{field.title}</div>
                    <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">
                      {t("models.noLaunchArg", { engine: engine.name })}
                    </div>
                  </div>
                ) : (
                  <EngineSettingField
                    key={field.key}
                    field={field}
                    value={value(field.key)}
                    onChange={(next) =>
                      setDraft((patch) => ({ ...patch, [field.key]: next }))
                    }
                  />
                ),
              )}
            </SettingGroup>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function SettingsNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-2 text-[10.5px] leading-4 text-ink3">
      <Icon name="info" size={12} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function SettingGroup({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink3">
          {title}
        </span>
        {detail ? <span className="text-[9.5px] text-ink3">{detail}</span> : null}
      </div>
      <div className="divide-y divide-line/60">{children}</div>
    </div>
  );
}

function EngineSettingField({
  field,
  value,
  onChange,
}: {
  field: ModelSettingField;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const { t } = useTranslation();
  const flag = field.flag ? (
    <span className="shrink-0 whitespace-nowrap rounded-[4px] bg-well px-1 py-0.5 font-mono text-[8.5px] text-ink3">
      {field.flag}
    </span>
  ) : null;

  if (field.boolean) {
    return (
      <div className="flex items-start justify-between gap-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-ink2">
            <span className="whitespace-nowrap">{field.title}</span>
            {flag}
          </div>
          <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{field.detail}</div>
        </div>
        <Switch
          checked={value === true}
          onChange={(next) => onChange(next)}
          label={field.title}
        />
      </div>
    );
  }

  if (field.key === "reasoningEffort") {
    return (
      <div className="flex items-start justify-between gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-ink2">
            <span className="whitespace-nowrap">{field.title}</span>
            {flag}
          </div>
          <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{field.detail}</div>
        </div>
        <Select
          value={typeof value === "string" ? value : ""}
          onChange={(next) => onChange(next === "" ? null : next)}
          options={[
            { value: "", label: t("models.followModel") },
            { value: "low", label: "low" },
            { value: "medium", label: "medium" },
            { value: "high", label: "high" },
            { value: "xhigh", label: "xhigh" },
          ]}
          size="sm"
          className="w-[112px] shrink-0"
        />
      </div>
    );
  }

  const numeric = field.key === "maxTokens" || field.key === "thinkingBudget";
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-ink2">
          <span className="whitespace-nowrap">{field.title}</span>
          {flag}
        </div>
        <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{field.detail}</div>
      </div>
      <Input
        type={numeric ? "number" : "text"}
        value={value == null ? "" : String(value)}
        placeholder={field.key === "contextWindow" ? t("models.exampleContext") : t("models.followModel")}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") {
            onChange(null);
          } else if (numeric) {
            const parsed = Number(raw);
            onChange(Number.isNaN(parsed) ? null : parsed);
          } else {
            onChange(raw);
          }
        }}
        className="!h-[30px] !w-[118px] shrink-0 text-right font-mono text-[11px]"
      />
    </div>
  );
}

/// A numeric setting. An empty field means unset, sent as `null` so oMLX resets
/// it to its default rather than leaving the previous value in place.
function SettingNumber({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  value: unknown;
  placeholder?: string;
  onChange: (next: number | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-ink2">{label}</div>
        {hint ? <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{hint}</div> : null}
      </div>
      <Input
        type="number"
        value={value == null ? "" : String(value)}
        placeholder={placeholder ?? t("models.followModel")}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === "" ? null : Number(raw));
        }}
        className="!h-[30px] !w-[118px] shrink-0 text-right font-mono text-[11px]"
      />
    </div>
  );
}

function SettingText({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  value: unknown;
  placeholder?: string;
  onChange: (next: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="py-2.5">
      <div className="text-[12px] font-medium text-ink2">{label}</div>
      {hint ? <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{hint}</div> : null}
      <Input
        value={value == null ? "" : String(value)}
        placeholder={placeholder ?? t("models.followModel")}
        onChange={(event) => {
          const raw = event.target.value.trim();
          onChange(raw === "" ? null : raw);
        }}
        className="mt-1.5 !h-[30px] w-full font-mono text-[11px]"
      />
    </div>
  );
}

function SettingSwitch({
  label,
  detail,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  detail?: string;
  value: unknown;
  defaultValue: unknown;
  /// A switch can only turn a setting on or off; going back to "unset" is the
  /// reset button's job, not this control's.
  onChange: (next: boolean) => void;
}) {
  // An unset tri-state renders as the default but stays unset until touched:
  // writing the default into the store would make "follow the default"
  // indistinguishable from "explicitly set to this".
  const effective = value == null ? defaultValue === true : Boolean(value);
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-ink2">{label}</div>
        {detail ? <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{detail}</div> : null}
      </div>
      <Switch checked={effective} onChange={onChange} label={label} />
    </div>
  );
}

/* ——— Dialogs ——— */

function DownloadTaskCard({
  task,
  engines,
  onPause,
  onResume,
  onCancel,
  onRemove,
}: {
  task: DownloadTask;
  engines: EngineView[];
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const fraction = task.total > 0 ? task.received / task.total : 0;
  // Remaining-time estimate: the backend's smoothed transfer rate over the
  // bytes still ahead. Null until the first sample lands and while paused or
  // verifying, where no network rate exists.
  const etaSeconds =
    task.state === "downloading" && task.speed > 0 && task.total > task.received
      ? (task.total - task.received) / task.speed
      : null;
  const active = task.state === "downloading" || task.state === "pending";
  const resumable =
    task.state === "paused" || task.state === "failed" || task.state === "cancelled";
  // Status pill label; null for a plain in-flight download, where the
  // progress bar, byte counts and rate already convey "downloading".
  const status =
    task.state === "downloading"
      ? task.phase === "verifying"
        ? t("models.verifying")
        : task.updating
          ? t("models.updating")
          : null
      : task.state === "paused"
        ? t("models.paused")
        : task.state === "done"
          ? task.updating
            ? task.total === 0
              ? t("models.upToDate")
              : t("models.updateDone")
            : t("models.done")
          : task.state === "failed"
            ? task.updating
              ? t("models.updateFailed")
              : t("models.failed")
            : task.state === "cancelled"
              ? t("models.cancelled")
              : t("models.waiting");
  const statusTone =
    task.state === "done"
      ? "good"
      : task.state === "failed"
        ? "bad"
        : task.state === "paused"
          ? "warn"
          : "neutral";
  return (
    <div className="rounded-[10px] border border-line px-3 py-2.5">
      <div className="flex items-center gap-2">
        <MarqueeText text={task.model} className="text-[11.5px] font-medium text-ink" />
        {task.source === "modelScope" ? (
          <Pill tone="info" className="h-[17px] px-1.5 text-[8.5px]">
            ModelScope
          </Pill>
        ) : null}
        {task.shared?.length ? (
          <Pill tone="neutral" className="h-[17px] px-1.5 text-[8.5px]">
            {task.shared.length === engines.length
              ? t("models.sharedWithAll")
              : t("models.sharedWith", {
                  engines: task.shared
                    .map((id) => engines.find((engine) => engine.id === id)?.name ?? id)
                    .join("/"),
                })}
          </Pill>
        ) : null}
        {task.updating ? (
          <Pill tone="info" className="h-[17px] px-1.5 text-[8.5px]">
            {t("models.incrementalUpdate")}
          </Pill>
        ) : null}
        {status === null ? null : (
          <Pill tone={statusTone} className="ml-auto">
            {status}
          </Pill>
        )}
      </div>
      <div className="mt-1 flex items-center gap-2 text-[10px] text-ink3">
        <span className="font-mono">
          {task.state === "done" && task.updating && task.total === 0
            ? t("models.noFileChanges")
            : task.phase === "verifying" && task.total === 0
              ? t("models.verifyingHint")
              : `${bytes(task.received)} / ${bytes(task.total)}`}
        </span>
        {task.state === "done" && task.updating && task.total === 0 ? null : (
          <span className="font-mono">{Math.round(fraction * 100)}%</span>
        )}
        {etaSeconds === null ? null : (
          <span className="font-mono">
            {t("models.etaRemaining", { time: eta(etaSeconds) })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {active ? <IconButton icon="pause" label={t("models.pause")} onClick={onPause} /> : null}
          {resumable ? <IconButton icon="play" label={t("models.resume")} onClick={onResume} /> : null}
          {active || task.state === "paused" ? (
            <IconButton icon="close" label={t("models.cancel")} onClick={onCancel} />
          ) : (
            <IconButton icon="trash" label={t("models.clearRecord")} onClick={onRemove} />
          )}
        </div>
      </div>
      {/* Bar and error slot stay mounted in every state: dropping the bar on
          "done" or popping an error line on "failed" resizes this card and
          shoves every card below it. A finished download keeps a full bar;
          the error slot reserves one line and stays empty until there is an
          error to show. */}
      <Progress value={fraction} className="mt-1.5 h-1" />
      <div className="mt-1 min-h-[14px] text-[10px] leading-[14px] text-bad">
        {task.error}
      </div>
    </div>
  );
}

function DraftBindingModal({
  target,
  onClose,
}: {
  target: ModelPair | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const refresh = useApp((state) => state.refresh);
  const [options, setOptions] = useState<DraftOptions | null>(null);
  const [choice, setChoice] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOptions(null);
    void api
      .draftOptions(target.engine.id, target.model.id)
      .then((data) => {
        if (cancelled) return;
        setOptions(data);
        setChoice(
          data.current === "off"
            ? "off"
            : data.current === "custom" && data.selectedPath
              ? data.selectedPath
              : "auto",
        );
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const save = async () => {
    if (!target) return;
    setSaving(true);
    try {
      await api.setDraftAssignment(target.engine.id, target.model.id, choice);
      const running =
        target.engine.runtime.state !== "stopped" &&
        target.engine.runtime.model === target.model.id;
      toast.success(
        running
          ? t("models.draftSavedRunning")
          : t("models.draftSaved"),
      );
      await refresh();
      onClose();
    } catch (reason) {
      toast.error(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const dflashOff = target?.engine.tuning.dflash === false;
  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={t("models.dflashDraftHead")}
      closeLabel={t("common.close")}
      width={540}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("models.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!options?.editable || loading || Boolean(error)}
            onClick={() => void save()}
          >
            {t("models.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg bg-well px-3 py-2">
          <div className="text-[10px] text-ink3">{t("models.mainModel")}</div>
          <div className="mt-0.5 select-text break-all font-mono text-[11px] text-ink">
            {target?.model.id}
          </div>
        </div>

        {dflashOff ? (
          <div className="flex gap-2 rounded-[9px] border border-warn/30 bg-warn/5 px-3 py-2 text-[10.5px] leading-4 text-ink2">
            <Icon name="warning" size={13} className="mt-0.5 shrink-0 text-warn" />
            {t("models.dflashOffNote")}
          </div>
        ) : null}

        {loading ? (
          <div className="flex h-[160px] items-center justify-center text-[11px] text-ink3">
            <Spinner size={12} />
            <span className="ml-2">{t("models.findingDraftHeads")}</span>
          </div>
        ) : error ? (
          <div className="rounded-[9px] border border-bad/30 px-3 py-2 text-[10.5px] text-bad">
            {error}
          </div>
        ) : options ? (
          options.editable ? (
            <div className="space-y-3">
              {options.note ? (
                <div className="flex gap-2 rounded-[9px] border border-line bg-well/40 px-3 py-2 text-[10px] leading-4 text-ink2">
                  <Icon name="info" size={12} className="mt-0.5 shrink-0 text-ink3" />
                  {options.note}
                </div>
              ) : null}
              <div className="space-y-1">
                <DraftChoiceRow
                  selected={choice === "auto"}
                  title={t("models.auto")}
                  detail={
                    options.automatic
                      ? `${options.automatic.label} · ${options.automatic.path}`
                      : t("models.noDraftHeadsDetail")
                  }
                  onClick={() => setChoice("auto")}
                />
                <DraftChoiceRow
                  selected={choice === "off"}
                  title={t("models.noDraftHead")}
                  detail={t("models.noDraftHeadDetail")}
                  onClick={() => setChoice("off")}
                />
              </div>
              {options.options.length > 0 ? (
                <div>
                  <div className="mb-1.5 text-[10.5px] font-semibold text-ink">
                    {t("models.otherDraftHeads")}
                  </div>
                  <div className="max-h-[220px] space-y-1 overflow-y-auto overflow-x-hidden pr-1">
                    {options.options.map((option) => (
                      <DraftChoiceRow
                        key={option.id}
                        selected={choice === option.path}
                        title={option.label}
                        detail={`${option.path} · ${bytes(option.bytes)}`}
                        onClick={() => setChoice(option.path)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
              <p className="text-[10px] leading-4 text-ink3">
                {t("models.draftBindingNote")}
              </p>
            </div>
          ) : (
            <div className="rounded-[9px] border border-line px-3 py-3 text-[10.5px] leading-5 text-ink3">
              {options.note ?? t("models.draftNotBindable")}
              {options.automatic ? (
                <div className="mt-2 select-text break-all rounded-md bg-well px-2 py-1.5 font-mono text-[9.5px] text-ink2">
                  {t("models.autoPrefix", { path: options.automatic.path })}
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </div>
    </Modal>
  );
}

function DraftChoiceRow({
  selected,
  title,
  detail,
  onClick,
}: {
  selected: boolean;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex w-full items-start gap-2.5 rounded-[9px] border px-3 py-2.5 text-left",
        selected
          ? "border-accent-line bg-accent-soft"
          : "border-line hover:border-line-strong",
      )}
    >
      <span
        className={cx(
          "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
          selected ? "border-accent bg-accent text-on-accent" : "border-line-strong",
        )}
      >
        {selected ? <Icon name="check" size={8} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-medium text-ink">{title}</span>
        <span className="mt-0.5 block select-text break-all font-mono text-[9.5px] leading-4 text-ink3">
          {detail}
        </span>
      </span>
    </button>
  );
}

function CustomDownloadModal({
  open,
  onClose,
  engines,
  initialEngine,
  onStart,
}: {
  open: boolean;
  onClose: () => void;
  engines: EngineView[];
  initialEngine: string;
  onStart: (
    engines: string[],
    repo: string,
    variant: string,
    shared: boolean,
    source: DownloadSource,
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  const hubSource = useApp((state) => state.snapshot?.settings.hubSource);
  const updateSettings = useApp((state) => state.updateSettings);
  const [engine, setEngine] = useState(initialEngine);
  const [source, setSource] = useState<DownloadSource>(
    hubSource === "hfMirror" || hubSource === "modelScope" ? hubSource : "huggingFace",
  );
  const [shared, setShared] = useState(false);
  const [sharedTargets, setSharedTargets] = useState<string[]>([]);
  const [repo, setRepo] = useState("");
  const [variant, setVariant] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setEngine(initialEngine);
      const stored = hubSource;
      setSource(
        stored === "hfMirror" || stored === "modelScope" ? stored : "huggingFace",
      );
      setShared(false);
      setSharedTargets(initialEngine ? [initialEngine] : []);
      setRepo("");
      setVariant("");
    }
  }, [open, initialEngine]);

  useEffect(() => {
    if (!shared && source === "modelScope" && engine === "splash") {
      setEngine(engines.find((row) => row.id !== "splash")?.id ?? "");
    }
  }, [shared, source, engine, engines]);

  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(
    repo.trim(),
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("models.manualRepoTitle")}
      closeLabel={t("common.close")}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("models.cancel")}
          </Button>
          <Button
            variant="primary"
            icon="download"
            loading={busy}
            disabled={!valid || (shared ? sharedTargets.length === 0 : !engine)}
            onClick={async () => {
              setBusy(true);
              try {
                await onStart(
                  shared ? sharedTargets : [engine],
                  repo.trim(),
                  variant.trim(),
                  shared,
                  source,
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("models.startDownload")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("models.modelSource")}>
          <Segmented
            value={source}
            onChange={(next) => {
              const value = next as DownloadSource;
              setSource(value);
              void updateSettings({ hubSource: value });
            }}
            options={[
              { value: "huggingFace", label: "Hugging Face" },
              { value: "hfMirror", label: "HF-Mirror" },
              { value: "modelScope", label: "ModelScope" },
            ]}
          />
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-well/30 px-3 py-2.5">
          <div>
            <div className="text-[11.5px] font-medium text-ink">{t("models.shareWeightsTitle")}</div>
            <div className="mt-0.5 text-[10px] leading-4 text-ink3">
              {t("models.shareWeightsDetail")}
            </div>
          </div>
          <Switch
            checked={shared}
            onChange={(next) => {
              setShared(next);
              if (next && sharedTargets.length === 0 && engine) {
                setSharedTargets([engine]);
              }
            }}
            label={t("models.sharedDownload")}
          />
        </div>
        {shared ? (
          <Field label={t("models.grantEngines")}>
            <div className="flex flex-wrap gap-1.5">
              {engines.map((row) => {
                const selected = sharedTargets.includes(row.id);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      setSharedTargets((current) =>
                        current.includes(row.id)
                          ? current.filter((id) => id !== row.id)
                          : [...current, row.id],
                      )
                    }
                    className={cx(
                      "inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium",
                      selected
                        ? "border-accent-line bg-accent-soft text-ink"
                        : "border-line text-ink2 hover:border-line-strong",
                    )}
                  >
                    <EngineMark engine={row.id} accent={row.accent} size={16} />
                    {row.name}
                    {selected ? (
                      <Icon name="check" size={10} className="text-accent" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </Field>
        ) : (
          <Field label={t("models.downloadToEngine")}>
            <Segmented
              value={engine}
              onChange={setEngine}
              options={engines
                .filter((row) => source !== "modelScope" || row.id !== "splash")
                .map((row) => ({ value: row.id, label: row.name }))}
            />
          </Field>
        )}
        <Field
          label={source === "modelScope" ? t("models.modelScopeRepo") : t("models.hfRepo")}
          hint={valid || !repo ? "owner/name" : t("models.repoFormatHint")}
        >
          <Input
            autoFocus
            value={repo}
            placeholder={
              source === "modelScope"
                ? "Qwen/Qwen3-8B-GGUF"
                : "mlx-community/Qwen3-8B-4bit"
            }
            onChange={(event) => setRepo(event.target.value)}
          />
        </Field>
        <Field label={t("models.ggufQuant")} hint={t("models.ggufQuantHint")}>
          <Input
            value={variant}
            placeholder="UD-Q4_K_M"
            onChange={(event) => setVariant(event.target.value)}
          />
        </Field>
        <p className="text-[10.5px] leading-4 text-ink3">
          {shared
            ? t("models.noteShared")
            : source === "modelScope"
              ? t("models.noteModelScope")
              : t("models.noteEngine")}
        </p>
      </div>
    </Modal>
  );
}
