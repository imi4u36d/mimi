// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";

import { AppMark } from "../components/Brand";
import { GatewayModels } from "../components/GatewayModels";
import { PoweredByCard } from "../components/PoweredByCard";
import { SettingsHeader } from "../components/SettingsHeader";
import { UpdateCard } from "../components/UpdateCard";
import { isChatEngine } from "../lib/capabilities";
import {
  AccentPicker,
  Button,
  Card,
  Collapsible,
  CopyButton,
  copyText,
  cx,
  easings,
  Field,
  Icon,
  type IconName,
  IconButton,
  Input,
  Modal,
  Pill,
  PulseDot,
  Row,
  Segmented,
  Select,
  SettingsGroup,
  SidebarNav,
  Slider,
  springs,
  Switch,
  Textarea,
  useReducedMotionPreference,
} from "midou-ui";
import { toast } from "../lib/toast";
import { api, errorMessage } from "../lib/api";
import { toAccentTheme } from "../lib/accent";
import {
  DEFAULT_SETTINGS_VERSION,
  DEFAULT_SPEECH_STYLE,
  DEFAULT_VOICE_ID,
} from "../lib/defaults";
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

/* 设置分区切换的淡入：不能直接用库 Reveal——它的 animate 会在元素上保留
   `filter: blur(0px)`，filter 会为 fixed 后代建立新的包含块，嵌入分区里的
   模态框（模型广场、下载/设置/草稿弹窗等）会被困在内容列里，遮罩只盖住
   那一块。这里只动 opacity；opacity 不建立 fixed 包含块，弹窗仍以视口定位。 */
function SectionFade({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotionPreference();
  if (reduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.22, ease: easings.out }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useApp((state) => state.snapshot?.settings);
  const enginesAll = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const version = useApp((state) => state.snapshot?.version) ?? "";
  const defaultEngine = useApp((state) => state.snapshot?.defaultEngine ?? null);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const updateSettings = useApp((state) => state.updateSettings);
  const setPage = useApp((state) => state.setPage);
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
  // 价格/折扣允许逐字输入 0.x：输入过程保持字符串（null = 未编辑，跟随已存值），
  // 失焦或回车时解析并夹取。number 输入框的中间态（如「0.」）会被浏览器
  // 清空，所以用 text + inputMode=decimal。
  const [priceDrafts, setPriceDrafts] = useState<{
    inputPrice: string;
    outputPrice: string;
    cacheDiscount: string;
  } | null>(null);
  const priceValues = priceDrafts ?? {
    inputPrice: settings && settings.inputPrice > 0 ? String(settings.inputPrice) : "",
    outputPrice: settings && settings.outputPrice > 0 ? String(settings.outputPrice) : "",
    cacheDiscount: settings && settings.cacheDiscount > 0 ? String(settings.cacheDiscount) : "",
  };
  const commitPriceDraft = (key: "inputPrice" | "outputPrice" | "cacheDiscount") => {
    const raw = priceValues[key].trim();
    const parsed = Number(raw);
    const value =
      raw === "" || !Number.isFinite(parsed) || parsed <= 0
        ? 0
        : key === "cacheDiscount"
          ? Math.min(1, parsed)
          : Math.min(100_000, parsed);
    setPriceDrafts({ ...priceValues, [key]: value > 0 ? String(value) : "" });
    void save({ [key]: value } as Partial<Settings>);
  };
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
  const engines = enginesAll.filter((engine) => engine.installed && isChatEngine(engine));
  const installedEngineCount = enginesAll.filter((engine) => engine.installed).length;
  const readyEngineCount = enginesAll.filter(
    (engine) => engine.runtime.state === "ready",
  ).length;
  const startingEngineCount = enginesAll.filter(
    (engine) =>
      engine.runtime.state === "starting" || engine.runtime.state === "loading",
  ).length;
  const failedEngineCount = enginesAll.filter(
    (engine) =>
      engine.runtime.state === "failed" || engine.runtime.state === "unreachable",
  ).length;
  const enginesDotTone =
    failedEngineCount > 0
      ? ("bad" as const)
      : readyEngineCount > 0
        ? ("good" as const)
        : startingEngineCount > 0
          ? ("warn" as const)
          : undefined;
  const localModelCount = enginesAll.reduce(
    (sum, engine) => sum + (engine.installed ? engine.models.length : 0),
    0,
  );
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort}/v1`;

  const save = async (patch: Partial<Settings>, label = t("settings.saved")) => {
    // updateSettings 失败时自行 toast 并回滚，并返回是否落盘成功；成功才提示「已保存」。
    if (await updateSettings(patch)) toast.success(label);
  };

  const restartGateway = async () => {
    try {
      const port = Number(gatewayPort);
      if (!port || port < 1024 || port > 65535) {
        toast.warning(t("settings.portRange"));
        return;
      }
      await api.restartGateway(port);
      portDirty.current = false;
      await refresh();
      toast.success(t("settings.gatewayListening", { port }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /// The icon has to change before the setting records it: if the native call
  /// fails, the stored value would promise a menu bar item that is not there.
  const toggleTrayIcon = async (mode: TrayIconMode) => {
    try {
      await api.setTrayIcon(mode);
      await updateSettings({ trayIcon: mode });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /// Same ordering as the tray icon: the native item changes first, so a
  /// failed call cannot leave the setting promising content that is not shown.
  const toggleTrayContent = async (content: TrayContentMode) => {
    try {
      await api.setTrayContent(content);
      await updateSettings({ trayContent: content });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const toggleLaunch = async (enabled: boolean) => {
    try {
      await api.setLaunchAtLogin(enabled);
      if (await updateSettings({ launchAtLogin: enabled })) {
        toast.success(enabled ? t("settings.launchAdded") : t("settings.launchRemoved"));
      }
    } catch (error) {
      toast.error(errorMessage(error));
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
  // 接口分区与嵌入分区一样占满剩余高度：上方「接口」与下方「对外模型」
  // 各自独立滚动，只有对外模型列表本身滚动，整页不滚。
  const fullHeight = embedded || section === "interface";

  return (
    <div
      className={cx(
        // 舞台底色与概览页同款；滚动可用但不显示滚动条（嵌入分区同样适用，
        // 窗口里不再出现第二条视觉边）。
        "bg-canvas bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_4.5%,transparent),transparent_72%)] dark:bg-[radial-gradient(ellipse_75%_42%_at_50%_-12%,color-mix(in_oklab,var(--accent)_7.5%,transparent),transparent_72%)] [&::-webkit-scrollbar]:hidden [&_*::-webkit-scrollbar]:hidden",
        fullHeight ? "h-full min-h-0" : "h-full overflow-y-auto overflow-x-hidden",
      )}
    >
      <div
        className={cx(
          "mx-auto flex w-full max-w-[1120px] items-start gap-7 px-6 pt-6",
          fullHeight ? "h-full min-h-0" : "pb-12",
        )}
      >
        <div
          className={cx(
            "sticky top-6 w-[188px] shrink-0",
            fullHeight && "max-h-full",
          )}
        >
          <SidebarNav
            variant="transparent"
            value={section}
            onChange={setSection}
            groups={navGroups.map((group) => ({
              key: group.label,
              title: t(group.label),
              items: group.items.map((item) => {
                if (item.id === "engines") {
                  return {
                    key: item.id,
                    label: t(item.label),
                    icon: item.icon,
                    dotTone: enginesDotTone,
                    badge:
                      !enginesDotTone && installedEngineCount > 0
                        ? installedEngineCount
                        : undefined,
                  };
                }
                if (item.id === "models") {
                  return {
                    key: item.id,
                    label: t(item.label),
                    icon: item.icon,
                    badge: localModelCount > 0 ? localModelCount : undefined,
                  };
                }
                if (item.id === "interface") {
                  return {
                    key: item.id,
                    label: t(item.label),
                    icon: item.icon,
                    dotTone: gateway.running ? ("good" as const) : ("bad" as const),
                  };
                }
                return {
                  key: item.id,
                  label: t(item.label),
                  icon: item.icon,
                };
              }),
            }))}
          />
        </div>

        {embedded ? (
          <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
            <SectionFade key={section} className="h-full min-w-0">
              {section === "engines" ? <EnginesPage /> : null}
              {section === "models" ? <ModelsPage /> : null}
              {section === "gallery" ? <GalleryPage /> : null}
              {section === "logs" ? <LogsPage /> : null}
            </SectionFade>
          </div>
        ) : (
        <SectionFade
          key={section}
          className={cx(
            "min-w-0 flex-1 px-1",
            section === "interface" && "flex h-full min-h-0 flex-col overflow-hidden",
          )}
        >
          {section === "general" ? (
            <div className="space-y-5">
              <SettingsHeader
                title={t("settings.navGeneral")}
                detail={t("settings.generalDetail")}
              />
              <SettingsGroup title={t("settings.groupAppearance")}>
                <Row
                  title={t("settings.appearance")}
                  detail={t("settings.appearanceDetail")}
                >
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
                </Row>

                <Row
                  title={t("settings.language")}
                  detail={t("settings.languageDetail")}
                >
                  <Segmented
                    value={currentLanguage()}
                    onChange={(value) => changeLanguage(value as LanguageId)}
                    options={[
                      { value: "zh", label: "中文" },
                      { value: "en", label: "English" },
                    ]}
                  />
                </Row>

                <Row
                  title={t("settings.fontPx")}
                  detail={t("settings.fontPxDetail", { min: FONT_PX_MIN, max: FONT_PX_MAX })}
                >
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
                      className="h-8 !w-[72px] text-right font-mono text-[11px] [&::-webkit-inner-spin-button]:ml-1.5 [&::-webkit-outer-spin-button]:ml-1.5"
                    />
                    <span className="text-[11px] text-ink3">px</span>
                  </div>
                </Row>

                {/* 主题色：AccentPicker 走 midou-ui 预设；自定义颜色仍走原生
                    color input（accentPreset="custom" + accentSeed）。 */}
                <div className="py-3.5">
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
                        setDraft({ ...draft, accentPreset: "ember", accentSeed: null });
                        void save({ accentPreset: "ember", accentSeed: null }, t("settings.accentReset"));
                      }}
                    >
                      {t("settings.restoreDefaults")}
                    </Button>
                  </div>
                  <div className="mt-3.5 flex items-center gap-2.5">
                    <AccentPicker
                      // midou-ui 0.4.8 起 value 支持 null = 不选中任何预设点：
                      // 自定义色（"custom"）时不再回落 undefined 跟随 Provider
                      // 而误亮某个预设圆点。
                      value={toAccentTheme(draft.accentPreset)}
                      onChange={(next) => {
                        setDraft({ ...draft, accentPreset: next, accentSeed: null });
                        void save({ accentPreset: next, accentSeed: null }, t("settings.accentUpdated"));
                      }}
                      size="md"
                    />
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
                      <Icon name="check" size={9} />
                    </span>
                  </div>
                </div>
                <Row
                  title={t("settings.reduceMotion")}
                  detail={t("settings.reduceMotionDetail")}
                >
                  <Switch
                    checked={draft.reduceMotion}
                    onChange={(value) => {
                      setDraft({ ...draft, reduceMotion: value });
                      void save({ reduceMotion: value });
                    }}
                    label={t("settings.reduceMotion")}
                  />
                </Row>
              </SettingsGroup>

              <SettingsGroup title={t("settings.groupDesktop")}>
                <Row
                  title={t("settings.launchAtLogin")}
                  detail={t("settings.launchAtLoginDetail")}
                >
                  <Switch
                    checked={settings.launchAtLogin}
                    onChange={(value) => void toggleLaunch(value)}
                    label={t("settings.launchAtLogin")}
                  />
                </Row>
                <Row
                  title={t("settings.trayIcon")}
                  detail={t("settings.trayIconDetail")}
                >
                  <Segmented
                    value={settings.trayIcon}
                    onChange={(value) => void toggleTrayIcon(value)}
                    options={[
                      { value: "dock", label: t("settings.trayDockOnly") },
                      { value: "dock+menubar", label: t("settings.trayDockMenubar") },
                      { value: "menubar", label: t("settings.trayMenubarOnly") },
                    ]}
                  />
                </Row>
                <Row
                  title={t("settings.trayContent")}
                  detail={t("settings.trayContentDetail")}
                >
                  <Segmented
                    value={settings.trayContent}
                    onChange={(value) => void toggleTrayContent(value)}
                    options={[
                      { value: "icon", label: t("settings.trayContentIcon") },
                      { value: "icon+speed", label: t("settings.trayContentIconSpeed") },
                      { value: "speed", label: t("settings.trayContentSpeed") },
                    ]}
                  />
                </Row>
              </SettingsGroup>

              <SettingsGroup
                title={t("settings.groupPricing")}
                description={t("settings.groupPricingDetail")}
              >
                <Row
                  title={t("settings.inputPrice")}
                  detail={t("settings.inputPriceDetail")}
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={priceValues.inputPrice}
                      placeholder="0"
                      onChange={(event) =>
                        setPriceDrafts({
                          ...priceValues,
                          inputPrice: event.target.value.replace(/[^\d.]/g, ""),
                        })
                      }
                      onBlur={() => commitPriceDraft("inputPrice")}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitPriceDraft("inputPrice");
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-8 w-[90px] text-right font-mono text-[11px]"
                    />
                    <span className="text-[11px] text-ink3">¥ / {t("settings.perMillionTokens")}</span>
                  </div>
                </Row>
                <Row
                  title={t("settings.outputPrice")}
                  detail={t("settings.outputPriceDetail")}
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={priceValues.outputPrice}
                      placeholder="0"
                      onChange={(event) =>
                        setPriceDrafts({
                          ...priceValues,
                          outputPrice: event.target.value.replace(/[^\d.]/g, ""),
                        })
                      }
                      onBlur={() => commitPriceDraft("outputPrice")}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitPriceDraft("outputPrice");
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-8 w-[90px] text-right font-mono text-[11px]"
                    />
                    <span className="text-[11px] text-ink3">¥ / {t("settings.perMillionTokens")}</span>
                  </div>
                </Row>
                <Row
                  title={t("settings.cacheDiscount")}
                  detail={t("settings.cacheDiscountDetail")}
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={priceValues.cacheDiscount}
                      placeholder="0"
                      onChange={(event) =>
                        setPriceDrafts({
                          ...priceValues,
                          cacheDiscount: event.target.value.replace(/[^\d.]/g, ""),
                        })
                      }
                      onBlur={() => commitPriceDraft("cacheDiscount")}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitPriceDraft("cacheDiscount");
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-8 w-[90px] text-right font-mono text-[11px]"
                    />
                    <span className="text-[11px] text-ink3">{t("settings.cacheDiscountSuffix")}</span>
                  </div>
                </Row>
              </SettingsGroup>

              <SettingsGroup title={t("settings.groupStartup")}>
                <Row
                  title={t("settings.autoStartEngine")}
                  detail={t("settings.autoStartEngineDetail")}
                >
                  <Switch
                    checked={draft.autoStartEngine}
                    onChange={(value) => {
                      setDraft({ ...draft, autoStartEngine: value });
                      void save({ autoStartEngine: value });
                    }}
                    label={t("settings.autoStartEngine")}
                  />
                </Row>
                <Row
                  title={t("settings.defaultEngine")}
                  detail={t("settings.defaultEngineDetail")}
                >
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
                        toast.success(t("settings.defaultEngineUpdated"));
                      } catch (error) {
                        toast.error(errorMessage(error));
                      }
                    }}
                    className="w-[144px]"
                  />
                </Row>
              </SettingsGroup>

              <SettingsGroup title={t("settings.groupMaintenance")}>
                <Row
                  title={t("settings.onboarding")}
                  detail={t("settings.onboardingDetail")}
                >
                  <Button
                    size="xs"
                    variant="secondary"
                    pill
                    onClick={() => {
                      void updateSettings({ onboarding: "pending" });
                      setPage("overview");
                    }}
                  >
                    {t("settings.open")}
                  </Button>
                </Row>
                <Row
                  title={t("settings.restoreDefaults")}
                  detail={t("settings.resetDetail")}
                >
                  <Button size="xs" variant="secondary" pill onClick={() => setResetOpen(true)}>
                    {t("settings.restore")}
                  </Button>
                </Row>
              </SettingsGroup>
            </div>
          ) : null}

          {section === "source" ? (
            <div className="space-y-5">
              <SettingsHeader
                title={t("settings.modelSource")}
                detail={t("settings.modelSourceDetail")}
              />
              <Card>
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
              </Card>
            </div>
          ) : null}

          {section === "interface" ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="min-h-0 max-h-[48%] shrink-0 overflow-y-auto overscroll-contain pb-3 [@media(max-height:760px)]:max-h-[38%]">
                <div className="space-y-4">
                  <SettingsHeader title={t("settings.interface")} detail={t("settings.interfaceDetail")} />
                  <Card>
                    <div className="mb-2 flex flex-wrap items-center gap-2.5 rounded-[10px] border border-line/70 bg-well/50 px-3.5 py-2.5 dark:bg-white/[0.03]">
                      <PulseDot
                        color={gateway.running ? "var(--good)" : "var(--bad)"}
                        size={8}
                        active={gateway.running}
                        className="[&>span]:transition-colors [&>span]:duration-200"
                      />
                      {/* 状态文字由 snapshot 轮询驱动：keyed 重挂载纯位移入场、旧文字即时移除；
                          状态点变色仍走 CSS transition。 */}
                      <motion.span
                        key={gateway.running ? "running" : "stopped"}
                        initial={{ y: 4 }}
                        animate={{ y: 0 }}
                        transition={springs.snappy}
                        className="text-[12px] font-medium text-ink"
                      >
                        {gateway.running ? t("settings.running") : t("settings.notRunning")}
                      </motion.span>
                      <span className="select-text rounded-[6px] bg-well px-2 py-0.5 font-mono text-[11px] text-ink2">
                        {gatewayBase}
                      </span>
                      <CopyButton
                        text={gatewayBase}
                        label={t("settings.copyGatewayAddress")}
                        copiedLabel={t("common.copied")}
                        className="ml-auto"
                      />
                    </div>
                    <Row
                      title={t("settings.gatewayPort")}
                      detail={t("settings.gatewayPortDetail")}
                    >
                      <Input
                        value={gatewayPort}
                        onChange={(event) => {
                          portDirty.current = true;
                          setGatewayPort(event.target.value.replace(/\D/g, ""));
                        }}
                        className="h-8 w-[88px] text-right font-mono text-[11px]"
                      />
                    </Row>
                    <Row title={t("settings.auth")} detail={t("settings.authDetail")}>
                      <Pill tone="neutral">{t("settings.authOff")}</Pill>
                    </Row>
                    <div className="mt-3 flex justify-end gap-1.5 border-t border-line/70 pt-4">
                      <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(gatewayBase)}>
                        {t("settings.copyBaseUrl")}
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => void restartGateway()}>
                        {t("settings.restartGateway")}
                      </Button>
                    </div>
                  </Card>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 flex-col border-t border-line/70 pt-3.5">
                <GatewayModels
                  settings={settings}
                  engines={enginesAll}
                  baseUrl={gatewayBase}
                  updateSettings={updateSettings}
                />
              </div>
            </div>
          ) : null}

          {section === "chat" ? (
            <div className="space-y-5">
              <SettingsHeader title={t("settings.chat")} detail={t("settings.chatDetail")} />
              <section>
                <h3 className="mb-2.5 px-0.5 text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  {t("settings.groupChatSampling")}
                </h3>
                <Card>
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
                </Card>
              </section>

              <section>
                <h3 className="mb-2.5 px-0.5 text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  {t("settings.groupChatPrompt")}
                </h3>
                <Card className="space-y-4">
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
                  <Collapsible open={draft.thinkingMode === "on"}>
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
                  </Collapsible>
                </div>
                <Field label={t("settings.systemPrompt")} hint={t("settings.systemPromptHint")}>
                  <Textarea
                    rows={8}
                    value={draft.systemPrompt}
                    placeholder={t("settings.systemPromptPlaceholder")}
                    onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
                  />
                </Field>
                </Card>
              </section>

              {/* 隐藏对话页：顶栏切换器去掉对话项，概览的「去对话」按钮一并隐藏 */}
              <SettingsGroup title={t("settings.groupChatDisplay")}>
                <Row
                  title={t("settings.hideChatPage")}
                  detail={t("settings.hideChatPageDetail")}
                >
                  <Switch
                    checked={draft.hideChatPage}
                    onChange={(value) => {
                      setDraft({ ...draft, hideChatPage: value });
                      void save({ hideChatPage: value });
                    }}
                    label={t("settings.hideChatPage")}
                  />
                </Row>
              </SettingsGroup>

              <div className="flex justify-end gap-2 pt-1">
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
            </div>
          ) : null}

          {section === "about" ? (
            <div className="space-y-5">
              <SettingsHeader
                title={t("settings.navAbout")}
                detail={t("settings.aboutDetail")}
              />
              <Card>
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
                </div>
              </Card>
              <UpdateCard />
              <SettingsGroup title={t("settings.groupEnvironment")}>
                <Row
                  title={t("settings.supportDir")}
                  detail={<span className="select-text break-all font-mono text-[10px]">{supportDir}</span>}
                >
                  <div className="flex gap-1">
                    <CopyButton
                      text={supportDir}
                      label={t("settings.copySupportDir")}
                      copiedLabel={t("common.copied")}
                    />
                    <IconButton icon="folder" label={t("settings.revealInFinder")} onClick={() => void api.revealPath(supportDir)} />
                  </div>
                </Row>
                <Row
                  title={t("settings.runtime")}
                  detail={`${hardware.platform} · ${hardware.chip}`}
                >
                  <span className="font-mono text-[11px] text-ink3">{t("settings.cpuCores", { count: hardware.cpuCores })}</span>
                </Row>
                {latestMerge ? (
                  <Row
                    title={t("settings.latestMerge")}
                    detail={<span className="break-words">{latestMerge.subject}</span>}
                  >
                    <span className="font-mono text-[11px] text-ink3">
                      {latestMerge.hash} · {latestMerge.date}
                    </span>
                  </Row>
                ) : null}
              </SettingsGroup>
              <SettingsGroup title={t("settings.groupLicense")}>
                <Row title={t("settings.licenseTitle")} detail={t("settings.licenseDetail")}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      api.openLegalDoc("license").catch((error) => toast.error(errorMessage(error)))
                    }
                  >
                    {t("settings.open")}
                  </Button>
                </Row>
                <Row title={t("settings.thirdPartyNotices")} detail={t("settings.thirdPartyNoticesDetail")}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      api.openLegalDoc("notices").catch((error) => toast.error(errorMessage(error)))
                    }
                  >
                    {t("settings.open")}
                  </Button>
                </Row>
              </SettingsGroup>
              <PoweredByCard />
            </div>
          ) : null}
        </SectionFade>
        )}
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title={t("settings.resetTitle")}
        width={420}
        closeLabel={t("common.close")}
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
                  accentPreset: "ember",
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
