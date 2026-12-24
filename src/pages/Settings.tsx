// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Icon, type IconName } from "../components/Icon";
import {
  AppMark,
  Button,
  CopyButton,
  Field,
  IconButton,
  Input,
  Modal,
  Pill,
  Segmented,
  Select,
  Slider,
  Switch,
  Textarea,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { accentPresets } from "../lib/accent";
import {
  DEFAULT_SETTINGS_VERSION,
  DEFAULT_SPEECH_STYLE,
  DEFAULT_VOICE_ID,
} from "../lib/defaults";
import { copyText } from "../lib/format";
import type { Settings, TrayContentMode, TrayIconMode } from "../lib/types";
import { EnginesPage } from "./Engines";
import { GalleryPage } from "./Gallery";
import { LogsPage } from "./Logs";
import { ModelsPage } from "./Models";
import { useApp } from "../store";
import { changeLanguage, currentLanguage, type LanguageId } from "../i18n";
import { latestMerge } from "virtual:latest-merge";

const FONT_PX_MIN = 12;
const FONT_PX_MAX = 18;
const FONT_PX_DEFAULT = 14;

/// 字号存成本地偏好：老版本存的是 small/normal/large 三档，换成数字时顺带迁移。
function storedFontPx(): number {
  const stored = Number(localStorage.getItem("mimi.uiFontPx"));
  if (Number.isFinite(stored) && stored >= FONT_PX_MIN && stored <= FONT_PX_MAX) {
    return Math.round(stored);
  }
  return FONT_PX_DEFAULT;
}

const sections = [
  { id: "engines", label: "settings.navEngines", icon: "engines" },
  { id: "models", label: "settings.navModels", icon: "models" },
  { id: "gallery", label: "settings.navGallery", icon: "image" },
  { id: "logs", label: "settings.navLogs", icon: "logs" },
  { id: "general", label: "settings.navGeneral", icon: "sliders" },
  { id: "source", label: "settings.navSource", icon: "globe" },
  { id: "interface", label: "settings.navInterface", icon: "link" },
  { id: "chat", label: "settings.navChat", icon: "chat" },
  { id: "about", label: "settings.navAbout", icon: "info" },
] as const;

type SectionId = (typeof sections)[number]["id"];

const navGroups: Array<{
  label: string;
  items: ReadonlyArray<{ id: SectionId; label: string; icon: IconName }>;
}> = [
  {
    label: "settings.navGroupWorkspace",
    items: [
      { id: "engines", label: "settings.navEngines", icon: "engines" },
      { id: "models", label: "settings.navModels", icon: "models" },
      { id: "gallery", label: "settings.navGallery", icon: "image" },
      { id: "logs", label: "settings.navLogs", icon: "logs" },
    ],
  },
  {
    label: "settings.navGroupPreferences",
    items: [
      { id: "general", label: "settings.navGeneral", icon: "sliders" },
      { id: "source", label: "settings.navSource", icon: "globe" },
      { id: "interface", label: "settings.navInterface", icon: "link" },
      { id: "chat", label: "settings.navChat", icon: "chat" },
    ],
  },
  {
    label: "settings.navGroupApp",
    items: [
      { id: "about", label: "settings.navAbout", icon: "info" },
    ],
  },
];

export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useApp((state) => state.snapshot?.settings);
  const enginesAll = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const logsDir = useApp((state) => state.snapshot?.logsDir) ?? "";
  const version = useApp((state) => state.snapshot?.version) ?? "";
  const defaultEngine = useApp((state) => state.snapshot?.defaultEngine ?? null);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const updateSettings = useApp((state) => state.updateSettings);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const rawSection = useApp((state) => state.settingsSection);
  const setSection = useApp((state) => state.setSettingsSection);
  const section: SectionId = sections.some((item) => item.id === rawSection)
    ? (rawSection as SectionId)
    : "general";

  const [draft, setDraft] = useState<Settings | null>(settings ?? null);
  const [gatewayPort, setGatewayPort] = useState(String(settings?.gatewayPort ?? 9000));
  const [fontPx, setFontPx] = useState(storedFontPx);
  const [fontDraft, setFontDraft] = useState(() => String(storedFontPx()));
  const [resetOpen, setResetOpen] = useState(false);

  // draft 是全部分区共享的一份编辑副本，而保存或外部 settings://changed 都会换掉
  // settings 引用。这里只覆盖用户没改过的键：其它分区尚未保存的编辑不会被整体回退，
  // 没有未保存编辑时仍会完整跟随外部变化。
  const draftBaseline = useRef<Settings | null>(settings ?? null);
  // 网关端口是尚未提交的输入（点「重启网关」才落盘），不要在后台刷新时被清掉。
  const portDirty = useRef(false);
  useEffect(() => {
    if (!settings) return;
    const baseline = draftBaseline.current;
    setDraft((prev) => {
      if (!prev) return settings;
      const next = { ...prev };
      for (const key of Object.keys(settings) as Array<keyof Settings>) {
        if (baseline && !Object.is(prev[key], baseline[key])) continue;
        Object.assign(next, { [key]: settings[key] });
      }
      return next;
    });
    draftBaseline.current = settings;
    if (!portDirty.current) setGatewayPort(String(settings.gatewayPort));
  }, [settings]);

  useEffect(() => {
    localStorage.setItem("mimi.uiFontPx", String(fontPx));
    document.documentElement.style.fontSize = `${fontPx}px`;
  }, [fontPx]);

  // 数字框允许先输入再提交：输入过程中不强行夹取，失焦或回车时落到 12–18。
  const commitFontPx = () => {
    const parsed = Math.round(Number(fontDraft));
    const next = Number.isFinite(parsed)
      ? Math.min(FONT_PX_MAX, Math.max(FONT_PX_MIN, parsed))
      : fontPx;
    setFontPx(next);
    setFontDraft(String(next));
  };

  if (!settings || !draft || !gateway || !hardware) return null;
  const engines = enginesAll.filter((engine) => engine.installed);
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort}/v1`;

  const save = async (patch: Partial<Settings>, label = t("settings.saved")) => {
    try {
      await updateSettings(patch);
      toast("success", label);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const restartGateway = async () => {
    try {
      const port = Number(gatewayPort);
      if (!port || port < 1024 || port > 65535) {
        toast("warning", t("settings.portRange"));
        return;
      }
      await api.restartGateway(port);
      portDirty.current = false;
      await refresh();
      toast("success", t("settings.gatewayListening", { port }));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// The icon has to change before the setting records it: if the native call
  /// fails, the stored value would promise a menu bar item that is not there.
  const toggleTrayIcon = async (mode: TrayIconMode) => {
    try {
      await api.setTrayIcon(mode);
      await updateSettings({ trayIcon: mode });
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// Same ordering as the tray icon: the native item changes first, so a
  /// failed call cannot leave the setting promising content that is not shown.
  const toggleTrayContent = async (content: TrayContentMode) => {
    try {
      await api.setTrayContent(content);
      await updateSettings({ trayContent: content });
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const toggleLaunch = async (enabled: boolean) => {
    try {
      await api.setLaunchAtLogin(enabled);
      await updateSettings({ launchAtLogin: enabled });
      toast("success", enabled ? t("settings.launchAdded") : t("settings.launchRemoved"));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  // 画廊、模型、引擎、日志是设置页里的整页分区：它们自带滚动，但不再另开
  // 一套页面宽度——容器与普通设置分区同为 1120px、同一条导航列与间距，切换
  // 分区时整页不会忽然变宽或收窄。
  const embedded =
    section === "engines" ||
    section === "models" ||
    section === "gallery" ||
    section === "logs";

  return (
    <div className={cx("settings-scroll settings-stage", embedded ? "h-full min-h-0" : "h-full overflow-y-auto")}>
      <div
        className={cx(
          "mx-auto flex w-full items-start",
          embedded
            ? "h-full min-h-0 max-w-[1120px] gap-6 px-6 pt-5"
            : "max-w-[1120px] gap-6 px-6 pb-12 pt-5",
        )}
      >
        <nav
          className={cx(
            "w-[196px] shrink-0 space-y-4 pr-2",
            embedded
              ? "sticky top-4 max-h-full overflow-y-auto"
              : "sticky top-5",
          )}
        >
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.04em] text-ink3/85">
                {t(group.label)}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={cx(
                        "relative flex h-[34px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] transition-[background-color,color,box-shadow] duration-150 tactile",
                        active
                          ? "bg-surface font-medium text-ink shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_1px_3px_rgba(0,0,0,0.06)] dark:bg-raised dark:text-ink dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.08),inset_0_1px_0_rgba(255,255,255,0.07),0_2px_6px_rgba(0,0,0,0.3)]"
                          : "text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)] hover:text-ink",
                      )}
                    >
                      {active ? (
                        <span className="animate-pop-in absolute left-1 top-1/2 h-3.5 w-[3px] -translate-y-1/2 rounded-full bg-accent" />
                      ) : null}
                      <Icon
                        name={item.icon}
                        size={15}
                        className={cx("shrink-0", active ? "text-accent" : "text-ink3")}
                      />
                      <span className="truncate">{t(item.label)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {embedded ? (
          <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
            {section === "engines" ? <EnginesPage /> : null}
            {section === "models" ? <ModelsPage /> : null}
            {section === "gallery" ? <GalleryPage /> : null}
            {section === "logs" ? <LogsPage /> : null}
          </div>
        ) : (
        <div key={section} className="min-w-0 flex-1 animate-page-enter">
          {section === "general" ? (
            <div className="space-y-3.5">
              <SettingsCard className="divide-y divide-line/70">
                <SettingRow
                  title={t("settings.appearance")}
                  detail={t("settings.appearanceDetail")}
                  control={
                    <Segmented
                      value={draft.appearance}
                      onChange={(value) => {
                        setDraft({ ...draft, appearance: value });
                        void save({ appearance: value }, t("settings.appearanceSwitched"));
                      }}
                      options={[
                        { value: "system", label: t("settings.appearanceSystem") },
                        { value: "light", label: t("settings.appearanceLight") },
                        { value: "dark", label: t("settings.appearanceDark") },
                      ]}
                    />
                  }
                />

                <SettingRow
                  title={t("settings.language")}
                  detail={t("settings.languageDetail")}
                  control={
                    <Segmented
                      value={currentLanguage()}
                      onChange={(value) => changeLanguage(value as LanguageId)}
                      options={[
                        { value: "zh", label: "中文" },
                        { value: "en", label: "English" },
                      ]}
                    />
                  }
                />

                <SettingRow
                  title={t("settings.fontPx")}
                  detail={t("settings.fontPxDetail", { min: FONT_PX_MIN, max: FONT_PX_MAX })}
                  control={
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={FONT_PX_MIN}
                        max={FONT_PX_MAX}
                        value={fontDraft}
                        onChange={(event) =>
                          setFontDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 2))
                        }
                        onBlur={commitFontPx}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitFontPx();
                            event.currentTarget.blur();
                          }
                        }}
                        className="h-8 w-[66px] text-right font-mono text-[11px]"
                      />
                      <span className="text-[11px] text-ink3">px</span>
                    </div>
                  }
                />

                <div className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-semibold text-ink">{t("settings.accent")}</div>
                      <div className="mt-0.5 text-[11.5px] text-ink3">
                        {t("settings.accentDetail")}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="secondary"
                      pill
                      onClick={() => {
                        setDraft({ ...draft, accentPreset: "iconOrange", accentSeed: null });
                        void save({ accentPreset: "iconOrange", accentSeed: null }, t("settings.accentReset"));
                      }}
                    >
                      {t("settings.restoreDefaults")}
                    </Button>
                  </div>
                  <div className="mt-3.5 flex items-center gap-2.5">
                    {accentPresets.map((preset) => {
                      const selected = draft.accentPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.label}
                          onClick={() => {
                            setDraft({ ...draft, accentPreset: preset.id, accentSeed: null });
                            void save({ accentPreset: preset.id, accentSeed: null }, t("settings.accentPicked", { label: preset.label }));
                          }}
                          className={cx(
                            "relative flex h-[25px] w-[25px] items-center justify-center rounded-full border border-black/10 transition-transform duration-200 ease-[var(--ease-spring-snappy)] hover:scale-115 active:scale-95",
                            selected && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
                          )}
                          style={{ background: preset.color }}
                        >
                          {selected ? (
                            <span className="animate-pop-in flex h-[16px] w-[16px] items-center justify-center rounded-full bg-surface text-ink">
                              <Icon name="check" size={9} strokeWidth={3} />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                    <div className="ml-2 flex items-center gap-2">
                      <span className="text-[11.5px] text-ink3">{t("settings.custom")}</span>
                      <label
                        className="relative h-[20px] w-[52px] cursor-pointer overflow-hidden rounded-full border border-line shadow-[inset_0_1px_1px_rgba(0,0,0,0.08)]"
                        style={{
                          background:
                            "linear-gradient(90deg, #7c3aed 0%, #ec4899 38%, #f59e0b 70%, #10b981 100%)",
                        }}
                        title={t("settings.accentCustomTitle")}
                      >
                        <input
                          type="color"
                          className="absolute inset-0 cursor-pointer opacity-0"
                          value={draft.accentSeed !== null ? `#${draft.accentSeed.toString(16).padStart(6, "0")}` : "#7c3aed"}
                          onChange={(event) => {
                            const seed = Number.parseInt(event.target.value.slice(1), 16);
                            setDraft({ ...draft, accentPreset: "custom", accentSeed: seed });
                            void save({ accentPreset: "custom", accentSeed: seed }, t("settings.accentUpdated"));
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center gap-3 rounded-[10px] border border-line/70 bg-well/50 px-3.5 py-2.5 dark:bg-white/[0.03]">
                    <span className="btn-primary inline-flex h-[22px] items-center rounded-full px-2.5 text-[10.5px] font-medium text-on-accent">
                      {t("settings.accentPreview")}
                    </span>
                    <svg viewBox="0 0 120 16" className="h-4 w-[120px]" fill="none">
                      <path
                        d="M2 11 C12 2, 18 15, 28 8 S44 1, 54 9 S70 15, 80 6 S100 2, 118 10"
                        stroke="var(--accent)"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="ml-auto h-[14px] w-[26px] rounded-full bg-accent-fill/85" />
                    <span className="btn-primary flex h-[18px] w-[18px] items-center justify-center rounded-full text-on-accent">
                      <Icon name="check" size={9} strokeWidth={3} />
                    </span>
                  </div>
                </div>
              </SettingsCard>

              <SettingsCard className="divide-y divide-line/70">
                <SettingRow
                  title={t("settings.reduceMotion")}
                  detail={t("settings.reduceMotionDetail")}
                  control={
                    <Switch
                      checked={draft.reduceMotion}
                      onChange={(value) => {
                        setDraft({ ...draft, reduceMotion: value });
                        void save({ reduceMotion: value });
                      }}
                      label={t("settings.reduceMotion")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.launchAtLogin")}
                  detail={t("settings.launchAtLoginDetail")}
                  control={
                    <Switch
                      checked={settings.launchAtLogin}
                      onChange={(value) => void toggleLaunch(value)}
                      label={t("settings.launchAtLogin")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.trayIcon")}
                  detail={t("settings.trayIconDetail")}
                  control={
                    <Segmented
                      value={settings.trayIcon}
                      onChange={(value) => void toggleTrayIcon(value)}
                      options={[
                        { value: "dock", label: t("settings.trayDockOnly") },
                        { value: "dock+menubar", label: t("settings.trayDockMenubar") },
                        { value: "menubar", label: t("settings.trayMenubarOnly") },
                      ]}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.trayContent")}
                  detail={t("settings.trayContentDetail")}
                  control={
                    <Segmented
                      value={settings.trayContent}
                      onChange={(value) => void toggleTrayContent(value)}
                      options={[
                        { value: "icon", label: t("settings.trayContentIcon") },
                        { value: "icon+speed", label: t("settings.trayContentIconSpeed") },
                        { value: "speed", label: t("settings.trayContentSpeed") },
                      ]}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.autoStartEngine")}
                  detail={t("settings.autoStartEngineDetail")}
                  control={
                    <Switch
                      checked={draft.autoStartEngine}
                      onChange={(value) => {
                        setDraft({ ...draft, autoStartEngine: value });
                        void save({ autoStartEngine: value });
                      }}
                      label={t("settings.autoStartEngine")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.defaultEngine")}
                  detail={t("settings.defaultEngineDetail")}
                  control={
                    <Select
                      size="sm"
                      value={settings.defaultEngine ?? defaultEngine ?? ""}
                      placeholder={t("settings.notSelected")}
                      options={[
                        { value: "", label: t("settings.notSelected") },
                        ...engines.map((engine) => ({ value: engine.id, label: engine.name })),
                      ]}
                      onChange={async (engine) => {
                        if (!engine) return;
                        try {
                          await api.setDefaultEngine(engine);
                          await refresh();
                          toast("success", t("settings.defaultEngineUpdated"));
                        } catch (error) {
                          toast("error", errorMessage(error));
                        }
                      }}
                      className="w-[144px]"
                    />
                  }
                />
              </SettingsCard>

              <SettingsCard className="divide-y divide-line/70">
                <SettingRow
                  title={t("settings.onboarding")}
                  detail={t("settings.onboardingDetail")}
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setSection("engines")}>
                      {t("settings.open")}
                    </Button>
                  }
                />
                <SettingRow
                  title={t("settings.restoreDefaults")}
                  detail={t("settings.resetDetail")}
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setResetOpen(true)}>
                      {t("settings.restore")}
                    </Button>
                  }
                />
              </SettingsCard>
            </div>
          ) : null}

          {section === "source" ? (
            <div className="space-y-4">
              <SectionTitle
                title={t("settings.modelSource")}
                detail={t("settings.modelSourceDetail")}
              />
              <SettingsCard>
                <div className="space-y-4">
                  <Field
                    label={t("settings.defaultSource")}
                    hint={t("settings.defaultSourceHint")}
                  >
                    <Segmented
                      value={
                        draft.hubSource === "hfMirror" ||
                        draft.hubSource === "modelScope"
                          ? draft.hubSource
                          : "huggingFace"
                      }
                      onChange={(value) => setDraft({ ...draft, hubSource: value })}
                      options={[
                        { value: "huggingFace", label: "Hugging Face" },
                        { value: "hfMirror", label: "HF-Mirror" },
                        { value: "modelScope", label: "ModelScope" },
                      ]}
                    />
                  </Field>
                  <Field label={t("settings.hfEndpoint")} hint={t("settings.hfEndpointHint")}>
                    <Input
                      value={draft.hfEndpoint}
                      placeholder="https://huggingface.co"
                      onChange={(event) => setDraft({ ...draft, hfEndpoint: event.target.value })}
                    />
                  </Field>
                  <Field label={t("settings.hfToken")} hint={t("settings.hfTokenHint")}>
                    <Input
                      type="password"
                      value={draft.hfToken}
                      placeholder="hf_…"
                      onChange={(event) => setDraft({ ...draft, hfToken: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="mt-5 flex justify-end border-t border-line/70 pt-4">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void save(
                        {
                          hfEndpoint: draft.hfEndpoint.trim(),
                          hfToken: draft.hfToken.trim(),
                          hubSource:
                            draft.hubSource === "hfMirror" ||
                            draft.hubSource === "modelScope"
                              ? draft.hubSource
                              : "huggingFace",
                        },
                        t("settings.modelSourceSaved"),
                      )
                    }
                  >
                    {t("settings.saveSource")}
                  </Button>
                </div>
              </SettingsCard>
            </div>
          ) : null}

          {section === "interface" ? (
            <div className="space-y-4">
              <SectionTitle title={t("settings.interface")} detail={t("settings.interfaceDetail")} />
              <SettingsCard>
                <div className="mb-2 flex flex-wrap items-center gap-2.5 rounded-[10px] border border-line/70 bg-well/50 px-3.5 py-2.5 dark:bg-white/[0.03]">
                  <span
                    className={cx(
                      "h-2 w-2 shrink-0 rounded-full",
                      gateway.running ? "bg-good breathing-dot" : "bg-bad",
                    )}
                  />
                  <span className="text-[12px] font-medium text-ink">
                    {gateway.running ? t("settings.running") : t("settings.notRunning")}
                  </span>
                  <span className="selectable rounded-[6px] bg-surface/80 px-2 py-0.5 font-mono text-[11px] text-ink2 dark:bg-black/25">
                    {gatewayBase}
                  </span>
                  <CopyButton text={gatewayBase} label={t("settings.copyGatewayAddress")} className="ml-auto" />
                </div>
                <div className="divide-y divide-line/70">
                  <SettingRow
                    title={t("settings.gatewayPort")}
                    detail={t("settings.gatewayPortDetail")}
                    control={
                      <Input
                        value={gatewayPort}
                        onChange={(event) => {
                          portDirty.current = true;
                          setGatewayPort(event.target.value.replace(/\D/g, ""));
                        }}
                        className="h-8 w-[88px] text-right font-mono text-[11px]"
                      />
                    }
                  />
                  <SettingRow
                    title={t("settings.auth")}
                    detail={t("settings.authDetail")}
                    control={<Pill tone="neutral">{t("settings.authOff")}</Pill>}
                  />
                </div>
                <div className="mt-3 flex justify-end gap-1.5 border-t border-line/70 pt-4">
                  <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(gatewayBase)}>
                    {t("settings.copyBaseUrl")}
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void restartGateway()}>
                    {t("settings.restartGateway")}
                  </Button>
                </div>
              </SettingsCard>
            </div>
          ) : null}

          {section === "chat" ? (
            <div className="space-y-4">
              <SectionTitle title={t("settings.chat")} detail={t("settings.chatDetail")} />
              <SettingsCard>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("settings.temperature")} hint={t("settings.temperatureHint", { value: draft.temperature.toFixed(2) })}>
                    <Slider
                      min={0}
                      max={2}
                      step={0.05}
                      value={draft.temperature}
                      label={t("settings.temperature")}
                      onChange={(temperature) => setDraft({ ...draft, temperature })}
                    />
                  </Field>
                  <Field label="Top P" hint={`${draft.topP.toFixed(2)}`}>
                    <Slider
                      min={0.01}
                      max={1}
                      step={0.01}
                      value={draft.topP}
                      label="Top P"
                      onChange={(topP) => setDraft({ ...draft, topP })}
                    />
                  </Field>
                  <Field
                    label="Top K"
                    hint={draft.topK === 0 ? t("settings.topKUnlimited") : `${draft.topK}`}
                  >
                    <Slider
                      min={0}
                      max={100}
                      step={1}
                      value={draft.topK}
                      label="Top K"
                      onChange={(topK) => setDraft({ ...draft, topK })}
                    />
                  </Field>
                  <Field label="Min P" hint={`${draft.minP.toFixed(2)}`}>
                    <Slider
                      min={0}
                      max={1}
                      step={0.01}
                      value={draft.minP}
                      label="Min P"
                      onChange={(minP) => setDraft({ ...draft, minP })}
                    />
                  </Field>
                  <Field label={t("settings.presencePenalty")} hint={t("settings.presencePenaltyHint", { value: draft.presencePenalty.toFixed(2) })}>
                    <Slider
                      min={-2}
                      max={2}
                      step={0.05}
                      value={draft.presencePenalty}
                      label={t("settings.presencePenalty")}
                      onChange={(presencePenalty) => setDraft({ ...draft, presencePenalty })}
                    />
                  </Field>
                  <Field label={t("settings.repetitionPenalty")} hint={t("settings.repetitionPenaltyHint", { value: draft.repetitionPenalty.toFixed(2) })}>
                    <Slider
                      min={0.5}
                      max={2}
                      step={0.01}
                      value={draft.repetitionPenalty}
                      label={t("settings.repetitionPenalty")}
                      onChange={(repetitionPenalty) =>
                        setDraft({ ...draft, repetitionPenalty })
                      }
                    />
                  </Field>
                </div>
              </SettingsCard>

              <SettingsCard className="space-y-4">
                <div className="flex flex-wrap items-end gap-4">
                  <Field label={t("settings.maxOutput")} hint={t("settings.maxOutputHint")} className="w-[160px]">
                    <Input
                      type="number"
                      min={0}
                      value={draft.maxTokens || ""}
                      placeholder={t("settings.noLimit")}
                      onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) || 0 })}
                    />
                  </Field>
                  <div>
                    <span className="mb-1.5 block text-[11px] text-ink2">{t("settings.thinkingMode")}</span>
                    <Segmented
                      value={draft.thinkingMode}
                      onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
                      options={[
                        { value: "off", label: t("settings.off") },
                        { value: "on", label: t("settings.on") },
                      ]}
                    />
                  </div>
                  {draft.thinkingMode === "on" ? (
                    <div>
                      <span className="mb-1.5 block text-[11px] text-ink2">{t("settings.reasoningLevel")}</span>
                      <Segmented
                        size="sm"
                        value={draft.reasoningEffort}
                        onChange={(value) => setDraft({ ...draft, reasoningEffort: value })}
                        options={[
                          { value: "low", label: "Low" },
                          { value: "medium", label: "Medium" },
                          { value: "high", label: "High" },
                          { value: "xhigh", label: "XHigh" },
                        ]}
                      />
                    </div>
                  ) : null}
                </div>
                <Field label={t("settings.systemPrompt")} hint={t("settings.systemPromptHint")}>
                  <Textarea
                    rows={8}
                    value={draft.systemPrompt}
                    placeholder={t("settings.systemPromptPlaceholder")}
                    onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
                  />
                </Field>
              </SettingsCard>

              <SettingsCard>
                <div className="flex justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        temperature: 1.0,
                        topP: 0.95,
                        topK: 20,
                        minP: 0,
                        presencePenalty: 0,
                        repetitionPenalty: 1.0,
                        maxTokens: 0,
                        thinkingMode: "on",
                        reasoningEffort: "medium",
                      })
                    }
                  >
                    {t("settings.restoreDefaults")}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void save({
                        temperature: draft.temperature,
                        topP: draft.topP,
                        topK: draft.topK,
                        minP: draft.minP,
                        presencePenalty: draft.presencePenalty,
                        repetitionPenalty: draft.repetitionPenalty,
                        maxTokens: draft.maxTokens,
                        thinkingMode: draft.thinkingMode,
                        reasoningEffort: draft.reasoningEffort,
                        systemPrompt: draft.systemPrompt,
                      })
                    }
                  >
                    {t("settings.saveChatParams")}
                  </Button>
                </div>
              </SettingsCard>
            </div>
          ) : null}

          {section === "about" ? (
            <div className="space-y-4">
              <SettingsCard>
                <div className="flex items-center gap-4">
                  <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute h-14 w-14 rounded-full opacity-50 blur-lg"
                      style={{ background: "radial-gradient(circle, var(--accent-soft), transparent 70%)" }}
                    />
                    <AppMark size={44} className="relative" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[16px] font-semibold tracking-[-0.015em] text-ink">咪咪 {version}</div>
                    <div className="mt-0.5 text-[12px] text-ink3">{t("settings.aboutTagline")}</div>
                  </div>
                  <Pill tone="accent" className="ml-auto">
                    {t("settings.aboutDesktopRebuild")}
                  </Pill>
                </div>
              </SettingsCard>
              <SettingsCard className="divide-y divide-line/70">
                <SettingRow
                  title={t("settings.supportDir")}
                  detail={<span className="selectable break-all font-mono text-[10px]">{supportDir}</span>}
                  control={
                    <div className="flex gap-1">
                      <CopyButton text={supportDir} label={t("settings.copySupportDir")} />
                      <IconButton icon="folder" label={t("settings.revealInFinder")} onClick={() => void api.revealPath(supportDir)} />
                    </div>
                  }
                />
                <SettingRow
                  title={t("settings.logDir")}
                  detail={<span className="font-mono text-[10px]">{logsDir}</span>}
                  control={
                    <IconButton
                      icon="folder"
                      label={t("settings.revealLogDir")}
                      onClick={() =>
                        void api.revealPath(logsDir).catch(() => undefined)
                      }
                    />
                  }
                />
                <SettingRow
                  title={t("settings.runtime")}
                  detail={`${hardware.platform} · ${hardware.chip}`}
                  control={<span className="font-mono text-[11px] text-ink3">{t("settings.cpuCores", { count: hardware.cpuCores })}</span>}
                />
                <SettingRow
                  title={t("settings.techStack")}
                  detail="Tauri 2 · Rust · React · Tailwind CSS · Vite"
                  control={<Pill tone="neutral">{t("settings.rebuildBranch")}</Pill>}
                />
                {latestMerge ? (
                  <SettingRow
                    title={t("settings.latestMerge")}
                    detail={<span className="break-words">{latestMerge.subject}</span>}
                    control={
                      <span className="font-mono text-[11px] text-ink3">
                        {latestMerge.hash} · {latestMerge.date}
                      </span>
                    }
                  />
                ) : null}
              </SettingsCard>
            </div>
          ) : null}
        </div>
        )}
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title={t("settings.resetTitle")}
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)}>
              {t("settings.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                setResetOpen(false);
                const reset: Partial<Settings> = {
                  appearance: "system",
                  accentPreset: "iconOrange",
                  accentSeed: null,
                  reduceMotion: false,
                  temperature: 1.0,
                  topP: 0.95,
                  topK: 20,
                  minP: 0,
                  presencePenalty: 0,
                  repetitionPenalty: 1.0,
                  maxTokens: 0,
                  thinkingMode: "on",
                  reasoningEffort: "medium",
                  systemPrompt: "",
                  autoStartEngine: false,
                  settingsVersion: DEFAULT_SETTINGS_VERSION,
                  activeVoiceId: DEFAULT_VOICE_ID,
                  speechStyle: DEFAULT_SPEECH_STYLE,
                };
                // draft 会保留未保存的编辑，这里显式写回默认值，重置后界面才真的显示默认配置。
                setDraft((prev) => (prev ? { ...prev, ...reset } : prev));
                await save(reset, t("settings.resetDone"));
              }}
            >
              {t("settings.restore")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("settings.resetBody")}
        </p>
      </Modal>

    </div>
  );
}

function SettingsCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("settings-card rounded-card px-5 py-4", className)}>
      {children}
    </section>
  );
}

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <div className="text-[13.5px] font-semibold text-ink">{title}</div>
      <div className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</div>
    </div>
  );
}

function SettingRow({
  title,
  detail,
  control,
}: {
  title: string;
  detail: React.ReactNode;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
