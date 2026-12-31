// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import {
  Button,
  Empty,
  Icon,
  IconButton,
  Modal,
  Segmented,
  cx,
  springs,
} from "midou-ui";
import { toast } from "../lib/toast";
import { LocalImage } from "../components/LocalImage";
import { SettingsHeader } from "../components/SettingsHeader";
import { api, errorMessage } from "../lib/api";
import { shortModel } from "../lib/format";
import { useApp } from "../store";

interface GalleryItem {
  id: string;
  path: string;
  model: string;
  note: string;
  createdAt: number | null;
  kind: "image" | "video";
}

export function GalleryPage() {
  const { t } = useTranslation();
  // 只订阅对话：日志 / 引擎状态推送不会让整面画廊重渲染。
  const threads = useApp((state) => state.snapshot?.chat.threads);
  const setPage = useApp((state) => state.setPage);
  const refresh = useApp((state) => state.refresh);
  const applyChat = useApp((state) => state.applyChat);
  const supportDir = useApp((state) => state.snapshot?.supportDir);
  const [tab, setTab] = useState<"image" | "video">("image");
  const [active, setActive] = useState<GalleryItem | null>(null);
  // 懒加载观察器的 root：画廊滚动容器是内层 overflow-y-auto，root=null 取视口时
  // 祖先裁剪会吃掉 rootMargin 预加载带，必须把容器传给观察器。
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);
  // 批量管理：开启后卡片点选代替打开预览，删除走统一确认弹窗。
  const [manage, setManage] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = useMemo(() => {
    const rows: GalleryItem[] = [];
    for (const thread of threads ?? []) {
      for (const message of thread.messages) {
        if (message.role !== "assistant") continue;
        const model = shortModel(message.model);
        const images = message.imagePaths.length
          ? message.imagePaths
          : message.imagePath
            ? [message.imagePath]
            : [];
        for (const path of images) {
          rows.push({
            id: `${message.id}:${path}`,
            path,
            model,
            note: message.imageNote ?? "",
            createdAt: message.createdAt,
            kind: "image",
          });
        }
        if (message.videoPath) {
          rows.push({
            id: `${message.id}:${message.videoPath}`,
            path: message.videoPath,
            model,
            note: message.videoNote ?? "",
            createdAt: message.createdAt,
            kind: "video",
          });
        }
      }
    }
    return rows.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
  }, [threads]);

  // Paths live under the support dir, one folder per kind; the toolbar opens
  // that folder instead of the shared root the user cannot map to a tab.
  const mediaDir = supportDir ? `${supportDir}/${tab === "image" ? "images" : "videos"}` : null;
  // A missing file is a per-item failure, not a reason to lose the page: the
  // boot script swaps the whole UI out for any unhandled rejection.
  const reveal = (path: string) => {
    void api.revealPath(path).catch((error) => toast.error(errorMessage(error)));
  };

  const hasImages = items.some((item) => item.kind === "image");
  const hasVideos = items.some((item) => item.kind === "video");
  useEffect(() => {
    // Without any rendered image, opening on an empty tab hides real work.
    if (tab === "image" && !hasImages && hasVideos) setTab("video");
  }, [tab, hasImages, hasVideos]);
  const visible = useMemo(() => items.filter((item) => item.kind === tab), [items, tab]);
  const activeIndex = active ? visible.findIndex((item) => item.id === active.id) : -1;

  // 管理模式与选择不跨 tab 保留：两个 tab 的媒体互不重叠，残留选择会误删。
  useEffect(() => {
    setManage(false);
    setSelected(new Set());
  }, [tab]);

  // 以当前可见列表为准过滤选择：历史在别处变化后，失效的 id 不会进入删除批次。
  const selectedItems = useMemo(
    () => visible.filter((item) => selected.has(item.id)),
    [visible, selected],
  );
  const allSelected = visible.length > 0 && selectedItems.length === visible.length;

  useEffect(() => {
    if (!active || visible.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        const prev = (activeIndex - 1 + visible.length) % visible.length;
        setActive(visible[prev]);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        const next = (activeIndex + 1) % visible.length;
        setActive(visible[next]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, activeIndex, visible]);

  const toggleSelect = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(visible.map((item) => item.id)));
  };

  const exitManage = () => {
    setManage(false);
    setSelected(new Set());
  };

  // 后端一条命令同时删文件并摘除历史引用，画廊与聊天记录不会出现一边删了
  // 一边还指着坏文件的状态。
  const deleteItems = async (paths: string[]) => {
    setDeleting(true);
    try {
      applyChat(await api.deleteMedia(paths));
      setSelected(new Set());
      setManage(false);
      setPendingDelete(null);
      if (active && paths.includes(active.path)) setActive(null);
      toast.success(t("gallery.deleted", { count: paths.length }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-auto w-full max-w-[1120px] shrink-0 px-1">
        <SettingsHeader
          title={t("settings.navGallery")}
          detail={t("gallery.pageDetail")}
        />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <Segmented
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "image", label: t("gallery.tabImages") },
              { value: "video", label: t("gallery.tabVideos") },
            ]}
          />
          <AnimatePresence mode="wait" initial={false}>
            {manage ? (
              <motion.div
                key="manage"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
                transition={springs.popover}
                className="flex items-center gap-2"
              >
                <span className="num font-mono text-[11.5px] font-medium text-ink3">
                  {t("gallery.selectedCount", { count: selectedItems.length })}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={visible.length === 0}
                  onClick={toggleSelectAll}
                >
                  {t("gallery.selectAll")}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={selectedItems.length === 0}
                  loading={deleting}
                  onClick={() => setPendingDelete(selectedItems.map((item) => item.path))}
                >
                  {t("gallery.delete")}
                </Button>
                <Button size="sm" variant="ghost" onClick={exitManage}>
                  {t("gallery.done")}
                </Button>
              </motion.div>
            ) : (
              <motion.div
                key="normal"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
                transition={springs.popover}
                className="flex items-center gap-2"
              >
                <span className="num font-mono text-[11.5px] font-medium text-ink3">
                  {t(tab === "image" ? "gallery.imageCount" : "gallery.videoCount", {
                    count: visible.length,
                  })}
                </span>
                <IconButton
                  size="iconMd"
                  variant="ghost"
                  icon="refresh"
                  label={t("gallery.refresh")}
                  onClick={() => void refresh()}
                />
                <IconButton
                  size="iconMd"
                  variant="ghost"
                  icon="folder"
                  label={t(tab === "image" ? "gallery.openImageDir" : "gallery.openVideoDir")}
                  onClick={() => {
                    if (mediaDir) reveal(mediaDir);
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={visible.length === 0}
                  onClick={() => setManage(true)}
                >
                  {t("gallery.manage")}
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div
        ref={setScrollRoot}
        className="mx-auto w-full max-w-[1120px] min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-1 pb-8 pt-4"
      >
        <div className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          <AnimatePresence mode="popLayout" initial={false}>
            {visible.map((item, index) =>
              item.kind === "image" ? (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16 } }}
                  transition={springs.gentle}
                  className="grid"
                >
                  <button
                    type="button"
                    onClick={() => (manage ? toggleSelect(item.id) : setActive(item))}
                    className="surface-card group relative aspect-square overflow-hidden rounded-card transition-transform duration-200 hover:scale-[1.01] tactile"
                  >
                    <LocalImage
                      path={item.path}
                      lazyRoot={scrollRoot}
                      className="h-full w-full object-cover transition-transform duration-300 ease-[var(--ease-spring)] group-hover:scale-[1.03]"
                    />
                    <AnimatePresence initial={false}>
                      {manage ? (
                        <SelectionBadge
                          key="badge"
                          selected={selected.has(item.id)}
                          delay={Math.min(index, 12) * 0.02}
                        />
                      ) : null}
                    </AnimatePresence>
                    <div className="absolute inset-x-0 bottom-0 translate-y-full bg-gradient-to-t from-black/75 via-black/35 to-transparent px-3.5 pb-2.5 pt-8 text-left text-[11px] font-medium text-white backdrop-blur-[2px] transition-transform duration-200 ease-[var(--ease-spring)] group-hover:translate-y-0">
                      {item.model}
                    </div>
                    <AnimatePresence initial={false}>
                      {manage && selected.has(item.id) ? (
                        <motion.span
                          key="selection-ring"
                          aria-hidden="true"
                          initial={{ opacity: 0, scale: 0.96 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                          transition={springs.snappy}
                          className="pointer-events-none absolute inset-0 rounded-card border-2 border-accent-ring"
                        />
                      ) : null}
                    </AnimatePresence>
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16 } }}
                  transition={springs.gentle}
                  className="grid"
                >
                  <button
                    type="button"
                    onClick={() => (manage ? toggleSelect(item.id) : setActive(item))}
                    className="surface-card group relative aspect-square overflow-hidden rounded-card !bg-black text-ink3 transition-transform duration-200 hover:scale-[1.01] tactile"
                  >
                    <video
                      muted
                      preload="metadata"
                      src={convertFileSrc(item.path)}
                      onLoadedMetadata={(event) => {
                        const video = event.currentTarget;
                        if (video.duration > 0) {
                          video.currentTime = Math.min(0.1, video.duration / 2);
                        }
                      }}
                      className="h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
                    />
                    <AnimatePresence initial={false}>
                      {manage ? (
                        <SelectionBadge
                          key="badge"
                          selected={selected.has(item.id)}
                          delay={Math.min(index, 12) * 0.02}
                        />
                      ) : null}
                    </AnimatePresence>
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform duration-200 ease-[var(--ease-spring-snappy)] group-hover:scale-110">
                        <Icon name="play" size={13} />
                      </span>
                    </span>
                    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-left font-mono text-[9.5px] text-white">
                      {item.path.split("/").pop()}
                    </span>
                    <AnimatePresence initial={false}>
                      {manage && selected.has(item.id) ? (
                        <motion.span
                          key="selection-ring"
                          aria-hidden="true"
                          initial={{ opacity: 0, scale: 0.96 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                          transition={springs.snappy}
                          className="pointer-events-none absolute inset-0 rounded-card border-2 border-accent-ring"
                        />
                      ) : null}
                    </AnimatePresence>
                  </button>
                </motion.div>
              ),
            )}
          </AnimatePresence>
          {visible.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={springs.gentle}
              className="surface-card col-span-full flex min-h-[calc(100vh-240px)] items-center justify-center rounded-card"
            >
              <Empty
                icon={tab === "image" ? "image" : "film"}
                title={tab === "image" ? t("gallery.emptyImages") : t("gallery.emptyVideos")}
                detail={
                  <>
                    {tab === "image" ? t("gallery.emptyImagesHint") : t("gallery.emptyVideosHint")}
                    <br />
                    {t("gallery.baseImagesNote")}
                  </>
                }
                action={
                  <Button size="sm" variant="primary" pill onClick={() => setPage("chat")}>
                    {t("gallery.goToChat")}
                  </Button>
                }
              />
            </motion.div>
          ) : null}
        </div>
      </div>

      <Modal
        open={Boolean(active)}
        onClose={() => setActive(null)}
        title={
          active && visible.length > 1
            ? t("gallery.resultTitleIndexed", {
                current: activeIndex + 1,
                total: visible.length,
              })
            : t("gallery.resultTitle")
        }
        closeLabel={t("common.close")}
        width={760}
      >
        {active ? (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-[12px] border border-line bg-black">
              {active.kind === "video" ? (
                <video
                  key={active.id}
                  controls
                  autoPlay
                  preload="metadata"
                  src={convertFileSrc(active.path)}
                  className="max-h-[62vh] w-full"
                />
              ) : (
                <LocalImage
                  key={active.id}
                  path={active.path}
                  eager
                  className="max-h-[62vh] w-full object-contain"
                />
              )}
              {visible.length > 1 ? (
                <>
                  <button
                    type="button"
                    aria-label={t("gallery.prevItem")}
                    onClick={() => {
                      const prev = (activeIndex - 1 + visible.length) % visible.length;
                      setActive(visible[prev]);
                    }}
                    className="glass-panel absolute left-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile"
                  >
                    <Icon name="chevronLeft" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={t("gallery.nextItem")}
                    onClick={() => {
                      const next = (activeIndex + 1) % visible.length;
                      setActive(visible[next]);
                    }}
                    className="glass-panel absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile"
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink3">
              <span className="font-mono">{active.model}</span>
              {active.note ? <span>· {active.note}</span> : null}
              <div className="ml-auto flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => reveal(active.path)}
                  className={cx("inline-flex items-center gap-1 text-accent hover:underline tactile")}
                >
                  <Icon name="folder" size={11} />
                  {t("gallery.showFile")}
                </button>
                <Button
                  size="xs"
                  variant="danger"
                  icon="trash"
                  onClick={() => setPendingDelete([active.path])}
                >
                  {t("gallery.delete")}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        title={t("gallery.deleteTitle", { count: pendingDelete?.length ?? 0 })}
        closeLabel={t("common.close")}
        width={440}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>
              {t("gallery.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => {
                if (pendingDelete) void deleteItems(pendingDelete);
              }}
            >
              {t("gallery.delete")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("gallery.deleteConfirm", { count: pendingDelete?.length ?? 0 })}
        </p>
      </Modal>
    </div>
  );
}

function SelectionBadge({ selected, delay = 0 }: { selected: boolean; delay?: number }) {
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.4 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.12 } }}
      transition={{ ...springs.snappy, delay }}
      className={cx(
        "absolute left-2 top-2 flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors duration-150",
        selected
          ? "border-transparent bg-accent text-on-accent"
          : "border-white/70 bg-black/35 text-transparent backdrop-blur-sm",
      )}
    >
      <Icon name="check" size={12} />
    </motion.span>
  );
}
