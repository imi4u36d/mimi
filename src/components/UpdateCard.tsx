// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useTranslation } from "react-i18next";

import { Button, Card, cx } from "midou-ui";

import { MarkdownView } from "./Markdown";
import { useUpdater } from "../lib/updater";

/// 设置页「关于」分区的「应用更新」卡：手动检查、启动静默检查的结果、
/// release notes、下载进度与重启生效入口都在这里。只订阅 updater 状态，
/// 下载进度不会拖着整个设置页重渲染。
export function UpdateCard() {
  const { t } = useTranslation();
  const status = useUpdater((state) => state.status);
  const version = useUpdater((state) => state.version);
  const body = useUpdater((state) => state.body);
  const progress = useUpdater((state) => state.progress);
  const error = useUpdater((state) => state.error);
  const checkForUpdate = useUpdater((state) => state.checkForUpdate);
  const downloadAndInstall = useUpdater((state) => state.downloadAndInstall);
  const restartApp = useUpdater((state) => state.restartApp);
  const dismiss = useUpdater((state) => state.dismiss);

  const expanded =
    status === "available" || status === "downloading" || status === "ready";

  const detail =
    status === "checking"
      ? t("settings.checkingUpdate")
      : status === "uptodate"
        ? t("settings.upToDate")
        : status === "available"
          ? t("settings.updateFound", { version: version ?? "" })
          : status === "downloading"
            ? progress !== null
              ? t("settings.downloadingProgress", { percent: progress })
              : t("settings.downloading")
            : status === "ready"
              ? t("settings.updateReady")
              : status === "error"
                ? (error ?? t("settings.checkUpdateFailed"))
                : t("settings.updateDetailIdle");

  return (
    <Card>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
            {t("settings.updateTitle")}
          </div>
          <div
            className={cx(
              "mt-0.5 truncate text-[12px]",
              status === "error" ? "text-bad" : "text-ink3",
            )}
          >
            {detail}
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={status === "checking"}
          disabled={status === "downloading" || status === "ready"}
          onClick={() => void checkForUpdate()}
        >
          {t("settings.checkUpdate")}
        </Button>
      </div>
      {expanded && version ? (
        <div className="mt-3 space-y-2.5 border-t border-line/70 pt-3">
          {body ? (
            <div className="max-h-44 overflow-y-auto rounded-[10px] border border-line/70 bg-well/50 px-3 py-2 text-[12px] dark:bg-white/[0.03]">
              <MarkdownView text={body} />
            </div>
          ) : null}
          {status === "downloading" && progress !== null ? (
            <div className="h-1.5 overflow-hidden rounded-full bg-well">
              <div
                className="h-full rounded-full bg-accent-fill transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          ) : null}
          {status === "ready" ? (
            <div className="text-[12px] text-ink3">{t("settings.updateReadyDetail")}</div>
          ) : null}
          <div className="flex gap-1.5">
            {status === "available" ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void downloadAndInstall()}
              >
                {t("settings.downloadInstall")}
              </Button>
            ) : null}
            {status === "ready" ? (
              <Button variant="primary" size="sm" onClick={() => void restartApp()}>
                {t("settings.restartToUpdate")}
              </Button>
            ) : null}
            {status === "available" ? (
              <Button variant="ghost" size="sm" onClick={dismiss}>
                {t("settings.later")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
