// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { AnimatePresence, motion } from "motion/react";
import { createPortal } from "react-dom";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import { EngineMark } from "../components/Brand";
import { AssistantTrace } from "../components/AssistantTrace";
import { ChatHistorySidebar } from "../components/ChatHistorySidebar";
import { LocalImage } from "../components/LocalImage";
import { MarkdownView } from "../components/Markdown";
import { Model3dViewport } from "../components/Model3dViewport";
import { ModelThinkingPicker } from "../components/ModelThinkingPicker";
import {
  AttachmentChip,
  AttachButton,
  Composer,
  ComposerToggle,
  SendButton,
} from "../components/ChatComposerParts";
import { ChatSidebarLayout } from "../components/ChatSidebarParts";
import {
  Button,
  Callout,
  Collapsible,
  Icon,
  Input,
  MenuDivider,
  MenuItem,
  Modal,
  Pill,
  Segmented,
  Slider,
  Spinner,
  Textarea,
  ThinkingIndicator,
  copyText,
  cx,
  easings,
  springs,
  usePresence,
} from "midou-ui";
import { toast } from "../lib/toast";
import i18n from "../i18n";
import { api, errorMessage } from "../lib/api";
import {
  attachmentExt,
  attachmentKindOf,
  duration,
  maskToolMarkup,
  stateLabel,
  MAX_ATTACHMENT_TEXT_BYTES,
} from "../lib/format";
import type {
  AttachmentPick,
  ChatMessage,
  EngineView,
  ModelRow,
  Settings,
  UserAttachment,
} from "../lib/types";
import { useApp } from "../store";

/// 输入框一次最多几张附件：与原生版的视觉输入上限一致。
const MAX_ATTACHMENTS = 4;

/// 有些截图工具会在剪贴板里顺带留一段图片名；只有这种文字才让位给位图，
/// 普通整句正文仍然走正常粘贴。
function looksLikeImageReference(text: string): boolean {
  if (!text || text.includes("\n") || text.length > 260) return false;
  if (text.toLowerCase().startsWith("file://")) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|tiff?)$/i.test(text);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error(i18n.t("chat.clipboardImageFailed")));
    reader.readAsDataURL(file);
  });
}

/// 字节截断可能落在多字节字符中间：FileReader 会用 U+FFFD 替换残尾，
/// 使解码结果超出字节上限。按码点回退到上限内的最长前缀。
function trimToUtf8Limit(text: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= MAX_ATTACHMENT_TEXT_BYTES) return text;
  let out = text;
  while (encoder.encode(out).length > MAX_ATTACHMENT_TEXT_BYTES) {
    const last = out.codePointAt(out.length - 1);
    out = out.slice(0, out.length - (last !== undefined && last > 0xffff ? 2 : 1));
  }
  return out;
}

/// 拖入的文本/代码文件先截断再落盘：误拖几个 GB 的文件也不会整份进内存。
function readAsTextSlice(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(trimToUtf8Limit(String(reader.result ?? "")));
    reader.onerror = () => reject(reader.error ?? new Error(i18n.t("chat.fileReadFailed")));
    reader.readAsText(file.slice(0, MAX_ATTACHMENT_TEXT_BYTES));
  });
}

export function ChatPage() {
  const { t } = useTranslation();
  // 分开订阅热字段：日志、下载进度和引擎状态不再带动整段对话重渲染。
  const chat = useApp((state) => state.snapshot?.chat);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const workspaces = useApp((state) => state.snapshot?.workspaces) ?? [];
  const activeEngineId = useApp((state) => state.snapshot?.activeEngine);
  const settings = useApp((state) => state.snapshot?.settings);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const pendingConfirms = useApp((state) => state.pendingConfirms);
  const resolveToolConfirm = useApp((state) => state.resolveToolConfirm);
  const confirmPrompt = pendingConfirms[0] ?? null;
  const confirmOtherThread =
    confirmPrompt !== null &&
    chat !== undefined &&
    confirmPrompt.threadId !== chat.activeThreadId;
  const confirmThread = confirmOtherThread
    ? chat?.threads.find((thread) => thread.id === confirmPrompt?.threadId)
    : undefined;
  const selectedModel = useApp((state) => state.selectedModel);
  const switchModel = useApp((state) => state.switchModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const applyChat = useApp((state) => state.applyChat);
  const send = useApp((state) => state.send);
  const generateVideo = useApp((state) => state.generateVideo);
  const stop = useApp((state) => state.stop);
  const draft = useApp((state) => state.composerDraft);
  const setDraft = useApp((state) => state.setComposerDraft);
  const phase = useApp((state) => state.chatPhase);

  const conversation = chat?.conversation ?? [];
  const activeThreadId = chat?.activeThreadId ?? null;
  const activeThread = chat?.threads.find((thread) => thread.id === activeThreadId) ?? null;
  const engine =
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    null;
  const runtime = engine?.runtime;
  const model = selectedModel ?? runtime?.model ?? engine?.lastModel ?? null;
  const activeTurnId = useApp((state) => {
    const found = Object.values(state.streaming).find(
      (stream) => stream.threadId === state.snapshot?.chat.activeThreadId,
    );
    return found?.turnId ?? null;
  });
  const streaming = Boolean(activeTurnId);
  // 只订阅原始值：流式分片不再逐帧带动侧边栏与悬浮触发器重渲染。
  const streamingKey = useApp((state) =>
    Object.values(state.streaming)
      .map((stream) => stream.threadId)
      .sort()
      .join("\0"),
  );
  const streamingThreadIds = useMemo(
    () => new Set(streamingKey ? streamingKey.split("\0") : []),
    [streamingKey],
  );
  const livePhase = phase && phase.threadId === activeThreadId ? phase.phase : null;

  const [paramsOpen, setParamsOpen] = useState(false);
  // 历史侧边栏开合状态上收到 store：顶栏折叠按钮与 ⌘B 共用。
  const historyOpen = useApp((state) => state.historyOpen);
  const setHistoryOpen = useApp((state) => state.setHistoryOpen);
  const [switchPrompt, setSwitchPrompt] = useState<{
    text: string;
    images: string[];
    files: AttachmentPick[];
    reason: string;
  } | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [files, setFiles] = useState<AttachmentPick[]>([]);
  const [jumpVisible, setJumpVisible] = useState(false);
  const selectedRow = engine?.models.find((row) => row.id === model);
  // Drawing is an app-level capability: the text model decides when a picture
  // is needed and calls `generate_images`; there is no draw mode in the UI.
  const supportsChat = selectedRow?.capabilities.includes("chat") ?? true;
  const videoCapable = Boolean(selectedRow?.capabilities.includes("video"));
  const [videoMode, setVideoMode] = useState(false);
  // Voice replies are a per-conversation switch, not a one-shot mode: every
  // assistant turn in this thread speaks its final answer while it is on.
  const [voiceMode, setVoiceMode] = useState(() => Boolean(activeThread?.voiceReplies));
  const voiceCapable = useMemo(
    () =>
      engines.some((row) =>
        row.models.some((model) =>
          model.capabilities.some(
            (capability) => capability === "speech" || capability === "audio",
          ),
        ),
      ),
    [engines],
  );
  useEffect(() => {
    setVoiceMode(Boolean(activeThread?.voiceReplies));
  }, [activeThreadId, activeThread?.voiceReplies]);
  useEffect(() => {
    if (!voiceCapable) setVoiceMode(false);
  }, [voiceCapable]);
  // 对话页切走后仍常驻以复用已渲染的 DOM；挂在 body 上的弹层需要手动
  // 复位（历史侧边栏的收起重置在 store.setPage 里），维持原来「离开即关闭」的语义。
  useEffect(() => {
    let prev = useApp.getState().page;
    return useApp.subscribe((state) => {
      if (state.page === prev) return;
      const leftChat = prev === "chat" && state.page !== "chat";
      prev = state.page;
      if (!leftChat) return;
      setParamsOpen(false);
      setSwitchPrompt(null);
    });
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const jumpVisibleRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /// 最近一次真正派发了 paste 事件的时间。WebKit 在剪贴板只有位图时不会
  /// 派发该事件，⌘V 的兜底据此判断要不要直接读系统剪贴板。
  const pasteEventAt = useRef(0);
  /// Synchronous in-flight latch for the composer. `streaming` only flips after
  /// the sendMessage IPC round trip resolves, so a second Enter inside that
  /// window would post the same message twice.
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    // Video is still a mode: only video-only models enter it automatically.
    if (!videoCapable) {
      setVideoMode(false);
    } else if (!supportsChat) {
      setVideoMode(true);
    } else {
      setVideoMode(false);
    }
    // Never carry a media mode into another conversation (or a fresh one).
  }, [videoCapable, supportsChat, engine?.id, model, activeThreadId]);

  const visibleMessages = useMemo(
    () => conversation.filter((message) => message.role !== "tool"),
    [conversation],
  );

  // 语音开关存在会话上。如果进入对话页时还没有会话，
  // 先落一个草稿会话，否则这个开关没有地方存，切页后就会被重置。
  const ensuringDraftRef = useRef(false);
  useEffect(() => {
    if (!chat || activeThreadId || ensuringDraftRef.current) return;
    ensuringDraftRef.current = true;
    void api
      .newChat(null)
      .then((next) => applyChat(next))
      .catch((error) => toast.error(errorMessage(error)))
      .finally(() => {
        ensuringDraftRef.current = false;
      });
  }, [chat, activeThreadId, applyChat]);

  useEffect(() => {
    if (stickRef.current) scrollToBottom(scrollRef);
  }, [visibleMessages.length, activeThreadId]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const scheduleStick = () => {
      if (!stickRef.current || scrollRafRef.current !== null) return;
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (!stickRef.current) return;
        const element = scrollRef.current;
        if (!element) return;
        if (element.scrollHeight - element.scrollTop - element.clientHeight > 1) {
          element.scrollTop = element.scrollHeight;
        }
      });
    };
    const observer = new ResizeObserver(scheduleStick);
    observer.observe(content);
    return () => {
      observer.disconnect();
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [activeThreadId, visibleMessages.length === 0]);

  useEffect(() => {
    const focusComposer = () => textareaRef.current?.focus();
    window.addEventListener("mimi:focus-composer", focusComposer);
    return () => window.removeEventListener("mimi:focus-composer", focusComposer);
  }, []);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const scrollTop = element.scrollTop;
    const distance = element.scrollHeight - scrollTop - element.clientHeight;
    const scrolledUp = scrollTop < lastScrollTopRef.current - 2;
    lastScrollTopRef.current = scrollTop;
    if (scrolledUp && distance >= 90) {
      stickRef.current = false;
    } else if (distance < 90) {
      stickRef.current = true;
    }
    const nextJump = distance > 240;
    if (nextJump !== jumpVisibleRef.current) {
      jumpVisibleRef.current = nextJump;
      setJumpVisible(nextJump);
    }
  };

  const toggleVoiceMode = async () => {
    if (!voiceCapable) {
      toast.warning(t("chat.needVoiceModel"));
      return;
    }
    const next = !voiceMode;
    setVoiceMode(next);
    if (!activeThread) return;
    try {
      const nextChat = await api.setChatVoice(activeThread.id, next);
      applyChat(nextChat);
    } catch (error) {
      setVoiceMode(!next);
      toast.error(errorMessage(error));
    }
  };

  const doSend = async (text: string, images: string[], files: UserAttachment[]) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const ok = await send(text, images, files, voiceMode);
      if (ok) {
        setDraft("");
        setImages([]);
        setFiles([]);
        stickRef.current = true;
        requestAnimationFrame(() => scrollToBottom(scrollRef));
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const submit = async () => {
    if (sendingRef.current) return;
    const text = draft.trim();
    if (!text && images.length === 0 && files.length === 0) return;
    if (streaming) return;
    if (videoMode && videoCapable) {
      if (files.length) {
        toast.warning(t("chat.videoFilesUnsupported"));
        return;
      }
      sendingRef.current = true;
      setSending(true);
      try {
        const ok = await generateVideo(text, images);
        if (ok) {
          setDraft("");
          setImages([]);
          stickRef.current = true;
          // One-shot intent: when a chat model is selected, hand the next
          // message back to it instead of keeping every turn on the video model.
          if (supportsChat) setVideoMode(false);
        }
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
      return;
    }
    if (!engine || !model) {
      toast.warning(t("chat.needModel"));
      return;
    }
    const activeRuntime = engines.find((row) => row.active)?.runtime;
    const crossEngine =
      activeEngineId != null &&
      activeEngineId !== engine.id &&
      activeRuntime != null &&
      activeRuntime.state !== "stopped" &&
      activeRuntime.state !== "failed";
    const hotSwitch =
      engine.runtime.state === "ready" &&
      Boolean(engine.runtime.model) &&
      engine.runtime.model !== model;
    if (crossEngine || hotSwitch) {
      setSwitchPrompt({
        text,
        images,
        files,
        reason: crossEngine
          ? t("chat.switchReasonCrossEngine", {
              from: engines.find((row) => row.id === activeEngineId)?.name ?? t("chat.currentEngine"),
              to: engine.name,
            })
          : t("chat.switchReasonHotSwap", { engine: engine.name }),
      });
      return;
    }
    await doSend(text, images, files);
  };

  // 换行快捷键是 ⌘Enter：先把光标处的选区替换成换行，再按新位置放回光标。
  const insertNewline = () => {
    const area = textareaRef.current;
    const start = area?.selectionStart ?? draft.length;
    const end = area?.selectionEnd ?? draft.length;
    setDraft(`${draft.slice(0, start)}\n${draft.slice(end)}`);
    window.requestAnimationFrame(() => {
      area?.setSelectionRange(start + 1, start + 1);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as unknown as {
      isComposing?: boolean;
      keyCode?: number;
    };
    // WebKit 里确认输入法候选的那下 Enter，isComposing 可能是 false；
    // 用 keyCode 229 兜底，否则会把消息直接发出去。
    if (native.isComposing || native.keyCode === 229) return;
    // ⌘V 后没有 paste 事件 = 剪贴板里只有位图（微信截图），走原生兜底。
    if (
      event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "v"
    ) {
      const started = performance.now();
      window.setTimeout(() => {
        if (pasteEventAt.current >= started) return;
        void pasteFromClipboard();
      }, 90);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.metaKey) insertNewline();
      else void submit();
    }
  };

  const addAttachments = async () => {
    try {
      const picked = await api.pickAttachments();
      if (!picked.length) return;
      const room = MAX_ATTACHMENTS - images.length - files.length;
      if (picked.length > room) {
        toast.warning(t("chat.maxAttachments", { count: MAX_ATTACHMENTS }));
      }
      const nextImages = [...images];
      const nextFiles = [...files];
      for (const pick of picked.slice(0, Math.max(room, 0))) {
        if (pick.kind === "image") nextImages.push(pick.path);
        else nextFiles.push(pick);
      }
      setImages(nextImages);
      setFiles(nextFiles);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /// 微信 / QQ 截图只把位图放在剪贴板里，没有文件路径。webview 能拿到
  /// File，落盘到支持目录后再走和「添加图片」相同的附件路径。
  const pasteImages = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    pasteEventAt.current = performance.now();
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = Array.from(clipboard.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!files.length) return;
    const text = clipboard.getData("text/plain").trim();
    // 截图工具偶尔顺带写一段文件名；没有正文时按图片处理，有正文就让文字
    // 正常粘贴，避免抢走用户真正想贴的内容。
    if (text && !looksLikeImageReference(text)) return;
    event.preventDefault();
    const slots = MAX_ATTACHMENTS - images.length - files.length;
    if (slots <= 0) {
      toast.warning(t("chat.maxAttachments", { count: MAX_ATTACHMENTS }));
      return;
    }
    try {
      const saved: string[] = [];
      for (const file of files.slice(0, slots)) {
        const dataUrl = await readAsDataUrl(file);
        saved.push(await api.savePastedImage(dataUrl));
      }
      if (saved.length) {
        setImages((current) => [...current, ...saved].slice(0, MAX_ATTACHMENTS));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handleDropFiles = async (dropped: File[]) => {
    const accepted = dropped.filter((file) => attachmentKindOf(file.name));
    if (!accepted.length) return;
    const slots = MAX_ATTACHMENTS - images.length - files.length;
    if (slots <= 0) {
      toast.warning(t("chat.maxAttachments", { count: MAX_ATTACHMENTS }));
      return;
    }
    const savedImages: string[] = [];
    const savedFiles: AttachmentPick[] = [];
    // 单文件失败只提示该文件，不打断同批其余附件。
    for (const file of accepted.slice(0, slots)) {
      const kind = attachmentKindOf(file.name);
      if (!kind) continue;
      if (file.size === 0) {
        toast.warning(t("chat.emptyAttachment", { name: file.name }));
        continue;
      }
      try {
        if (kind === "image") {
          const dataUrl = await readAsDataUrl(file);
          savedImages.push(await api.savePastedImage(dataUrl));
          continue;
        }
        const text = await readAsTextSlice(file);
        const path = await api.savePastedText(text, attachmentExt(file.name));
        savedFiles.push({ path, kind, name: file.name });
      } catch (error) {
        toast.error(errorMessage(error));
      }
    }
    if (savedImages.length) {
      setImages((current) => [...current, ...savedImages].slice(0, MAX_ATTACHMENTS));
    }
    if (savedFiles.length) {
      setFiles((current) => [...current, ...savedFiles].slice(0, MAX_ATTACHMENTS));
    }
  };

  /// WebKit 对「只有位图」的剪贴板不派发 paste 事件，⌘V 看起来完全没反应。
  /// 按键后等一小会儿，如果没有任何 paste 事件，就直接读系统剪贴板。
  const pasteFromClipboard = async () => {
    if (images.length + files.length >= MAX_ATTACHMENTS) {
      toast.warning(t("chat.maxAttachments", { count: MAX_ATTACHMENTS }));
      return;
    }
    try {
      const path = await api.pasteImageFromClipboard();
      if (!path) return;
      setImages((current) =>
        current.length >= MAX_ATTACHMENTS ? current : [...current, path],
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const isEmpty = visibleMessages.length === 0;
  useEffect(() => {
    if (isEmpty && jumpVisibleRef.current) {
      jumpVisibleRef.current = false;
      setJumpVisible(false);
    }
  }, [isEmpty, activeThreadId]);

  if (!settings) return null;
  const workspaceName = activeThread?.workspaceId
    ? workspaces.find((workspace) => workspace.path === activeThread.workspaceId)?.name ?? null
    : null;
  return (
    // 对话历史侧边栏由库的 ChatSidebarLayout 承载：折叠/展开与新建入口都在
    // 顶栏左簇（见 Chrome.tsx），这里只承载推开式布局、右缘拖拽调宽与窄窗
    // 遮罩抽屉降级。
    <ChatSidebarLayout
      open={historyOpen}
      onOpenChange={setHistoryOpen}
      defaultWidth={280}
      sidebarAriaLabel={t("chat.history")}
      resizeLabel={t("chat.resizeSidebar")}
      sidebar={
        <ChatHistorySidebar
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          streamingThreadIds={streamingThreadIds}
        />
      }
    >
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        {/* 对话标题与折叠/展开、新建对话统一在顶栏左簇（Chrome.tsx），
            对话区顶部不再画页头与渐隐遮罩。 */}
        <AnimatePresence initial={false}>
          {isEmpty ? (
            <motion.div
              key="glow"
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={springs.gentle}
              className="pointer-events-none absolute left-1/2 top-1/2 z-0 h-[min(900px,88%)] w-[min(1400px,96%)] -translate-x-1/2 -translate-y-1/2 blur-[44px]"
              style={{
                background:
                  "radial-gradient(ellipse 50% 50% at 50% 50%, color-mix(in oklab, var(--accent) 20%, transparent) 0%, color-mix(in oklab, var(--accent) 8%, transparent) 48%, transparent 75%)",
              }}
            />
          ) : null}
        </AnimatePresence>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cx(
          // 自定义胶囊滚动条占恒定 6px 槽位（槽位恒预留，切会话不横跳），
          // 内容列在含槽位的宽度内居中；关掉滚动锚定，贴底行为完全由
          // stickRef 手动管理。
          "overflow-y-scroll overflow-x-hidden [overflow-anchor:none]",
          isEmpty
            ? "flex flex-auto min-h-0 flex-col items-center justify-end pb-3"
            : "min-h-0 flex-1",
        )}
      >
        {/* 容器级交叉淡入：切会话（key 随 thread id 变化）或空↔对话切换时
            整列淡入淡出，避免长历史逐消息 exit 的开销。popLayout 让新列
            立即入流（contentRef 与 ResizeObserver 及时挂到新节点），旧列
            原地淡出；消息自身的 y:6 入场保留。 */}
        <AnimatePresence mode="popLayout" initial={false}>
          {isEmpty ? (
            // 与空态输入框同宽，左右边缘对齐。
            <motion.div
              key="welcome"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={springs.gentle}
              className="mx-auto w-full max-w-[720px] px-6"
            >
              <Welcome threadId={activeThreadId} />
            </motion.div>
          ) : (
            <motion.div
              key={`thread-${activeThreadId ?? "draft"}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={springs.gentle}
              ref={contentRef}
              className="mx-auto w-full max-w-[clamp(820px,calc(75%+12px),1248px)] px-6 pb-6 pt-14 transition-[max-width] duration-[420ms] ease-[var(--ease-spring)]"
            >
              <AnimatePresence initial={false}>
                {workspaceName ? (
                  <motion.div
                    key="workspace"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={springs.gentle}
                    className="mb-3 flex flex-wrap items-center justify-center gap-1.5"
                  >
                    <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line/70 bg-well/80 px-2.5 text-[11px] font-medium text-ink3">
                      <Icon name="folder" size={11} />
                      {workspaceName}
                    </span>
                  </motion.div>
                ) : null}
              </AnimatePresence>
              {visibleMessages.map((message) =>
                message.role === "user" ? (
                  <UserMessage key={message.id} message={message} />
                ) : (
                  <AssistantMessage
                    key={message.id}
                    message={message}
                    turnId={message.id}
                    voiceMode={voiceMode}
                    stage={message.id === activeTurnId ? (livePhase ?? inferPhase(runtime)) : null}
                  />
                ),
              )}
              <div className="h-2" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div
        className={cx(
          "relative shrink-0 transition-[padding] duration-300 ease-[var(--ease-spring)]",
          isEmpty ? "pb-4 pt-0" : "pb-5 pt-2",
        )}
      >
        <AnimatePresence initial={false}>
          {!isEmpty ? (
            <motion.div
              key="top-fade"
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={springs.gentle}
              className="pointer-events-none absolute inset-x-0 -top-10 h-10 bg-gradient-to-t from-canvas via-canvas/85 to-transparent"
            />
          ) : null}
        </AnimatePresence>
        {/* JumpToBottom 常驻挂载：内部 usePresence 自行播进出场；外层
            !isEmpty 三元会把它整体卸载、吞掉 exit 动画。 */}
        <JumpToBottom
          visible={jumpVisible && !isEmpty}
          onClick={() => {
            stickRef.current = true;
            scrollToBottom(scrollRef);
            jumpVisibleRef.current = false;
            setJumpVisible(false);
          }}
        />

        <div
          className={cx(
            "mx-auto w-full px-6 transition-[max-width] duration-[420ms] ease-[var(--ease-spring)]",
            isEmpty ? "max-w-[720px]" : "max-w-[clamp(820px,75%,1248px)]",
          )}
        >
          <div className="relative">
            <ChatComposer
              value={draft}
              onChange={setDraft}
              onSend={() => void submit()}
              onStop={() => activeTurnId && void stop(activeTurnId)}
              onPaste={pasteImages}
              streaming={streaming}
              sending={sending}
              engine={engine}
              model={model}
              runtime={runtime}
              switchingModel={Boolean(switchingModel)}
              engines={engines}
              onPickModel={(pickedEngine, row) =>
                void switchModel(pickedEngine.id, row.id)
              }
              onGoModels={() => openSettingsSection("models")}
              images={images}
              files={files}
              onAddAttachments={() => void addAttachments()}
              onDropFiles={(dropped) => void handleDropFiles(dropped)}
              onRemoveImage={(index) => setImages((current) => current.filter((_, at) => at !== index))}
              onRemoveFile={(index) => setFiles((current) => current.filter((_, at) => at !== index))}
              onOpenParams={() => setParamsOpen(true)}
              textareaRef={textareaRef}
              scrollRef={scrollRef}
              onKeyDown={onKeyDown}
              thinkingMode={settings.thinkingMode}
              reasoningEffort={settings.reasoningEffort}
              videoMode={videoMode}
              videoCapable={videoCapable}
              supportsChat={supportsChat}
              onToggleVideoMode={() => setVideoMode((value) => !value)}
              onExitMediaMode={() => setVideoMode(false)}
              voiceCapable={voiceCapable}
              voiceMode={voiceMode}
              onToggleVoiceMode={() => void toggleVoiceMode()}
              onThinkingChange={(mode, effort) => {
                void useApp.getState().updateSettings({
                  thinkingMode: mode,
                  ...(effort ? { reasoningEffort: effort } : {}),
                });
              }}
            />
          </div>
        </div>
      </div>

      <div
        aria-hidden="true"
        className={cx(
          "min-h-0 transition-[flex-grow] duration-[420ms] ease-[var(--ease-spring)]",
          isEmpty ? "flex-[1_1_0%]" : "flex-[0_1_0%]",
        )}
      />

      <Modal
        open={Boolean(switchPrompt)}
        onClose={() => setSwitchPrompt(null)}
        title={t("chat.confirmSwitch")}
        width={430}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSwitchPrompt(null)}>
              {t("chat.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!switchPrompt) return;
                const prompt = switchPrompt;
                setSwitchPrompt(null);
                void doSend(prompt.text, prompt.images, prompt.files);
              }}
            >
              {t("chat.continueSend")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {switchPrompt?.reason} {t("chat.switchConfirmSuffix")}
        </p>
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-well px-2.5 py-2 text-[11px] text-ink2">
          <EngineMark engine={engine?.id ?? ""} accent={engine?.accent} size={20} />
          <span className="truncate">{model}</span>
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmPrompt)}
        onClose={() => confirmPrompt && void resolveToolConfirm(confirmPrompt.confirmId, false)}
        title={t("chat.toolConfirmTitle")}
        width={430}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => confirmPrompt && void resolveToolConfirm(confirmPrompt.confirmId, false)}
            >
              {t("chat.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => confirmPrompt && void resolveToolConfirm(confirmPrompt.confirmId, true)}
            >
              {t("chat.toolConfirmApprove")}
            </Button>
          </>
        }
      >
        {confirmThread ? (
          <p className="text-[11px] text-ink3">{confirmThread.title}</p>
        ) : null}
        <p className="text-[12.5px] leading-5 text-ink2">
          {confirmPrompt?.title}: {confirmPrompt?.summary}
        </p>
        {confirmPrompt?.restartRequired ? (
          <div className="mt-2 rounded-lg bg-well px-2.5 py-2 text-[11px] text-ink2">
            {t("chat.toolConfirmRestart")}
          </div>
        ) : null}
        {confirmPrompt?.details.length ? (
          <ul className="mt-2 space-y-1 text-[12px] leading-5 text-ink3">
            {confirmPrompt.details.map((detail, index) => (
              <li key={index}>{detail}</li>
            ))}
          </ul>
        ) : null}
      </Modal>

      <ParamsModal
        open={paramsOpen}
        onClose={() => setParamsOpen(false)}
        settings={settings}
        onSave={(patch) => void useApp.getState().updateSettings(patch)}
      />
      </div>
    </ChatSidebarLayout>
  );
}

function inferPhase(runtime: EngineView["runtime"] | undefined): string | null {
  if (!runtime) return null;
  if (runtime.state === "starting") return i18n.t("chat.startingEngine");
  if (runtime.state === "loading") return runtime.phase ?? i18n.t("chat.loadingModel");
  return null;
}

function scrollToBottom(ref: RefObject<HTMLDivElement | null>) {
  requestAnimationFrame(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
  });
}

function JumpToBottom({
  visible,
  onClick,
}: {
  visible: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const { mounted, state } = usePresence(visible, 150);
  if (!mounted) return null;
  const closing = state === "closing";
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "glass-panel group absolute -top-11 left-1/2 z-20 flex h-[32px] w-[32px] -translate-x-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile",
        closing ? "animate-popover-out pointer-events-none" : "animate-pop-in",
      )}
      aria-label={t("chat.jumpToLatest")}
    >
      <Icon
        name="arrowDown"
        size={14}
        className="transition-transform duration-150 group-hover:translate-y-0.5"
      />
    </button>
  );
}

const WELCOME_QUESTIONS = [
  "chat.welcomeQuestion1",
  "chat.welcomeQuestion2",
  "chat.welcomeQuestion3",
  "chat.welcomeQuestion4",
  "chat.welcomeQuestion5",
] as const;

let lastWelcomeIndex = -1;

/// 每次进入空对话换一句，且不和上一次重复。
function pickWelcomeIndex(): number {
  const count = WELCOME_QUESTIONS.length;
  let index = Math.floor(Math.random() * count);
  if (index === lastWelcomeIndex) {
    index = (index + 1 + Math.floor(Math.random() * (count - 1))) % count;
  }
  lastWelcomeIndex = index;
  return index;
}

function Welcome({ threadId }: { threadId: string | null }) {
  const { t } = useTranslation();
  const [welcome, setWelcome] = useState(() => ({ index: pickWelcomeIndex(), replay: 0 }));
  const lastThreadRef = useRef<string | null>(threadId);

  useEffect(() => {
    if (lastThreadRef.current === threadId) return;
    // 首次自动补草稿会话时线程 id 会从 null 变成实际值，不算切换对话，不重播。
    const switched = lastThreadRef.current !== null;
    lastThreadRef.current = threadId;
    if (!switched) return;
    setWelcome((current) => ({
      index: pickWelcomeIndex(),
      replay: current.replay + 1,
    }));
  }, [threadId]);

  const phrase = t(WELCOME_QUESTIONS[welcome.index]);
  const chars = Array.from(phrase);
  const stagger =
    chars.length > 1
      ? Math.min(34, Math.max(16, Math.round(500 / (chars.length - 1))))
      : 34;

  return (
    <div className="relative z-[1] flex flex-col items-center py-4">
      <div className="overflow-hidden pt-[0.08em] pb-[0.14em]">
        <h2
          key={welcome.replay}
          aria-label={phrase}
          className="m-0 text-center text-[clamp(24px,3vw,30px)] font-semibold leading-[1.32] tracking-[-0.02em] text-ink whitespace-nowrap max-[720px]:whitespace-normal"
        >
          {chars.map((char, index) => (
            <motion.span
              key={index}
              aria-hidden="true"
              initial={{ opacity: 0, y: "0.5em", filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{
                delay: 0.04 + (index * stagger) / 1000,
                duration: 0.24,
                ease: easings.out,
              }}
              className="inline-block whitespace-pre"
            >
              {char}
            </motion.span>
          ))}
        </h2>
      </div>
    </div>
  );
}

const UserMessage = memo(function UserMessage({ message }: { message: ChatMessage }) {
  const { t } = useTranslation();
  return (
    // 消息只用位移入场（不动 opacity）：WKWebView 在窗口不可见时会把带
    // fill-mode 的透明度动画停在首帧，切回对话时消息会渲染却一片空白。
    <motion.div
      initial={{ y: 6 }}
      animate={{ y: 0 }}
      transition={springs.gentle}
      className="group flex flex-col items-end py-3 [content-visibility:auto] [contain-intrinsic-size:auto_72px]"
    >
      {message.userImagePaths.length ? (
        <div className="mb-2 flex max-w-[80%] flex-wrap justify-end gap-1.5">
          {message.userImagePaths.map((path) => (
            <LocalImage
              key={path}
              path={path}
              className="h-[96px] w-[96px] rounded-[12px] border border-line object-cover shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:shadow-none"
            />
          ))}
        </div>
      ) : null}
      {message.userFiles.length ? (
        <div className="mb-2 flex max-w-[80%] flex-wrap justify-end gap-1.5">
          {message.userFiles.map((file) => (
            <AttachmentChip
              key={file.path}
              name={file.name || file.path.split(/[\\/]/).pop() || t("chat.fileAttachment")}
              kind={attachmentKindOf(file.name) ?? "file"}
            />
          ))}
        </div>
      ) : null}
      {message.content ? (
        <div className="min-w-0 max-w-[84%] rounded-[20px] rounded-tr-[6px] border border-line bg-well px-4 py-2.5">
          <div className="select-text whitespace-pre-wrap [overflow-wrap:anywhere] text-[14.5px] leading-[1.62] text-ink">
            {message.content}
          </div>
        </div>
      ) : null}
      <div className="mt-1 flex h-5 items-center gap-1 pr-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        <span className="mr-1 font-mono text-[10.5px] text-ink3">
          {message.createdAt
            ? new Date(message.createdAt * 1000).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : ""}
        </span>
        <CopyButtonIcon text={message.content} label={t("chat.copyMessage")} />
      </div>
    </motion.div>
  );
});

const AssistantMessage = memo(function AssistantMessage({
  message,
  turnId,
  voiceMode,
  stage,
}: {
  message: ChatMessage;
  turnId: string;
  /** 语音模式下只留语音与正文：思考和工具调用不上屏。 */
  voiceMode: boolean;
  /** 启动 / 准备阶段（与原生 chatStartupStage 对齐）；有工作步骤后不再显示。 */
  stage: string | null;
}) {
  const { t } = useTranslation();
  // 离开对话页时不再逐分片订阅流式正文：隐藏页既不重渲染，也不会让
  // 流式 Markdown 与打字机动画在后台持续占用主线程；切回来时直接取当前流。
  const stream = useApp((state) =>
    state.page === "chat" ? state.streaming[turnId] : undefined,
  );
  // Also mask persisted messages: a round whose wire text slipped past the
  // backend parser (an unclosed `<tool_call>`, an echoed `tool_response`) must
  // not stay visible in history.
  const rawContent = stream ? stream.content : message.content;
  const needsMask = stream ? stream.hasToolHint : true;
  const content = useMemo(
    () => (needsMask ? maskToolMarkup(rawContent) : rawContent),
    [rawContent, needsMask],
  );
  const reasoning = stream?.reasoning || message.reasoning || "";
  const streaming = Boolean(stream);
  /// 统一折叠轨迹状态放在消息层，流式结束换成持久化 toolCalls 时不至于
  /// 把用户手动展开的时间轴又收回去。
  const [traceOpen, setTraceOpen] = useState(false);

  const hasRunningTool = Boolean(stream?.tools.some((tool) => tool.status === "running"));
  const hasReasoning = reasoning.trim().length > 0;
  const hasTools = Boolean(stream?.tools.length || message.toolCalls.length);
  /// 正文未开始且当前没有工具正在执行时，思考仍是活尾巴；开始调用工具或
  /// 输出正文后这段思考就定型了。
  const liveReasoning = streaming && !content && !hasRunningTool && hasReasoning;
  const showTrace = !voiceMode && (hasReasoning || hasTools);

  /// 语音回复边生成边合成：流式期间逐段出现，原生播放器按顺序连播；
  /// 结束后换成消息上持久化的同一组路径（key 相同，气泡不会重挂载）。
  const speechChunks = stream?.speech?.length
    ? stream.speech
    : message.speechPaths?.length
      ? message.speechPaths.map((path) => ({
          path,
          // One note (the last segment's length) is misleading for a chunked
          // reply; each bubble shows its own clip length instead.
          note: message.speechPaths.length === 1 ? message.speechNote : null,
        }))
      : message.speechPath
        ? [{ path: message.speechPath, note: message.speechNote }]
        : [];

  const tokens = message.completionTokens ?? 0;
  const details = stream
    ? ""
    : [
        message.tokensPerSecond ? `${message.tokensPerSecond.toFixed(1)} tok/s` : null,
        tokens ? `${tokens.toLocaleString()} tokens` : null,
        message.firstTokenSeconds ? t("chat.firstTokenSeconds", { seconds: message.firstTokenSeconds.toFixed(1) }) : null,
      ]
        .filter(Boolean)
        .join(" · ");
  /// 首字时长就是思考时长（两者共用同一段时间）。流式期间 message
  /// 还没写回，先用首个分片的时间戳补上，收起后的行才有读数。
  const thinkingSeconds =
    message.thinkingSeconds ??
    (stream?.firstTokenAt ? (stream.firstTokenAt - stream.startedAt) / 1000 : null);
  /// 与原生一致：只有在还没有任何工作步骤时，才把启动阶段单独排一行；
  /// 计时统一交给底部唯一的工作中一行。
  const showStage =
    Boolean(stage) && !content && !reasoning && !(stream?.tools.length ?? 0);
  const hasMedia = Boolean(
    message.imagePaths.length ||
      message.imagePath ||
      message.videoPath ||
      message.model3dPaths.length,
  );
  const hasAboveWorking =
    showTrace || hasMedia || speechChunks.length > 0 || Boolean(content) || Boolean(message.error);

  return (
    <motion.div
      initial={{ y: 6 }}
      animate={{ y: 0 }}
      transition={springs.gentle}
      className={cx(
        "group py-3.5",
        !streaming && "[content-visibility:auto] [contain-intrinsic-size:auto_180px]",
      )}
    >
      {/* trace 块随流式到达推理/工具而挂载（可能发生在隐藏窗口）：
          纯位移入场、无 exit，避免 opacity 冻结在首帧。 */}
      <AnimatePresence initial={false}>
        {showTrace ? (
          <motion.div
            key="trace"
            initial={{ y: 6 }}
            animate={{ y: 0 }}
            transition={springs.gentle}
          >
            <AssistantTrace
              reasoning={reasoning}
              liveReasoning={liveReasoning}
              thinkingSeconds={thinkingSeconds}
              streamingTools={stream?.tools}
              toolCalls={message.toolCalls}
              toolResults={message.toolResults}
              open={traceOpen}
              onToggle={() => setTraceOpen((value) => !value)}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <MessageMedia message={message} />

      {speechChunks.length ? (
        <div className="mb-2 space-y-1.5">
          {speechChunks.map((chunk) => (
            // 分片流式期间逐段到达（可能发生在隐藏窗口）：纯位移入场。
            <motion.div
              key={chunk.path}
              initial={{ y: 6 }}
              animate={{ y: 0 }}
              transition={springs.gentle}
            >
              <AudioBubble path={chunk.path} note={chunk.note} />
            </motion.div>
          ))}
        </div>
      ) : null}

      {content ? (
        <MarkdownView text={content} streaming={streaming} />
      ) : null}

      {/* 错误随流结束出现（后台触发）：纯位移入场、无 exit。 */}
      <AnimatePresence initial={false}>
        {message.error ? (
          <motion.div
            key="error"
            initial={{ y: 4 }}
            animate={{ y: 0 }}
            transition={springs.gentle}
            className="mt-2"
          >
            <Callout tone="bad" title={message.error} className="py-2.5 text-[11.5px]" />
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* 流开始 → 工作行淡入（发送是用户动作，窗口必可见，保留 opacity）；
          流结束 → 工作行即时移除、操作行纯位移入场：流结束可由后台推理
          触发，exit 冻结在隐藏窗口会（mode="wait" 下）卡住操作行挂载。
          操作行自身的 transition-opacity 只服务 hover 透明度，原样保留。 */}
      <AnimatePresence initial={false}>
        {stream ? (
          <motion.div
            key="working"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.15, ease: easings.smooth }}
            className={cx("space-y-1", hasAboveWorking && "mt-2")}
          >
            {showStage ? (
              <div className="truncate text-[11.5px] leading-5 text-ink3">{stage}</div>
            ) : null}
            <WorkingRow startedAt={stream.startedAt} />
          </motion.div>
        ) : (
          <motion.div
            key="actions"
            initial={{ y: 6 }}
            animate={{ y: 0 }}
            transition={springs.gentle}
          >
            <div className="mt-2 flex h-[24px] items-center gap-1.5 text-[11px] text-ink3 opacity-80 transition-opacity duration-150 group-hover:opacity-100">
              {content || message.error ? <CopyButtonIcon text={content} label={t("chat.copyReply")} /> : null}
              {content && !message.speechPath && !(message.speechPaths?.length) ? (
                <SpeakButton text={content} />
              ) : null}
              {message.finishReason === "length" ? (
                <Pill tone="warn" className="h-[17px] px-1.5 text-[8.5px]">
                  {t("chat.outputLimitReached")}
                </Pill>
              ) : null}
              {message.interrupted ? (
                <span className="text-[9.5px] text-warn">{t("chat.stopped")}</span>
              ) : null}
              <span className="num truncate">{details}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
});

/// 运行中的唯一状态行：Orbit 图标 + 扫光「工作中」+ 连续计时。
/// 快速回答不闪一下，所以 350ms 后才出现（与原生一致）。
function WorkingRow({ startedAt }: { startedAt: number }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 350);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [visible]);

  if (!visible) return null;
  // 流式 350ms 后才挂载：门控到期可能落在隐藏窗口，纯位移入场，
  // 避免 opacity 冻结在首帧。
  return (
    <motion.div
      initial={{ y: 6 }}
      animate={{ y: 0 }}
      transition={springs.gentle}
    >
      <ThinkingIndicator
        variant="orbital"
        label={t("chat.working")}
        meta={duration(Math.max(0, (now - startedAt) / 1000))}
        active
        className="py-1 text-[11.5px]"
      />
    </motion.div>
  );
}

function MessageMedia({ message }: { message: ChatMessage }) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(
    null,
  );
  // 记住最后一份菜单位置：退出期间 menu 已为 null，面板仍需坐标播 exit；
  // usePresence 让 portal 在关闭后多挂 150ms 播完离场。
  const lastMenuRef = useRef(menu);
  if (menu) lastMenuRef.current = menu;
  const { mounted: menuMounted, state: menuState } = usePresence(Boolean(menu), 150);
  const menuClosing = menuState === "closing";
  const shownMenu = menu ?? lastMenuRef.current;
  const paths = message.imagePaths.length
    ? message.imagePaths
    : message.imagePath
      ? [message.imagePath]
      : [];
  // A recalled sticker is sent with an "表情包" caption; give it a small
  // bubble and keep the "set as portrait" affordance away from it.
  const sticker = (message.imageNote ?? "").startsWith("表情包");
  if (!paths.length && !message.videoPath && !message.model3dPaths.length) return null;
  const open = (path: string) => {
    void api.openPath(path).catch((error) => toast.error(errorMessage(error)));
  };
  const reveal = (path: string) => {
    void api.revealPath(path).catch((error) => toast.error(errorMessage(error)));
  };
  const saveAs = async (path: string) => {
    try {
      if (await api.saveImageAs(path)) toast.success(t("chat.imageSaved"));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <div className="mb-2">
      {paths.length ? (
        <div
          className={
            paths.length === 1
              ? sticker
                ? "max-w-[180px]"
                : "max-w-[440px]"
              : "flex flex-wrap gap-1.5"
          }
        >
          {paths.map((path, index) => (
            <div
              key={path}
              className={cx(
                "group relative overflow-hidden rounded-[12px] border border-line bg-well",
                paths.length === 1 && "w-fit",
              )}
              style={paths.length === 1 ? undefined : { width: 164, height: 164 }}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ path, x: event.clientX, y: event.clientY });
              }}
            >
              <button type="button" onClick={() => open(path)} className="block">
                <LocalImage
                  path={path}
                  eager={paths.length === 1}
                  className={
                    paths.length === 1
                      ? sticker
                        ? "block max-h-[180px] max-w-[180px] w-auto"
                        : "block max-h-[440px] max-w-[440px] w-auto"
                      : "h-full w-full object-cover"
                  }
                  placeholderClassName={paths.length === 1 ? "h-32 w-32" : "h-full w-full"}
                />
              </button>
              {paths.length > 1 ? (
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-black/45 px-1.5 py-px font-mono text-[9px] text-white">
                  {index + 1}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {message.model3dPaths.length ? (
        <div className="space-y-1.5">
          {message.model3dPaths.map((path) => (
            <div
              key={path}
              className="w-full max-w-[460px] overflow-hidden rounded-[12px] border border-line bg-surface"
            >
              <Model3dViewport path={path} className="h-[300px] w-full border-b border-line" />
              <div className="flex items-center gap-2.5 px-3 py-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-well text-accent">
                  <Icon name="layers" size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[11px] text-ink">
                    {path.split("/").pop()}
                  </div>
                  <div className="truncate text-[10px] text-ink3">
                    {message.model3dNote ?? t("chat.model3dFile")}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => reveal(path)}
                  className="shrink-0 text-[10px] text-ink2 hover:text-ink"
                >
                  {t("chat.revealInFinder")}
                </button>
                <button
                  type="button"
                  onClick={() => open(path)}
                  className="shrink-0 text-[10px] text-accent hover:underline"
                >
                  {t("chat.openWithDefaultApp")}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {message.videoPath ? (
        <div className="overflow-hidden rounded-[12px] border border-line bg-black">
          <video
            controls
            preload="metadata"
            src={convertFileSrc(message.videoPath)}
            className="max-h-[460px] w-full"
          />
          <div className="flex items-center gap-2 bg-surface px-3 py-1.5">
            <Icon name="film" size={11} className="text-ink3" />
            <span className="truncate font-mono text-[9.5px] text-ink3">
              {message.videoPath.split("/").pop()}
            </span>
            <button
              type="button"
              onClick={() => open(message.videoPath!)}
              className="ml-auto shrink-0 text-[9.5px] text-accent hover:underline"
            >
              {t("chat.openWithDefaultApp")}
            </button>
          </div>
        </div>
      ) : null}
      {message.imageNote || message.videoNote ? (
        <div className="mt-1 font-mono text-[10px] text-ink3">
          {message.imageNote ?? message.videoNote}
        </div>
      ) : null}
      {menuMounted && shownMenu
        ? createPortal(
            <>
              <div
                className={cx(
                  "fixed inset-0 z-[70] transition-opacity duration-150",
                  menuClosing ? "pointer-events-none opacity-0" : "opacity-100",
                )}
                onMouseDown={() => setMenu(null)}
                onContextMenu={(event) => event.preventDefault()}
              />
              <div
                className={cx(
                  "glass-panel fixed z-[71] w-[190px] overflow-hidden rounded-[12px] p-1",
                  menuClosing ? "animate-popover-out pointer-events-none" : "animate-popover-in",
                )}
                style={{
                  left: Math.min(shownMenu.x, window.innerWidth - 200),
                  top: Math.min(shownMenu.y, window.innerHeight - 150),
                }}
              >
                <MenuItem
                  icon="external"
                  label={t("chat.openWithDefaultApp")}
                  onClick={() => {
                    setMenu(null);
                    open(shownMenu.path);
                  }}
                />
                <MenuItem
                  icon="folder"
                  label={t("chat.revealInFinder")}
                  onClick={() => {
                    setMenu(null);
                    reveal(shownMenu.path);
                  }}
                />
                <MenuDivider />
                <MenuItem
                  icon="download"
                  label={t("chat.saveImageAs")}
                  onClick={() => {
                    setMenu(null);
                    void saveAs(shownMenu.path);
                  }}
                />
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}

/// A WeChat-style voice message: one compact bubble whose width follows the
/// clip length, a speaker with live sound bars while it plays, and the duration
/// inside the bubble. Playback itself is native (see `audio.rs`), so the bubble
/// only mirrors `speech://state` and never has to fight the webview autoplay
/// policy.
function AudioBubble({ path, note }: { path: string; note?: string | null }) {
  const { t } = useTranslation();
  const playback = useApp((state) => state.speechPlayback);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const playing = Boolean(playback?.playing && playback.path === path);

  const toggle = async () => {
    if (failed || busy) return;
    setBusy(true);
    try {
      if (playing) {
        await api.stopSpeech();
      } else {
        await api.playSpeech(path);
      }
    } catch (error) {
      setFailed(true);
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const seconds = duration > 0 ? Math.max(1, Math.round(duration)) : 0;
  // WeChat stretches the bubble with the clip; cap it so a long answer does not
  // become a full-width bar.
  const width = Math.min(280, Math.max(132, 112 + seconds * 4));

  return (
    <div className="flex items-end gap-2">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy || failed}
        title={note ?? t("chat.voiceMessage")}
        aria-label={
          failed ? t("chat.audioUnplayable") : playing ? t("chat.audioStop") : t("chat.audioPlay")
        }
        aria-pressed={playing}
        className={cx(
          "flex h-[38px] items-center gap-2 rounded-[11px] border px-3 text-left transition-[width,background-color,border-color,color] duration-200 ease-[var(--ease-spring-out)] tactile",
          playing
            ? "border-accent-line bg-accent-soft text-accent"
            : "border-line bg-surface text-ink2 hover:border-accent-line/60 hover:text-ink",
          failed && "opacity-55",
        )}
        style={{ width }}
      >
        <Icon name="speaker" size={15} className="shrink-0" />
        <span className="flex h-[14px] items-center gap-[2.5px]">
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              // 库的 wave-bar 关键帧走类而非内联简写：非当前页的
              // animation-play-state:paused !important 才能压住它。
              className={cx(
                "w-[2px] rounded-full bg-current",
                playing && "animate-[wave-bar_0.9s_ease-in-out_infinite]",
              )}
              style={{
                height: 12,
                transform: playing ? undefined : `scaleY(${[0.35, 0.7, 0.5][index]})`,
                animationDelay: playing ? `${index * 130}ms` : undefined,
              }}
            />
          ))}
        </span>
        <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums">
          {failed ? t("chat.cannotPlay") : seconds ? `${seconds}″` : "…"}
        </span>
      </button>
      <audio
        ref={audioRef}
        src={convertFileSrc(path)}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value)) setDuration(value);
        }}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function CopyButtonIcon({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        }
      }}
      className={cx(
        "flex h-[22px] w-[22px] items-center justify-center rounded-[6px] text-ink3 transition-colors hover:bg-well hover:text-ink tactile",
        copied && "text-good",
      )}
    >
      {/* check 图标由用户点击弹出（窗口必可见，保留 opacity）；回退由
          1.4s 定时器触发（可能落在隐藏窗口），首次挂载也可能在隐藏窗口：
          copy 图标即时显形，无出入场。 */}
      {copied ? (
        <motion.span
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={springs.snappy}
          className="inline-flex"
        >
          <Icon name="check" size={11} />
        </motion.span>
      ) : (
        <span className="inline-flex">
          <Icon name="copy" size={11} />
        </span>
      )}
    </button>
  );
}

/// Fallback for replies that were written before a speech model existed, or
/// when the model chose not to call `generate_speech`. The first click
/// synthesizes through the same helper; later clicks start or stop native
/// playback.
function SpeakButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const playback = useApp((state) => state.speechPlayback);
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const playing = Boolean(path && playback?.playing && playback.path === path);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (playing) {
        await api.stopSpeech();
      } else if (path) {
        await api.playSpeech(path);
      } else {
        const next = await api.synthesizeSpeech({ text });
        setPath(next);
        await api.playSpeech(next);
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      title={playing ? t("chat.stopReading") : t("chat.readAloud")}
      aria-label={playing ? t("chat.stopReadingReply") : t("chat.readAloud")}
      aria-pressed={playing}
      onClick={() => void toggle()}
      disabled={busy}
      className={cx(
        "flex h-[22px] w-[22px] items-center justify-center rounded-[6px] text-ink3 transition-colors hover:bg-well hover:text-ink tactile disabled:opacity-50",
        playing && "text-accent",
      )}
    >
      {/* busy 图标由用户点击弹出（窗口必可见，保留 opacity）；回退由异步
          合成完成触发（可能落在隐藏窗口）：speaker 图标即时显形，无出入场。 */}
      {busy ? (
        <motion.span
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.12, ease: easings.smooth }}
          className="inline-flex"
        >
          <Spinner size={11} />
        </motion.span>
      ) : (
        <span className="inline-flex">
          <Icon name="speaker" size={11} />
        </span>
      )}
    </button>
  );
}


function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  onPaste,
  streaming,
  sending,
  engine,
  model,
  runtime,
  switchingModel,
  engines,
  onPickModel,
  onGoModels,
  images,
  files,
  onAddAttachments,
  onDropFiles,
  onRemoveImage,
  onRemoveFile,
  onOpenParams,
  textareaRef,
  scrollRef,
  onKeyDown,
  thinkingMode,
  reasoningEffort,
  videoMode,
  videoCapable,
  supportsChat,
  onToggleVideoMode,
  onExitMediaMode,
  voiceCapable,
  voiceMode,
  onToggleVoiceMode,
  onThinkingChange,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  streaming: boolean;
  sending: boolean;
  engine: EngineView | null;
  model: string | null;
  runtime: EngineView["runtime"] | undefined;
  switchingModel: boolean;
  engines: EngineView[];
  onPickModel: (engine: EngineView, model: ModelRow) => void;
  onGoModels: () => void;
  images: string[];
  files: AttachmentPick[];
  onAddAttachments: () => void;
  onDropFiles: (files: File[]) => void;
  onRemoveImage: (index: number) => void;
  onRemoveFile: (index: number) => void;
  onOpenParams: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  thinkingMode: Settings["thinkingMode"];
  reasoningEffort: Settings["reasoningEffort"];
  videoMode: boolean;
  videoCapable: boolean;
  supportsChat: boolean;
  onToggleVideoMode: () => void;
  onExitMediaMode: () => void;
  voiceCapable: boolean;
  voiceMode: boolean;
  onToggleVoiceMode: () => void;
  onThinkingChange: (mode: Settings["thinkingMode"], effort?: Settings["reasoningEffort"]) => void;
}) {
  const { t } = useTranslation();
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  // 输入框自适应高度 44–220px；宽度变化（空态→对话列宽过渡）时重测。
  // 重测先压 0 高度再读 scrollHeight：这次瞬时布局会让 WebKit 把贴在底部
  // 的滚动位置钳制掉（对话内容视觉上往下沉且不再回贴），量完要恢复回去。
  const remeasure = () => {
    const area = textareaRef.current;
    if (!area) return;
    const scroller = scrollRef.current;
    const prevTop = scroller ? scroller.scrollTop : 0;
    area.style.height = "0px";
    area.style.height = `${Math.min(220, Math.max(44, area.scrollHeight))}px`;
    if (scroller) scroller.scrollTop = prevTop;
  };

  useLayoutEffect(() => {
    remeasure();
  }, [value, textareaRef]);

  useEffect(() => {
    if (!textareaRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(remeasure);
    observer.observe(textareaRef.current);
    return () => observer.disconnect();
  }, [textareaRef]);

  const canSend = (value.trim().length > 0 || images.length > 0) && !sending;
  const startingEngine =
    !streaming &&
    (switchingModel ||
      (runtime && (runtime.state === "starting" || runtime.state === "loading")));
  const showBanner = !streaming && (videoMode || voiceMode || startingEngine);

  return (
    <div
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input, textarea, [role='slider'], [role='dialog']")) return;
        textareaRef.current?.focus();
      }}
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        dragDepthRef.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        if (dragDepthRef.current <= 0) return;
        dragDepthRef.current -= 1;
        if (dragDepthRef.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        dragDepthRef.current = 0;
        setDragging(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length) onDropFiles(files);
      }}
      className="overflow-visible"
    >
      <Collapsible open={Boolean(showBanner)}>
        <div className="mb-1.5 flex items-center gap-2 rounded-[12px] border border-line/60 bg-[color-mix(in_oklab,var(--ink)_2.8%,transparent)] px-3.5 py-1.5 text-[11.5px] text-ink2">
          {/* 视频/语音同开关切换时 banner 文案交叉淡入（Collapsible 自身
              开合动画由库负责，这里只管内容互换）。 */}
          <AnimatePresence mode="wait" initial={false}>
            {videoMode ? (
              <motion.div
                key="video"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15, ease: easings.smooth }}
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <Icon name="film" size={12.5} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate">
                  {t("chat.videoBanner")}
                </span>
                {supportsChat ? (
                  <button
                    type="button"
                    onClick={onExitMediaMode}
                    className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-ink3 transition-colors hover:bg-well hover:text-ink"
                  >
                    {t("chat.exitVideoMode")}
                  </button>
                ) : null}
              </motion.div>
            ) : voiceMode ? (
              <motion.div
                key="voice"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15, ease: easings.smooth }}
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <Icon name="speaker" size={12.5} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate">
                  {t("chat.voiceBanner")}
                </span>
                <button
                  type="button"
                  onClick={onToggleVoiceMode}
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-ink3 transition-colors hover:bg-well hover:text-ink"
                >
                  {t("chat.disableVoice")}
                </button>
              </motion.div>
            ) : startingEngine ? (
              // 引擎启动是 phase 变化（可能在隐藏窗口完成，冻结的 exit 在
              // mode="wait" 下会卡住后续 banner 内容）：纯位移入场、无 exit。
              // 视频/语音切换是用户动作，保留 opacity。
              <motion.div
                key="starting"
                initial={{ y: 4 }}
                animate={{ y: 0 }}
                transition={{ duration: 0.15, ease: easings.smooth }}
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <Spinner size={11.5} />
                <span className="min-w-0 flex-1 truncate text-ink3">
                  {engine?.name}{" "}
                  {runtime?.phase ??
                    (switchingModel
                      ? t("chat.switchingModel")
                      : stateLabel(runtime?.state ?? "starting"))}
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </Collapsible>

      <Composer
        streaming={streaming}
        glow="streaming"
        dragging={dragging}
        dropLabel={t("chat.dropAttachments")}
        attachments={
          // 直接传 chip 数组；chip 的 exit 由 Composer 容器内的 AP 播放：
          // 移除最后一个附件时容器在 exit 期间仍挂载，chip 的出场动画
          // 不再被外层三元连同卸载（见 ChatComposerParts 容器段）。
          images.length || files.length
            ? [
                ...images.map((path, index) => {
                  const name =
                    path.split(/[\\/]/).pop() || t("chat.imageAttachment");
                  return (
                    <AttachmentChip
                      key={path}
                      name={name}
                      kind="image"
                      preview={
                        <LocalImage
                          path={path}
                          className="h-7 w-7 rounded-[7px] border border-line object-cover"
                        />
                      }
                      onRemove={() => onRemoveImage(index)}
                    />
                  );
                }),
                ...files.map((file, index) => (
                  <AttachmentChip
                    key={file.path}
                    name={file.name || file.path.split(/[\\/]/).pop() || t("chat.fileAttachment")}
                    kind={file.kind}
                    onRemove={() => onRemoveFile(index)}
                  />
                )),
              ]
            : null
        }
        left={
          <>
            <AttachButton
              size="md"
              icon="plus"
              count={images.length + files.length}
              label={t("chat.addAttachments")}
              tooltip={
                images.length + files.length >= MAX_ATTACHMENTS
                  ? t("chat.maxAttachments", { count: MAX_ATTACHMENTS })
                  : t("chat.addAttachments")
              }
              disabled={images.length + files.length >= MAX_ATTACHMENTS}
              onClick={onAddAttachments}
            />
            {videoCapable ? (
              <ComposerToggle
                icon="film"
                label={t("chat.video")}
                active={videoMode}
                onChange={onToggleVideoMode}
              />
            ) : null}
            {voiceCapable ? (
              <ComposerToggle
                icon="speaker"
                label={t("chat.voiceMessage")}
                active={voiceMode}
                onChange={() => onToggleVoiceMode()}
              />
            ) : null}
          </>
        }
        right={
          <>
            <ModelThinkingPicker
              engines={engines}
              engineId={engine?.id ?? null}
              value={model}
              onPick={onPickModel}
              onGoModels={onGoModels}
              onOpenParams={onOpenParams}
              thinkingMode={thinkingMode}
              reasoningEffort={reasoningEffort}
              onThinkingChange={onThinkingChange}
            />
            <SendButton
              state={streaming ? "streaming" : sending ? "loading" : canSend ? "ready" : "idle"}
              size="md"
              label={t("chat.send")}
              stopLabel={t("chat.stopGenerating")}
              tooltip={streaming ? t("chat.stopGenerating") : t("chat.send")}
              onClick={streaming ? onStop : onSend}
            />
          </>
        }
      >
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={
            videoMode
              ? t("chat.videoPlaceholder")
              : voiceMode
                ? t("chat.voicePlaceholder")
                : t("chat.inputPlaceholder")
          }
          rows={1}
          className="w-full resize-none bg-transparent text-[14.5px] leading-[1.62] text-ink caret-ink placeholder:text-ink3 focus:outline-none [&::-webkit-scrollbar]:hidden"
        />
      </Composer>
    </div>
  );
}

function ParamsModal({
  open,
  onClose,
  settings,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onSave: (patch: Partial<Settings>) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    // Background refreshes (chat://done → +600ms) must not clobber edits made
    // while the sheet is open: seed the draft on the closed → open transition.
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setDraft(settings);
  }, [open, settings]);
  const save = () => {
    onSave({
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
    });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("chat.generationParams")}
      width={520}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("chat.cancel")}
          </Button>
          <Button variant="primary" onClick={save}>
            {t("chat.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              {t("chat.temperature")} <span className="font-mono text-[11px] text-ink3">{draft.temperature.toFixed(2)}</span>
            </span>
            <Slider
              min={0}
              max={2}
              step={0.05}
              value={draft.temperature}
              label={t("chat.temperature")}
              onChange={(temperature) => setDraft({ ...draft, temperature })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Top P <span className="font-mono text-[11px] text-ink3">{draft.topP.toFixed(2)}</span>
            </span>
            <Slider
              min={0.01}
              max={1}
              step={0.01}
              value={draft.topP}
              label="Top P"
              onChange={(topP) => setDraft({ ...draft, topP })}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Top K
              <span className="font-mono text-[11px] text-ink3">
                {draft.topK === 0 ? t("chat.unlimited") : draft.topK}
              </span>
            </span>
            <Slider
              min={0}
              max={100}
              step={1}
              value={draft.topK}
              label="Top K"
              onChange={(topK) => setDraft({ ...draft, topK })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Min P <span className="font-mono text-[11px] text-ink3">{draft.minP.toFixed(2)}</span>
            </span>
            <Slider
              min={0}
              max={1}
              step={0.01}
              value={draft.minP}
              label="Min P"
              onChange={(minP) => setDraft({ ...draft, minP })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              {t("chat.presencePenalty")}{" "}
              <span className="font-mono text-[11px] text-ink3">{draft.presencePenalty.toFixed(2)}</span>
            </span>
            <Slider
              min={-2}
              max={2}
              step={0.05}
              value={draft.presencePenalty}
              label={t("chat.presencePenalty")}
              onChange={(presencePenalty) => setDraft({ ...draft, presencePenalty })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              {t("chat.repetitionPenalty")}{" "}
              <span className="font-mono text-[11px] text-ink3">{draft.repetitionPenalty.toFixed(2)}</span>
            </span>
            <Slider
              min={0.5}
              max={2}
              step={0.01}
              value={draft.repetitionPenalty}
              label={t("chat.repetitionPenalty")}
              onChange={(repetitionPenalty) => setDraft({ ...draft, repetitionPenalty })}
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-ink2">
            {t("chat.maxOutput")}
            <span className="text-[11px] font-normal text-ink3">{t("chat.maxOutputHint")}</span>
          </span>
          <Input
            type="number"
            min={0}
            value={draft.maxTokens || ""}
            placeholder={t("chat.unlimited")}
            onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) || 0 })}
          />
        </label>

        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-ink2">{t("chat.thinkingMode")}</span>
          <Segmented
            value={draft.thinkingMode}
            onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
            options={[
              { value: "off", label: t("chat.thinkingModeOff") },
              { value: "on", label: t("chat.thinkingModeOn") },
            ]}
          />
          <AnimatePresence initial={false}>
            {draft.thinkingMode === "on" ? (
              <motion.div
                key="effort"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={springs.gentle}
                className="overflow-hidden"
              >
                <div className="mt-2.5">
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
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-ink2">{t("chat.systemPrompt")}</span>
          <Textarea
            rows={3}
            value={draft.systemPrompt}
            placeholder={t("chat.systemPromptPlaceholder")}
            onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
          />
        </label>
      </div>
    </Modal>
  );
}
