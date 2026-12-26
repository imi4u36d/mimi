// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import i18n from "../i18n";
import { api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import type { ChatThread } from "../lib/types";
import { threadHasContent, useApp } from "../store";
import {
  ChatSessionGroup,
  ChatSessionItem,
  ChatSidebar,
  Empty,
  getHighestSessionStatus,
  toast,
  useOverlayEscape,
} from "midou-ui";

/// 对话历史侧边栏：对话页左侧栏的主体内容。外壳——推开式布局、收起态
/// 悬浮双键触发器、右缘拖拽调宽与窄窗抽屉降级——由 Chat.tsx 里的
/// ChatSidebarLayout 承载；这里只负责侧栏自身的页头、搜索、分组列表与
/// 空态。置顶、原地重命名与删除走库的行级 Portal 菜单，删除带菜单内
/// 二次点击确认防误删。
export function ChatHistorySidebar({
  open,
  onClose,
  onNewChat,
  streamingThreadIds,
}: {
  open: boolean;
  onClose: () => void;
  onNewChat: () => void;
  streamingThreadIds: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const chat = useApp((state) => state.snapshot?.chat);
  const applyChat = useApp((state) => state.applyChat);

  // Escape 收起侧边栏。钩子放在侧边栏组件内部：它的 effect 比
  // ChatSidebarLayout 的抽屉层先入 overlay 栈（子组件先于父组件），
  // 窄窗抽屉模式下库的层仍居栈顶，焦点陷阱与 Tab 循环不被遮蔽；推开
  // 模式本层即最上层页面层，行内菜单与原地重命名在栈顶时优先消费按键。
  useOverlayEscape(open, onClose);

  const threads = useMemo(
    () => (chat?.threads ?? []).filter(threadHasContent),
    [chat?.threads],
  );
  const activeThreadId = chat?.activeThreadId ?? null;

  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return threads;
    return threads.filter((thread) =>
      thread.title.toLowerCase().includes(needle),
    );
  }, [threads, query]);
  const groups = useMemo(() => groupThreads(filtered), [filtered, t]);

  const openThread = async (thread: ChatThread) => {
    try {
      await useApp.getState().selectPageForThread(thread.id);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const pinThread = async (thread: ChatThread) => {
    try {
      applyChat(await api.pinChat(thread.id, !thread.pinnedAt));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const renameThread = async (thread: ChatThread, nextTitle: string) => {
    try {
      applyChat(await api.renameChat(thread.id, nextTitle.trim() || thread.title));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const deleteThread = async (thread: ChatThread) => {
    try {
      applyChat(await api.deleteChat(thread.id));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <ChatSidebar
      title={
        <span className="inline-flex items-center gap-1.5">
          <span>{t("chat.history")}</span>
          <span className="num rounded-[5px] bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] px-1.5 py-px text-[10px] font-normal text-ink3">
            {threads.length}
          </span>
        </span>
      }
      onClose={onClose}
      onNewChat={onNewChat}
      searchValue={query}
      onSearchChange={setQuery}
      searchPlaceholder={t("chat.searchTitles")}
      searchClearLabel={t("common.clearSearch")}
      labels={{
        close: t("chat.collapseHistory"),
        newChat: t("chat.newChatAction"),
        moreActions: t("chat.threadActions"),
        pin: t("chat.pin"),
        unpin: t("chat.unpin"),
        rename: t("chat.rename"),
        delete: t("chat.delete"),
        confirmDelete: t("chat.confirmDelete"),
      }}
    >
      {groups.length === 0 ? (
        query ? (
          <div className="px-2 py-8 text-center">
            <div className="text-[11.5px] text-ink3">{t("chat.noMatchingChats")}</div>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="mt-1.5 text-[11.5px] font-medium text-accent hover:underline"
            >
              {t("chat.clearSearch")}
            </button>
          </div>
        ) : (
          <Empty
            icon="chat"
            title={t("chat.noChatsYet")}
            detail={t("chat.noChatsDetail")}
            className="!px-4 !py-14"
          />
        )
      ) : (
        groups.map((group) => (
          <ChatSessionGroup
            key={group.label}
            id={group.label}
            title={group.label}
            collapsedStatus={getHighestSessionStatus(
              group.threads.map((thread) =>
                streamingThreadIds.has(thread.id) ? "running" : "idle",
              ),
            )}
          >
            {group.threads.map((thread) => (
              <ChatSessionItem
                key={thread.id}
                id={thread.id}
                title={thread.title || "…"}
                active={activeThreadId === thread.id}
                pinned={Boolean(thread.pinnedAt)}
                status={streamingThreadIds.has(thread.id) ? "running" : "idle"}
                meta={relativeTime(thread.updatedAt)}
                onSelect={() => void openThread(thread)}
                onRename={(nextTitle) => void renameThread(thread, nextTitle)}
                onTogglePin={() => void pinThread(thread)}
                onDelete={() => void deleteThread(thread)}
              />
            ))}
          </ChatSessionGroup>
        ))
      )}
    </ChatSidebar>
  );
}

/// 置顶一组，其余按更新时间分桶；与侧边栏旧版的历史分组一致。
function groupThreads(threads: ChatThread[]) {
  const pinned = threads.filter((thread) => thread.pinnedAt);
  const rest = threads.filter((thread) => !thread.pinnedAt);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const day = 86400000;
  const buckets: Array<{ label: string; from: number; to: number }> = [
    { label: i18n.t("chat.groupToday"), from: startOfToday, to: Number.POSITIVE_INFINITY },
    { label: i18n.t("chat.groupYesterday"), from: startOfToday - day, to: startOfToday },
    {
      label: i18n.t("chat.groupLast7Days"),
      from: startOfToday - 7 * day,
      to: startOfToday - day,
    },
    {
      label: i18n.t("chat.groupLast30Days"),
      from: startOfToday - 30 * day,
      to: startOfToday - 7 * day,
    },
    { label: i18n.t("chat.groupEarlier"), from: 0, to: startOfToday - 30 * day },
  ];
  const groups: Array<{ label: string; threads: ChatThread[] }> = [];
  if (pinned.length) groups.push({ label: i18n.t("chat.groupPinned"), threads: pinned });
  for (const bucket of buckets) {
    const rows = rest.filter((thread) => {
      const time = thread.updatedAt * 1000;
      return time >= bucket.from && time < bucket.to;
    });
    if (rows.length) groups.push({ label: bucket.label, threads: rows });
  }
  return groups;
}