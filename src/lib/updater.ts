// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 应用内更新管线：启动时静默检查、设置页「关于」手动检查，发现新版本后
// 一键下载签名的更新包、原地替换 .app 并重启生效。
//
// 更新包与签名由 scripts/release.sh 随 release 发布：
// MIMI-<version>-<arch>.app.tar.gz + .sig（minisign）+ update.json（manifest）。
// 正式版使用 tauri.conf.json 的 plugins.updater endpoint；测试版由 Rust
// 按 Release 列表动态指定 endpoint，下载和验签仍走同一个 updater.pipeline。

import { create } from "zustand";
import { Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { toast } from "./toast";

import i18n from "../i18n";
import { api, errorMessage } from "./api";
import type { UpdateChannel } from "./types";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "uptodate"
  | "available"
  | "downloading"
  | "ready"
  | "error";

interface UpdateStore {
  channel: UpdateChannel;
  status: UpdateStatus;
  /** 更新服务器公告的版本号。 */
  version: string | null;
  /** 更新服务器公告的 release notes（markdown）。 */
  body: string | null;
  /** 下载进度 0–100；null 表示服务器没有给出总大小。 */
  progress: number | null;
  error: string | null;
  setChannel: (channel: UpdateChannel) => void;
  checkForUpdate: (opts?: { silent?: boolean }) => Promise<void>;
  downloadAndInstall: () => Promise<void>;
  restartApp: () => Promise<void>;
  dismiss: () => void;
}

// Update 实例持有 Rust 侧资源，不进 store（store 只放可序列化状态）；
// 被替换或 dismiss 时关闭。
let handle: Update | null = null;
let checkSequence = 0;

// 下载进度最多每 150ms 写一次 store：chunk 事件是高频的，逐条写入会让订阅
// 组件按 chunk 频率重渲染（与 store.ts 下载进度的合并节奏一致）。
const PROGRESS_FLUSH_MS = 150;
const UPDATE_CHANNEL_STORAGE_KEY = "mimi.updateChannel";

function storedUpdateChannel(): UpdateChannel {
  try {
    return localStorage.getItem(UPDATE_CHANNEL_STORAGE_KEY) === "test" ? "test" : "stable";
  } catch {
    return "stable";
  }
}

function persistUpdateChannel(channel: UpdateChannel) {
  try {
    localStorage.setItem(UPDATE_CHANNEL_STORAGE_KEY, channel);
  } catch {
    // The in-memory channel still works when storage is restricted.
  }
}

export const useUpdater = create<UpdateStore>((set, get) => ({
  channel: storedUpdateChannel(),
  status: "idle",
  version: null,
  body: null,
  progress: null,
  error: null,

  checkForUpdate: async (opts) => {
    const silent = opts?.silent ?? false;
    // ready（更新包已安装、等重启）时重查没有意义：运行版本仍是旧版，check()
    // 会把同一版本再报成「新版本」，把已装好的更新打回 available 并丢掉重启入口。
    if (get().status === "checking" || get().status === "ready") return;
    const channel = get().channel;
    const sequence = ++checkSequence;
    closeHandle();
    set({ status: "checking", error: null });
    try {
      const metadata = await api.checkUpdate(channel);
      const update = metadata ? new Update(metadata) : null;
      if (sequence !== checkSequence || get().channel !== channel) {
        if (update) void update.close().catch(() => undefined);
        return;
      }
      if (!update) {
        set({
          status: "uptodate",
          version: null,
          body: null,
          progress: null,
        });
        if (!silent) toast.success(i18n.t("settings.upToDate"));
        return;
      }
      handle = update;
      set({
        status: "available",
        version: update.version,
        body: update.body ?? null,
        progress: null,
      });
    } catch (error) {
      if (sequence !== checkSequence || get().channel !== channel) return;
      const message = errorMessage(error);
      set({ status: "error", error: message });
      if (!silent) toast.error(i18n.t("settings.checkUpdateFailed"), message);
    }
  },

  setChannel: (channel) => {
    if (get().channel === channel) return;
    // Invalidate an in-flight check before clearing the old channel's handle.
    checkSequence += 1;
    closeHandle();
    persistUpdateChannel(channel);
    set({
      channel,
      status: "idle",
      version: null,
      body: null,
      progress: null,
      error: null,
    });
  },

  downloadAndInstall: async () => {
    const update = handle;
    if (!update) return;
    // 服务器不给总大小时 progress 保持 null：卡片显示「正在下载…」文案，
    // 而不是一条永远停在 0% 的进度条。
    set({ status: "downloading", progress: null, error: null });
    let total: number | null = null;
    let downloaded = 0;
    let lastFlushAt = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const now = Date.now();
          if (total !== null && total > 0 && now - lastFlushAt >= PROGRESS_FLUSH_MS) {
            lastFlushAt = now;
            // 留最后 1% 给安装阶段：下载先到 100 会让界面像卡住。
            set({ progress: Math.min(99, Math.round((downloaded / total) * 100)) });
          }
        }
      });
      set({ status: "ready", progress: 100 });
    } catch (error) {
      const message = errorMessage(error);
      set({ status: "error", error: message });
      toast.error(i18n.t("settings.installUpdateFailed"), message);
    }
  },

  restartApp: async () => {
    try {
      await relaunch();
    } catch (error) {
      const message = errorMessage(error);
      set({ status: "error", error: message });
      toast.error(i18n.t("settings.restartFailed"), message);
    }
  },

  dismiss: () => {
    checkSequence += 1;
    closeHandle();
    set({ status: "idle", version: null, body: null, progress: null, error: null });
  },
}));

function closeHandle() {
  if (!handle) return;
  void handle.close().catch(() => undefined);
  handle = null;
}

/** 启动静默检查：只在发现新版本时提示；失败不打扰，状态落在设置页「关于」。 */
export async function startupUpdateCheck(opts?: { onOpenUpdate?: () => void }) {
  await useUpdater.getState().checkForUpdate({ silent: true });
  const { status, version } = useUpdater.getState();
  if (status === "available" && version) {
    if (opts?.onOpenUpdate) {
      toast({
        tone: "accent",
        title: i18n.t("settings.updateFound", { version }),
        action: {
          label: i18n.t("settings.goUpdate"),
          onClick: opts.onOpenUpdate,
        },
      });
    } else {
      toast.info(i18n.t("settings.updateFoundToast", { version }));
    }
  }
}
