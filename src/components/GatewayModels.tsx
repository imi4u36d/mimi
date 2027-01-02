// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  Callout,
  Card,
  CodeBlock,
  CopyButton,
  cx,
  Empty,
  Icon,
  Input,
  Modal,
  Pill,
  ScrollArea,
  SearchInput,
  Segmented,
  Switch,
} from "midou-ui";

import { api, errorMessage } from "../lib/api";
import {
  CAPABILITY_LABEL_KEYS,
  capabilityLabelKeys,
} from "../lib/capabilities";
import { displayModel } from "../lib/format";
import { toast } from "../lib/toast";
import type { EngineView, ModelRow, Settings } from "../lib/types";
import { EngineMark } from "./Brand";
import { FamilyMark } from "./FamilyMark";

type Dialect = "openai" | "anthropic";

interface CatalogEntry {
  engine: EngineView;
  model: ModelRow;
}

interface EngineGroup {
  engine: EngineView;
  entries: CatalogEntry[];
}

const CAPABILITY_FILTER_ORDER = [
  "models.capChat",
  "models.capVision",
  "models.capImage",
  "models.capVideo",
  "models.capSpeech",
  "models.cap3d",
];

/// Mirrors the gateway's model catalog: installed engines only, the active
/// engine first, then the remaining engines by id, keeping the first row for a
/// model id shared by several engines. Every gateway route resolves against
/// that same order, so the preview and the list must not invent another one.
function buildCatalog(engines: EngineView[]): CatalogEntry[] {
  const installed = engines.filter((engine) => engine.installed);
  const ordered = [...installed].sort((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const seen = new Set<string>();
  const entries: CatalogEntry[] = [];
  for (const engine of ordered) {
    for (const model of engine.models) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      entries.push({ engine, model });
    }
  }
  return entries;
}

/// Persist only installed ids, in catalog order, and collapse back to `null`
/// when every installed model is on so future installs follow the default
/// "all exposed" behaviour again.
function exposurePayload(next: Set<string>, allIds: string[]): string[] | null {
  if (allIds.every((id) => next.has(id))) return null;
  return allIds.filter((id) => next.has(id));
}

function previewModelsJson(
  dialect: Dialect,
  entries: CatalogEntry[],
  aliases: Record<string, string>,
): string {
  if (dialect === "openai") {
    const data = entries.map(({ engine, model }) => {
      const alias = aliases[model.id] ?? null;
      const entry: Record<string, unknown> = {
        id: model.id,
        object: "model",
        created: 1767225600,
        owned_by: engine.id,
        mimi: {
          engine: engine.id,
          loaded: engine.runtime.loadedModels.includes(model.id),
          active: engine.active,
          alias,
        },
        capabilities: model.capabilities,
      };
      if (alias) {
        entry.display_name = alias;
        entry.name = alias;
      }
      return entry;
    });
    return JSON.stringify({ object: "list", data }, null, 2);
  }
  const data = entries.map(({ model }) => ({
    type: "model",
    id: model.id,
    display_name: aliases[model.id] ?? model.id,
    created_at: "2026-01-01T00:00:00Z",
  }));
  return JSON.stringify(
    {
      data,
      has_more: false,
      first_id: data[0]?.id ?? null,
      last_id: data[data.length - 1]?.id ?? null,
    },
    null,
    2,
  );
}

function previewCurl(dialect: Dialect, baseUrl: string, callName: string): string {
  if (dialect === "openai") {
    return [
      `curl ${baseUrl}/chat/completions \\`,
      "  -H 'Content-Type: application/json' \\",
      `  -d '{"model":"${callName}","messages":[{"role":"user","content":"你好"}]}'`,
    ].join("\n");
  }
  return [
    `curl ${baseUrl}/messages \\`,
    "  -H 'Content-Type: application/json' \\",
    "  -H 'x-api-key: local' \\",
    "  -H 'anthropic-version: 2023-06-01' \\",
    `  -d '{"model":"${callName}","max_tokens":512,"messages":[{"role":"user","content":"你好"}]}'`,
  ].join("\n");
}

export function GatewayModels({
  settings,
  engines,
  baseUrl,
  updateSettings,
}: {
  settings: Settings;
  engines: EngineView[];
  baseUrl: string;
  updateSettings: (patch: Partial<Settings>) => Promise<boolean>;
}) {
  const { t } = useTranslation();

  const [query, setQuery] = useState("");
  const [capability, setCapability] = useState("all");
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState("");
  const [aliasError, setAliasError] = useState("");
  const [aliasSaving, setAliasSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [dialect, setDialect] = useState<Dialect>("openai");
  const searchRef = useRef<HTMLInputElement>(null);
  const aliasInputRef = useRef<HTMLInputElement>(null);

  const catalog = useMemo(() => buildCatalog(engines), [engines]);
  const allIds = useMemo(() => catalog.map(({ model }) => model.id), [catalog]);
  const exposed = useMemo(() => {
    if (settings.gatewayExposedModels === null) return new Set(allIds);
    return new Set(settings.gatewayExposedModels);
  }, [settings.gatewayExposedModels, allIds]);
  const exposedCount = catalog.reduce(
    (count, { model }) => count + (exposed.has(model.id) ? 1 : 0),
    0,
  );
  const engineCount = new Set(catalog.map(({ engine }) => engine.id)).size;

  useEffect(() => {
    let alive = true;
    void api
      .modelAliases()
      .then((map) => {
        if (alive) setAliases(map);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (editingId) aliasInputRef.current?.focus();
  }, [editingId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        previewOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewOpen]);

  const filterOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { model } of catalog) {
      for (const key of capabilityLabelKeys(model)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const known = new Set<string>(Object.values(CAPABILITY_LABEL_KEYS));
    const ordered = CAPABILITY_FILTER_ORDER.filter(
      (key) => (counts.get(key) ?? 0) > 0,
    );
    for (const key of known) {
      if (!ordered.includes(key) && (counts.get(key) ?? 0) > 0) ordered.push(key);
    }
    return [
      { value: "all", label: t("models.all"), count: catalog.length },
      ...ordered.map((key) => ({
        value: key,
        label: t(key),
        count: counts.get(key) ?? 0,
      })),
    ];
  }, [catalog, t]);

  useEffect(() => {
    if (
      capability !== "all" &&
      !filterOptions.some((option) => option.value === capability)
    ) {
      setCapability("all");
    }
  }, [filterOptions, capability]);

  const filterActive = query.trim() !== "" || capability !== "all";
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return catalog.filter(({ engine, model }) => {
      if (
        capability !== "all" &&
        !capabilityLabelKeys(model).includes(capability)
      ) {
        return false;
      }
      if (!needle) return true;
      const alias = aliases[model.id] ?? "";
      return [
        model.id,
        model.name,
        displayModel(model.id),
        alias,
        engine.name,
        engine.id,
      ].some((value) => value && value.toLowerCase().includes(needle));
    });
  }, [catalog, capability, query, aliases]);

  const groups = useMemo(() => {
    const byEngine = new Map<string, EngineGroup>();
    const rows: EngineGroup[] = [];
    for (const entry of visible) {
      let group = byEngine.get(entry.engine.id);
      if (!group) {
        group = { engine: entry.engine, entries: [] };
        byEngine.set(entry.engine.id, group);
        rows.push(group);
      }
      group.entries.push(entry);
    }
    return rows;
  }, [visible]);

  const cancelAliasEdit = () => {
    setEditingId(null);
    setAliasError("");
  };

  const commitExposure = async (
    next: Set<string>,
    message: string,
    tone: "good" | "info",
  ) => {
    const previous = settings.gatewayExposedModels;
    const ok = await updateSettings({
      gatewayExposedModels: exposurePayload(next, allIds),
    });
    if (!ok) return;
    toast({
      tone,
      title: message,
      action: {
        label: t("settings.exposedUndo"),
        onClick: () => {
          void updateSettings({ gatewayExposedModels: previous });
        },
      },
    });
  };

  const toggleModel = (model: ModelRow, next: boolean) => {
    const set = new Set(exposed);
    if (next) set.add(model.id);
    else set.delete(model.id);
    const name = displayModel(model.id);
    void commitExposure(
      set,
      t(next ? "settings.exposedOn" : "settings.exposedOff", { model: name }),
      next ? "good" : "info",
    );
  };

  const openDisabled =
    visible.length === 0 ||
    visible.every(({ model }) => exposed.has(model.id));
  const closeDisabled =
    visible.length === 0 ||
    visible.every(({ model }) => !exposed.has(model.id));

  const bulkSet = (next: boolean) => {
    const changed = visible.filter(
      ({ model }) => exposed.has(model.id) !== next,
    );
    if (!changed.length) return;
    const set = new Set(exposed);
    for (const { model } of changed) {
      if (next) set.add(model.id);
      else set.delete(model.id);
    }
    void commitExposure(
      set,
      t(next ? "settings.exposedOpened" : "settings.exposedClosed", {
        count: changed.length,
      }),
      next ? "good" : "info",
    );
  };

  const exposeAll = () => {
    if (catalog.length === 0 || exposedCount === catalog.length) return;
    void commitExposure(
      new Set(allIds),
      t("settings.exposedOpened", { count: catalog.length - exposedCount }),
      "good",
    );
  };

  const clearFilters = () => {
    cancelAliasEdit();
    setQuery("");
    setCapability("all");
    searchRef.current?.focus();
  };

  const startAliasEdit = (model: ModelRow) => {
    setEditingId(model.id);
    setAliasDraft(aliases[model.id] ?? "");
    setAliasError("");
  };

  const saveAlias = async (model: ModelRow) => {
    if (aliasSaving) return;
    const draft = aliasDraft.trim();
    const current = (aliases[model.id] ?? "").trim();
    if (draft === current) {
      cancelAliasEdit();
      return;
    }
    if (draft && draft.toLowerCase() === model.id.trim().toLowerCase()) {
      setAliasError(t("settings.exposedAliasSameAsId"));
      return;
    }
    setAliasSaving(true);
    try {
      await api.setModelAlias(model.id, draft || null);
      setAliases((previous) => {
        const next = { ...previous };
        if (draft) next[model.id] = draft;
        else delete next[model.id];
        return next;
      });
      setEditingId(null);
      setAliasError("");
      if (draft) {
        toast.success(t("models.aliasSaved"));
      } else {
        toast.success(
          t("settings.exposedAliasCleared", { model: displayModel(model.id) }),
        );
      }
    } catch (error) {
      setAliasError(errorMessage(error));
    } finally {
      setAliasSaving(false);
    }
  };

  const exposedEntries = catalog.filter(({ model }) => exposed.has(model.id));
  const modelsUrl = `${baseUrl}/models`;
  const modelsJson = previewModelsJson(dialect, exposedEntries, aliases);
  const chatEntry = exposedEntries.find(({ model }) =>
    model.capabilities.includes("chat"),
  );
  const callName = chatEntry
    ? aliases[chatEntry.model.id] || chatEntry.model.id
    : "";
  const chatUrl =
    dialect === "openai"
      ? `${baseUrl}/chat/completions`
      : `${baseUrl}/messages`;
  const curl = chatEntry ? previewCurl(dialect, baseUrl, callName) : "";

  const dialectOptions: Array<{ value: Dialect; label: string }> = [
    { value: "openai", label: "OpenAI" },
    { value: "anthropic", label: "Anthropic" },
  ];

  return (
    <section
      aria-labelledby="gateway-models-title"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="mb-2.5 flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-2 px-0.5">
        <div className="min-w-0">
          <h3
            id="gateway-models-title"
            className="text-[13px] font-semibold tracking-[-0.01em] text-ink"
          >
            {t("settings.exposedModels")}
          </h3>
          <p className="mt-0.5 text-[11.5px] leading-[1.45] text-ink3">
            {t("settings.exposedModelsDetail")}
          </p>
        </div>
        <Pill
          tone={exposedCount === 0 ? "warn" : "accent"}
          dot
          className="num shrink-0 font-medium"
        >
          {t("settings.exposedCount", {
            exposed: exposedCount,
            total: catalog.length,
          })}
        </Pill>
      </div>

      <Card
        padding="none"
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-line px-4 py-3">
          <SearchInput
            ref={searchRef}
            size="sm"
            value={query}
            onChange={(value) => {
              if (editingId) cancelAliasEdit();
              setQuery(value);
            }}
            placeholder={t("settings.exposedSearch")}
            clearLabel={t("common.clearSearch")}
            containerClassName="w-[230px] max-w-full"
          />
          <div className="ml-auto min-w-0 max-w-full overflow-x-auto [&::-webkit-scrollbar]:hidden">
            <Segmented
              size="sm"
              value={capability}
              onChange={(value: string) => {
                if (editingId) cancelAliasEdit();
                setCapability(value);
              }}
              options={filterOptions.map((option) => ({
                value: option.value,
                label: (
                  <span className="flex items-center gap-1.5">
                    <span>{option.label}</span>
                    <span
                      className={cx(
                        "num font-mono text-[10px]",
                        capability === option.value
                          ? "text-accent"
                          : "text-ink3",
                      )}
                    >
                      {option.count}
                    </span>
                  </span>
                ),
              }))}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-well/40 px-4 py-1.5 text-[11px] text-ink3 dark:bg-white/[0.022]">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="num truncate font-mono">
              {filterActive
                ? t("settings.exposedFiltered", {
                    shown: visible.length,
                    total: catalog.length,
                  })
                : t("settings.exposedMeta", {
                    models: catalog.length,
                    engines: engineCount,
                  })}
            </span>
            {filterActive ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={clearFilters}
                className="!h-[20px] !px-1 !text-[11px] !text-accent"
              >
                {t("settings.exposedClearFilter")}
              </Button>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="ghost"
              disabled={openDisabled}
              onClick={() => bulkSet(true)}
              className="!h-[24px] !px-1.5 !text-[11.5px] !text-accent hover:!bg-accent-soft"
            >
              {t(
                filterActive
                  ? "settings.exposedOpenFiltered"
                  : "settings.exposedOpenAll",
              )}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={closeDisabled}
              onClick={() => bulkSet(false)}
              className="!h-[24px] !px-1.5 !text-[11.5px]"
            >
              {t(
                filterActive
                  ? "settings.exposedCloseFiltered"
                  : "settings.exposedCloseAll",
              )}
            </Button>
          </div>
        </div>

        {exposedCount === 0 && catalog.length > 0 ? (
          <Callout
            tone="warn"
            size="sm"
            title={t("settings.exposedEmptyTitle")}
            description={t("settings.exposedEmptyDetail")}
            action={
              <Button size="xs" variant="soft" onClick={exposeAll}>
                {t("settings.exposedOpenAll")}
              </Button>
            }
            className="m-3 shrink-0"
          />
        ) : null}

        <ScrollArea size="sm" fade="vertical" className="min-h-0 flex-1">
          {catalog.length === 0 ? (
            <Empty
              size="sm"
              icon="models"
              title={t("settings.exposedNoModelsTitle")}
              detail={t("settings.exposedNoModelsDetail")}
              className="py-8"
            />
          ) : groups.length === 0 ? (
            <Empty
              size="sm"
              icon="search"
              title={t("settings.exposedNoMatchTitle")}
              detail={t("settings.exposedNoMatchDetail")}
              action={
                <Button size="xs" variant="outline" onClick={clearFilters}>
                  {t("settings.exposedClearFilter")}
                </Button>
              }
              className="py-8"
            />
          ) : (
            groups.map((group) => (
              <div key={group.engine.id}>
                <div
                  className="sticky top-0 z-[2] flex h-8 items-center gap-1.5 border-b border-line px-4"
                  style={{
                    background:
                      "color-mix(in oklab, var(--well) 58%, var(--surface))",
                  }}
                >
                  <EngineMark
                    engine={group.engine.id}
                    accent={group.engine.accent}
                    size={13}
                  />
                  <span className="text-[11px] font-semibold tracking-[0.01em] text-ink2">
                    {group.engine.name}
                  </span>
                  {group.engine.active ? (
                    <Pill
                      tone="accent"
                      size="sm"
                      className="h-[16px] px-1.5 text-[9.5px]"
                    >
                      {t("settings.exposedActiveEngine")}
                    </Pill>
                  ) : null}
                  <span className="num ml-auto shrink-0 font-mono text-[10.5px] text-ink3">
                    {t("settings.exposedEngineCount", {
                      count: group.entries.length,
                    })}
                  </span>
                </div>

                {group.entries.map(({ model }) => {
                  const isOn = exposed.has(model.id);
                  const name = displayModel(model.id);
                  const alias = aliases[model.id] ?? "";
                  const editing = editingId === model.id;
                  const caps = capabilityLabelKeys(model);
                  return (
                    <div
                      key={model.id}
                      className="flex items-center gap-3 border-b border-line/65 px-4 py-2.5 transition-colors duration-150 last:border-b-0 hover:bg-well/45 dark:hover:bg-white/[0.028]"
                    >
                      <FamilyMark
                        id={model.id}
                        hint={model.family}
                        size={30}
                        className={cx("shrink-0", !isOn && "opacity-60")}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                          <span
                            className={cx(
                              "truncate text-[13px] font-semibold",
                              isOn ? "text-ink" : "text-ink2",
                            )}
                          >
                            {name}
                          </span>
                          {caps.map((key) => (
                            <span
                              key={key}
                              className={cx(
                                "inline-flex h-[18px] items-center rounded-[5px] border border-line/70 bg-well/70 px-1.5 text-[10px] font-medium text-ink2",
                                !isOn && "opacity-60",
                              )}
                            >
                              {t(key)}
                            </span>
                          ))}
                        </div>
                        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] text-ink3">
                          <span
                            className={cx(
                              "inline-flex min-w-0 items-center gap-0.5",
                              !isOn && "opacity-65",
                            )}
                          >
                            <span className="truncate font-mono">{model.id}</span>
                            <CopyButton
                              text={model.id}
                              label={t("settings.exposedCopyId")}
                              copiedLabel={t("common.copied")}
                              size="iconXs"
                              variant="ghost"
                              className="!h-[20px] !w-[20px] shrink-0 !rounded-[5px]"
                            />
                          </span>
                          <span aria-hidden="true" className="text-ink3/50">
                            ·
                          </span>
                          {editing ? (
                            <span className="inline-flex shrink-0 items-center gap-1">
                              <span className="text-[10px] text-ink3">
                                {t("settings.exposedAlias")}
                              </span>
                              <Input
                                ref={aliasInputRef}
                                size="xs"
                                value={aliasDraft}
                                onChange={(event) => {
                                  setAliasDraft(event.target.value);
                                  if (aliasError) setAliasError("");
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    void saveAlias(model);
                                  } else if (event.key === "Escape") {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    cancelAliasEdit();
                                  }
                                }}
                                placeholder={t(
                                  "settings.exposedAliasPlaceholder",
                                )}
                                aria-label={t("settings.exposedAliasEditLabel")}
                                spellCheck={false}
                                autoComplete="off"
                                disabled={aliasSaving}
                                className="font-mono"
                                style={{ width: 150, height: 24, fontSize: 10.5 }}
                              />
                              <Button
                                size="xs"
                                variant="primary"
                                loading={aliasSaving}
                                onClick={() => void saveAlias(model)}
                                className="!h-[24px] !px-2"
                              >
                                {t("models.save")}
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={aliasSaving}
                                onClick={cancelAliasEdit}
                                className="!h-[24px] !px-2"
                              >
                                {t("models.cancel")}
                              </Button>
                            </span>
                          ) : alias ? (
                            <Button
                              size="xs"
                              variant="soft"
                              iconRight="compose"
                              onClick={() => startAliasEdit(model)}
                              title={t("settings.exposedAliasEditTitle")}
                              className={cx(
                                "!h-[22px] !gap-1 !rounded-[6px] !px-1.5 !text-[10.5px] !font-medium",
                                !isOn && "opacity-65 hover:opacity-90",
                              )}
                            >
                              <span className="inline-flex items-center gap-1">
                                <span className="font-normal text-ink3">
                                  {t("settings.exposedAlias")}
                                </span>
                                <code className="font-mono text-[10.5px] text-accent">
                                  {alias}
                                </code>
                              </span>
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="ghost"
                              icon="plus"
                              onClick={() => startAliasEdit(model)}
                              title={t("settings.exposedAliasEditTitle")}
                              className={cx(
                                "!h-[22px] !gap-1 !rounded-[6px] !px-1.5 !text-[10.5px] !font-medium !text-ink3 hover:!text-ink2",
                                !isOn && "opacity-65 hover:opacity-90",
                              )}
                            >
                              {t("settings.exposedAddAlias")}
                            </Button>
                          )}
                        </div>
                        {editing && aliasError ? (
                          <div className="mt-1 flex items-center gap-1 text-[10.5px] text-bad">
                            <Icon name="warning" size={11} className="shrink-0" />
                            <span className="min-w-0 break-words">
                              {aliasError}
                            </span>
                          </div>
                        ) : null}
                      </div>
                      <Switch
                        size="md"
                        checked={isOn}
                        onChange={(next) => toggleModel(model, next)}
                        label={t("settings.exposedSwitchLabel", { model: name })}
                        className="shrink-0"
                      />
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </ScrollArea>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5">
          <div
            className={cx(
              "flex min-w-0 items-center gap-1.5 text-[11px]",
              exposedCount === 0
                ? "text-[color-mix(in_oklab,var(--warn)_82%,var(--ink))]"
                : "text-ink3",
            )}
          >
            <Icon
              name={exposedCount === 0 ? "warning" : "info"}
              size={13}
              className="shrink-0"
            />
            <span className="truncate">
              {exposedCount === 0
                ? t("settings.exposedHintNone")
                : t("settings.exposedHint")}
            </span>
          </div>
          <Button
            size="xs"
            variant="ghost"
            icon="code"
            onClick={() => setPreviewOpen(true)}
            className="!h-[28px] shrink-0"
          >
            {t("settings.exposedPreview")}
          </Button>
        </div>
      </Card>

      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={t("settings.exposedPreviewTitle")}
        description={t("settings.exposedPreviewDetail")}
        width={640}
        footer={
          <Button
            size="sm"
            variant="primary"
            onClick={() => setPreviewOpen(false)}
          >
            {t("settings.exposedPreviewDone")}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <Segmented
              size="sm"
              value={dialect}
              onChange={setDialect}
              options={dialectOptions}
            />
            <span className="num font-mono text-[10.5px] text-ink3">
              {t("settings.exposedCount", {
                exposed: exposedEntries.length,
                total: catalog.length,
              })}
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-[18px] shrink-0 items-center rounded-[5px] bg-[color-mix(in_oklab,var(--good)_12%,transparent)] px-1.5 font-mono text-[9.5px] font-semibold tracking-[0.02em] text-good">
                GET
              </span>
              <code className="min-w-0 truncate font-mono text-[11px] text-ink2">
                {modelsUrl}
              </code>
            </div>
            <CodeBlock
              language="json"
              code={modelsJson}
              showLineNumbers={false}
              copyable
              copyLabel={t("common.copy")}
              copiedLabel={t("common.copied")}
              maxHeight={236}
            />
          </div>

          {chatEntry ? (
            <div className="space-y-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-[18px] shrink-0 items-center rounded-[5px] bg-[color-mix(in_oklab,var(--info)_12%,transparent)] px-1.5 font-mono text-[9.5px] font-semibold tracking-[0.02em] text-info">
                  POST
                </span>
                <code className="min-w-0 truncate font-mono text-[11px] text-ink2">
                  {chatUrl}
                </code>
              </div>
              <CodeBlock
                language="bash"
                code={curl}
                showLineNumbers={false}
                copyable
                copyLabel={t("common.copy")}
                copiedLabel={t("common.copied")}
                maxHeight={190}
              />
            </div>
          ) : (
            <div className="rounded-[10px] border border-dashed border-line-strong px-3 py-2.5 text-[11.5px] leading-[1.45] text-ink3">
              {exposedEntries.length === 0
                ? t("settings.exposedPreviewNoModels")
                : t("settings.exposedPreviewNoChat")}
            </div>
          )}
        </div>
      </Modal>
    </section>
  );
}
