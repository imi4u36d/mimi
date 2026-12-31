// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import {
  AccentSync,
  BootScreen,
  FullscreenSync,
  Topbar,
} from "./components/Chrome";
import { CommandPalette } from "./components/CommandPalette";
import { StarPromptCard } from "./components/StarPromptCard";
import { ToastIsland } from "./components/ToastIsland";
import { cx, MidouProvider } from "midou-ui";
import { toAccentTheme } from "./lib/accent";
import { startupUpdateCheck } from "./lib/updater";
import type { PageId } from "./lib/types";
import { useApp } from "./store";
import { ChatPage } from "./pages/Chat";
import { OverviewPage } from "./pages/Overview";
import { PanelPage } from "./pages/Panel";
import { SettingsPage } from "./pages/Settings";

declare global {
  interface Window {
    __mimiMounted?: boolean;
  }
}

function currentWindowLabel(): string | null {
  try {
    return getCurrentWindow().label;
  } catch {
    return null;
  }
}

export default function App() {
  const isPanel = currentWindowLabel() === "panel";
  const init = useApp((state) => state.init);
  const appearance = useApp((state) => state.snapshot?.settings.appearance);
  const accentPreset = useApp((state) => state.snapshot?.settings.accentPreset);
  const reduceMotion = useApp((state) => state.snapshot?.settings.reduceMotion ?? false);

  // 面板窗口与主窗口各自持有独立的 store，启动数据管线两边都要跑。
  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    window.__mimiMounted = true;
  }, []);

  // 主窗口关闭了 Tauri 的原生拖放（dragDropEnabled=false）以使用 HTML5 拖放：
  // 整窗拦掉浏览器默认的「打开拖入文件」，非图片文件拖到窗口上不会导航离开页面。
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => {
      if (!event.dataTransfer) return;
      if (!Array.from(event.dataTransfer.types).includes("Files")) return;
      event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);

  // 主题在窗口根统一注入：两个窗口各自持有 store，设置到达前后都由
  // MidouProvider 托管 .dark / data-accent / .reduce-motion；AccentSync
  // 只负责「自定义品牌色」的内联覆盖通道。面板窗口透明无边框：应用不再
  // 给 body 铺底色，WebView 自身透明，由页内卡片带边距与投影。
  return (
    <MidouProvider
      mode={appearance ?? "system"}
      accent={toAccentTheme(accentPreset ?? "ember") ?? "ember"}
      reducedMotion={reduceMotion}
      iconWeight="regular"
    >
      <AccentSync />
      {isPanel ? <PanelPage /> : <MainApp />}
    </MidouProvider>
  );
}

function MainApp() {
  const loading = useApp((state) => state.loading);
  const hasSnapshot = useApp((state) => state.snapshot !== null);
  // App 是 Topbar / 当前页的父节点：这里不能再订阅整个 snapshot，
  // 否则下载进度、引擎状态、聊天落盘都会把整棵 UI 重新渲染一遍。
  const reduceMotion = useApp((state) => state.snapshot?.settings.reduceMotion ?? false);
  const page = useApp((state) => state.page);

  // 对话页是切换成本最高的一页（消息 Markdown、输入框镜像层、Welcome SVG
  // 滤镜）；挂载后常驻，切走只是隐藏，回来时不再重建整棵 DOM。
  const chatMountedRef = useRef(false);
  if (page === "chat") chatMountedRef.current = true;

  // 启动静默检查更新：只在发现新版本时提示；失败不打扰，状态落在设置页
  // 「关于」。面板窗口不检查（能力里没有 updater 权限）。
  useEffect(() => {
    void startupUpdateCheck({
      onOpenUpdate: () => useApp.getState().openSettingsSection("about"),
    });
  }, []);

  // 隐藏层里的输入框不能继续持有键盘焦点，否则快捷键切走后键入仍会落进
  // 看不见的页面。
  useEffect(() => {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused.closest('[data-active="false"]')
    ) {
      focused.blur();
    }
  }, [page]);

  // 全局快捷键：⌘K 命令面板、⌘N 新对话、⌘, 设置、⌘B 折叠/展开对话侧边栏
  // （仅对话页）、⌘1/⌘2 切页。
  useEffect(() => {
    const numberPages: Record<string, PageId> = {
      Digit1: "chat",
      Digit2: "overview",
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (!event.metaKey || event.shiftKey) return;
      const state = useApp.getState();

      if (event.ctrlKey || event.altKey) return;

      if (event.code === "KeyK") {
        event.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }
      if (event.code === "Comma") {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        state.setPage("settings");
        return;
      }
      if (event.code === "KeyN") {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        void state.startNewChat();
        return;
      }
      if (event.code === "KeyB") {
        // 折叠/展开对话历史侧边栏：与顶栏左簇同作用域，只在对话页响应。
        if (state.page !== "chat") return;
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        state.setHistoryOpen(!state.historyOpen);
        return;
      }
      const targetPage = numberPages[event.code];
      if (targetPage) {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        // 隐藏对话页时 ⌘1 不再落到对话页，改回概览。
        const hideChat = state.snapshot?.settings?.hideChatPage ?? false;
        state.setPage(targetPage === "chat" && hideChat ? "overview" : targetPage);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (loading || !hasSnapshot) {
    return <BootScreen />;
  }

  return (
    <div className="relative flex h-screen min-h-0 select-none bg-canvas text-ink antialiased">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        <Topbar />
        <div className="flex min-h-0 flex-1">
          <main className="relative min-h-0 flex-1 overflow-hidden">
            {page === "overview" ? (
              <div className={pageLayer(true)} data-active="true">
                <OverviewPage />
              </div>
            ) : null}
            {chatMountedRef.current ? (
              <div
                className={pageLayer(page === "chat")}
                data-active={page === "chat" ? "true" : "false"}
                aria-hidden={page === "chat" ? undefined : true}
                inert={page === "chat" ? undefined : true}
              >
                <ChatPage />
              </div>
            ) : null}
            {page === "settings" ? (
              <div className={pageLayer(true)} data-active="true">
                <SettingsPage />
              </div>
            ) : null}
            {reduceMotion ? null : (
              <motion.div
                key={page}
                aria-hidden="true"
                initial={{ opacity: 1 }}
                animate={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="pointer-events-none absolute inset-0 z-[2] bg-canvas"
              />
            )}
          </main>
        </div>
      </div>
      <FullscreenSync />
      <StarPromptCard />
      <ToastIsland />
      <CommandPalette />
    </div>
  );
}

/// 常驻页层：当前页完整可见可交互；非当前页保留约 0.001 的透明度并暂停
/// 全部动画——看不见但布局与 DOM 都在，切回对话页无需重建消息、也不重新
/// 排版。页面淡入由上面的纯色遮罩完成，页面本身不参与 opacity 动画
/// （WKWebView 对整页透明度动画会连 SVG 滤镜一起逐帧合成）。
function pageLayer(active: boolean): string {
  return cx(
    "absolute inset-0",
    active
      ? "z-[1] opacity-100"
      // !important 才能压过组件内联的 animation 简写（简写会把
      // animation-play-state 重置为 running）。
      : "pointer-events-none z-0 opacity-[0.001] " +
          "[&[data-active=false]_*]:[animation-play-state:paused]! " +
          "[&[data-active=false]_*::before]:[animation-play-state:paused]! " +
          "[&[data-active=false]_*::after]:[animation-play-state:paused]!",
  );
}
