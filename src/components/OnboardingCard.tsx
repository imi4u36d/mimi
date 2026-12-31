// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useState } from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { AppMark } from "./Brand";
import { Button, Card, cx, springs } from "midou-ui";
import { toast } from "../lib/toast";
import { api, errorMessage } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import { displayModel } from "../lib/format";
import type { EngineView } from "../lib/types";
import { useApp } from "../store";

/// 首启三步引导卡：装引擎 → 下模型 → 启动。三步判定全部从 snapshot 派生
/// （installed / models / runtime.state），engine://status 事件实时刷新勾销。
/// 概览页在 settings.onboarding 为 pending 时渲染它；三步全勾由调用方落盘
/// done 并切到成功态，「跳过引导」落盘 dismissed。
export function OnboardingCard({
  engine,
  phase,
  onFinish,
}: {
  engine: EngineView | null;
  phase: "steps" | "ready";
  onFinish: () => void;
}) {
  const { t } = useTranslation();
  const updateSettings = useApp((state) => state.updateSettings);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const setPage = useApp((state) => state.setPage);
  const [starting, setStarting] = useState(false);

  const installedPack = engine?.installed ?? null;
  const installed = Boolean(installedPack);
  const hasModel = installed && (engine?.models.length ?? 0) > 0;
  const running = engine?.runtime.state === "ready";
  const booting =
    engine?.runtime.state === "starting" || engine?.runtime.state === "loading";

  const startModel =
    engine?.runtime.model ??
    engine?.lastModel ??
    engine?.models.find((row) => !isImageModel(row))?.id ??
    null;

  const handleStart = async () => {
    if (!engine || starting || booting) return;
    setStarting(true);
    try {
      await api.startEngine(engine.id, startModel);
      toast.info(t("overview.engineStarting", { name: engine.name }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setStarting(false);
    }
  };

  const readyRows = [
    {
      title: t("onboarding.stepInstallTitle"),
      note: installedPack
        ? `${t("onboarding.readyInstalled")} · ${engine?.name ?? ""} v${installedPack.version}`
        : "",
    },
    {
      title: t("onboarding.stepModelTitle"),
      note: startModel
        ? `${t("onboarding.readyModel")} · ${displayModel(startModel)}`
        : "",
    },
    {
      title: t("onboarding.stepStartTitle"),
      note: t("onboarding.readyRunning"),
    },
  ];

  const doneCount = [installed, hasModel, running].filter(Boolean).length;
  const steps = [
    {
      title: t("onboarding.stepInstallTitle"),
      desc: t("onboarding.stepInstallDesc"),
      done: installed,
      action: t("onboarding.stepInstallAction"),
      enabled: true,
      loading: false,
      onAction: () => openSettingsSection("engines"),
    },
    {
      title: t("onboarding.stepModelTitle"),
      desc: t("onboarding.stepModelDesc"),
      done: hasModel,
      action: t("onboarding.stepModelAction"),
      enabled: installed,
      loading: false,
      onAction: () => openSettingsSection("models"),
    },
    {
      title: t("onboarding.stepStartTitle"),
      desc: t("onboarding.stepStartDesc"),
      done: running,
      action: t("onboarding.stepStartAction"),
      enabled: hasModel,
      loading: starting || booting,
      onAction: () => void handleStart(),
    },
  ];

  return (
    <Card padding="none" className="w-full max-w-[520px] px-5 py-4">
      {/* phase 切换（steps→ready）keyed 重挂载纯位移入场：步骤完成由 snapshot 轮询
          驱动，卡框保持稳定；入场不动 opacity，避免窗口不可见时冻结在首帧渲染空白。 */}
      {phase === "ready" ? (
        <motion.div
          key="ready"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={springs.gentle}
        >
          <div className="flex items-center gap-3">
            <AppMark size={40} />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-ink">
                {t("onboarding.readyTitle")}
              </div>
              <div className="text-[11.5px] text-ink3">
                {t("onboarding.readySubtitle")}
              </div>
            </div>
          </div>
          <div className="mt-3">
            {readyRows.map((row) => (
              <div
                key={row.title}
                className="flex items-start gap-3 border-t border-line py-2.5"
              >
                <span className="mt-0.5 flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-white">
                  ✓
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-ink">{row.title}</div>
                  {row.note ? (
                    <div className="text-[11.5px] text-ink3">{row.note}</div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              icon="chat"
              onClick={() => {
                onFinish();
                setPage("chat");
              }}
            >
              {t("onboarding.readyCta")}
            </Button>
            <Button size="sm" variant="ghost" onClick={onFinish}>
              {t("onboarding.readyClose")}
            </Button>
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="steps"
          initial={{ y: 6 }}
          animate={{ y: 0 }}
          transition={springs.gentle}
        >
          <div className="flex items-center gap-3">
            <AppMark size={40} />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-ink">
                {t("onboarding.title")}
              </div>
              <div className="text-[11.5px] text-ink3">{t("onboarding.subtitle")}</div>
            </div>
          </div>
          <div className="mt-3">
            {steps.map((step, index) => (
              <div
                key={step.title}
                className="flex items-start gap-3 border-t border-line py-3"
              >
                <span
                  className={cx(
                    "mt-0.5 flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full border-2 text-[11px] font-semibold transition-colors duration-200",
                    step.done
                      ? "border-transparent bg-accent text-white"
                      : step.enabled
                        ? "border-accent text-accent"
                        : "border-line text-ink3",
                  )}
                >
                  {/* 勾销由 snapshot 轮询驱动：即时显形；圆圈底色仍走 CSS transition。 */}
                  {step.done ? "✓" : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={cx(
                      "text-[13px] font-semibold transition-colors duration-200",
                      step.done || step.enabled ? "text-ink" : "text-ink3",
                    )}
                  >
                    {step.title}
                  </div>
                  <div className="text-[11.5px] text-ink3">{step.desc}</div>
                </div>
                {/* 按钮消失由步骤完成轮询驱动：即时移除；入场只用位移不动 opacity。 */}
                {step.done ? null : (
                  <motion.span
                    initial={{ y: 4 }}
                    animate={{ y: 0 }}
                    transition={springs.snappy}
                  >
                    <Button
                      size="xs"
                      variant={step.enabled ? "primary" : "secondary"}
                      disabled={!step.enabled}
                      loading={step.loading}
                      onClick={step.onAction}
                    >
                      {step.action}
                    </Button>
                  </motion.span>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-line pt-3">
            <span className="text-[11.5px] text-ink3">
              {t("onboarding.progress", { done: doneCount, total: 3 })}
            </span>
            <button
              type="button"
              className="text-[11.5px] text-ink3 underline-offset-2 hover:text-ink2 hover:underline"
              onClick={() => void updateSettings({ onboarding: "dismissed" })}
            >
              {t("onboarding.skip")}
            </button>
          </div>
        </motion.div>
      )}
    </Card>
  );
}