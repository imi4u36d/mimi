// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";

import {
  Button,
  Empty,
  Icon,
  IconButton,
  Modal,
  PulseDot,
  SearchInput,
  Segmented,
  Select,
  cx,
  copyText,
  durations,
  easings,
  springs,
  usePresence,
  useTheme,
} from "midou-ui";
import { toast } from "../lib/toast";
import { ENGINE_BRANDS } from "../components/Brand";
import { SettingsHeader } from "../components/SettingsHeader";
import { api, errorMessage } from "../lib/api";
import { clock } from "../lib/format";
import type { LogLine } from "../lib/types";
import { useApp } from "../store";

type LogSource = { value: string; label?: string; labelKey?: string };

const sources: LogSource[] = [
  { value: "all", labelKey: "logs.sourceAll" },
  { value: "splash", label: "Splash" },
  { value: "omlx", label: "oMLX" },
  { value: "mtplx", label: "MTPLX" },
  { value: "mlx-serve", label: "MLX-Serve" },
  { value: "nuomi", label: "NUOMI" },
  { value: "gateway", labelKey: "logs.sourceGateway" },
  { value: "control", labelKey: "logs.sourceControl" },
  { value: "app", labelKey: "logs.sourceApp" },
];

/// 日志来源色：引擎来源复用引擎品牌色数据（Brand.tsx 同一张表），网关与
/// 控制面是应用自有来源色；应用自身用主题强调色令牌。品牌色是资产数据，
/// 与 midou-ui 的 ACCENT_PRESETS 色板同一机制。
const sourceBrands: Record<string, { light: string; dark: string }> = {
  ...ENGINE_BRANDS,
  gateway: { light: "#8b5cf6", dark: "#a78bfa" },
  control: { light: "#64748b", dark: "#94a3b8" },
};

export function LogsPage() {
  const { t } = useTranslation();
  const logs = useApp((state) => state.logs);
  const logsDir = useApp((state) => state.snapshot?.logsDir) ?? "~/Library/Logs/MIMI";
  const paused = useApp((state) => state.logsPaused);
  const setPaused = useApp((state) => state.setLogsPaused);
  const [source, setSource] = useState("all");
  const [level, setLevel] = useState<"all" | "info" | "warning" | "error">("all");
  const [query, setQuery] = useState("");
  const [frozenSeq, setFrozenSeq] = useState<number | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  // 切入日志页时已有的行不播放入场动画，只有此刻之后新到的行才入场。
  const [liveAfterSeq] = useState(() => logs[logs.length - 1]?.seq ?? 0);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 暂停或滚离顶部读历史时，把列表冻结在当时最新一行：WKWebView 没有 scroll
  // anchoring，不跟随时新行继续插到顶部会把正在读的行一批批往下推；冻结后
  // 可见区一动不动，回顶恢复跟随时再跳到最新。
  const frozen = paused || !autoScroll;
  useEffect(() => {
    if (frozen) {
      setFrozenSeq((value) => value ?? logs[logs.length - 1]?.seq ?? 0);
    } else {
      setFrozenSeq(null);
    }
  }, [frozen, logs]);

  const scoped = useMemo(
    () =>
      logs
        .filter((line) => frozenSeq === null || line.seq <= frozenSeq)
        .filter((line) => source === "all" || line.source === source),
    [logs, source, frozenSeq],
  );

  const counts = useMemo(() => {
    const result = { all: scoped.length, info: 0, warning: 0, error: 0 };
    for (const line of scoped) {
      if (line.level === "error") result.error += 1;
      else if (line.level === "warning") result.warning += 1;
      else result.info += 1;
    }
    return result;
  }, [scoped]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    // 取最新 1200 行后倒序：日志页最新在上面。
    return scoped
      .filter((line) => level === "all" || line.level === level)
      .filter((line) => !needle || line.text.toLowerCase().includes(needle))
      .slice(-1200)
      .reverse();
  }, [scoped, level, query]);

  // 先把页面外壳画出来，再提交上千行日志，切页不再被首屏列表阻塞。
  const [rowsReady, setRowsReady] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setRowsReady(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // 行数在上限处恒定，最新一行在最上面，跟随时贴住顶部。
  const latestSeq = filtered[0]?.seq;
  useEffect(() => {
    if (!autoScroll || paused) return;
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = 0;
  }, [latestSeq, rowsReady, autoScroll, paused]);

  const clear = async () => {
    try {
      await api.clearLogs(source === "all" ? null : source);
      setClearOpen(false);
      toast.success(t("logs.cleared"));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const sourceOptions = sources.map((item) => ({
    value: item.value,
    label: item.labelKey ? t(item.labelKey) : (item.label ?? item.value),
  }));

  const sourceLabel =
    sourceOptions.find((item) => item.value === source)?.label ?? t("logs.sourceAll");
  const jumpTop = usePresence(!autoScroll && !paused && filtered.length > 0, 150);

  return (
    <div className="mx-auto flex h-full w-full max-w-[1120px] min-h-0 flex-col px-1 pb-4">
      <SettingsHeader
        title={t("settings.navLogs")}
        detail={t("logs.pageDetail")}
        actions={
          <>
            <IconButton
              size="iconMd"
              variant="ghost"
              icon="copy"
              label={t("logs.copyDirPath")}
              onClick={() => {
                void copyText(logsDir).then((ok) => {
                  if (ok) toast.success(t("logs.dirCopied"));
                });
              }}
            />
            <Button
              size="sm"
              variant={paused ? "soft" : "secondary"}
              icon={paused ? "play" : "pause"}
              onClick={() => setPaused(!paused)}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={paused ? "resume" : "pause"}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={springs.snappy}
                >
                  {paused ? t("logs.resume") : t("logs.pause")}
                </motion.span>
              </AnimatePresence>
            </Button>
            <Button size="sm" variant="secondary" icon="trash" onClick={() => setClearOpen(true)}>
              {t("logs.clearLogs")}
            </Button>
          </>
        }
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          value={level}
          onChange={setLevel}
          options={[
            { value: "all", label: t("logs.levelAll", { count: counts.all }) },
            { value: "info", label: t("logs.levelInfo", { count: counts.info }) },
            { value: "warning", label: t("logs.levelWarning", { count: counts.warning }) },
            { value: "error", label: t("logs.levelError", { count: counts.error }) },
          ]}
        />
        <Select
          size="sm"
          icon="logs"
          value={source}
          options={sourceOptions}
          onChange={setSource}
          placeholder={t("common.selectPlaceholder")}
          menuWidth={172}
        />
        <SearchInput
          size="sm"
          value={query}
          onChange={setQuery}
          placeholder={t("logs.searchPlaceholder")}
          clearLabel={t("common.clearSearch")}
          containerClassName="min-w-[180px] flex-1"
        />
      </div>

      <div className="surface-card relative mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-card">
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-line/70 px-4 text-ink3">
          <div className="flex items-center gap-2">
            <PulseDot
              color={paused ? "var(--ink3)" : "var(--good)"}
              size={6}
              active={!paused}
            />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={paused ? "paused" : "live"}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={springs.snappy}
                className="font-mono text-[10.5px] font-semibold tracking-[0.08em] text-ink2"
              >
                {paused ? "PAUSED" : "LIVE"}
              </motion.span>
            </AnimatePresence>
            {source !== "all" ? (
              <span className="text-[11px] text-ink3">· {sourceLabel}</span>
            ) : null}
          </div>
          <span className="font-mono text-[11px] text-ink3">{t("logs.lineCount", { count: filtered.length })}</span>
        </div>
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            // 最新在最上面：离顶部越远说明在读历史，取消跟随；贴回顶部则恢复。
            const distance = element.scrollTop;
            if (distance > 80 && autoScroll) setAutoScroll(false);
            if (distance < 40 && !autoScroll) setAutoScroll(true);
          }}
          className="bg-well min-h-0 flex-1 overflow-auto px-4 py-2.5"
        >
          {/* 空态↔列表切换由日志到达轮询驱动：keyed 重挂载纯位移入场、旧态即时移除；
              入场不动 opacity，避免窗口不可见时冻结在首帧渲染空白。 */}
          {filtered.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ y: 6 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="h-full"
            >
              <Empty
                icon="terminal"
                title={logs.length ? t("logs.noMatchLines") : t("logs.waitingForEngine")}
                detail={logs.length ? t("logs.adjustFilters") : t("logs.engineLogsHint")}
                className="h-full"
              />
            </motion.div>
          ) : (
            <motion.div
              key="list"
              initial={{ y: 6 }}
              animate={{ y: 0 }}
              transition={springs.snappy}
              className="min-w-full font-mono text-[11.5px] leading-[1.72]"
            >
              {rowsReady
                ? filtered.map((line) => (
                    <LogRow
                      key={line.seq}
                      line={line}
                      query={query}
                      enter={line.seq > liveAfterSeq}
                    />
                  ))
                : null}
            </motion.div>
          )}
        </div>
        {jumpTop.mounted ? (
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              const element = scrollRef.current;
              if (element) {
                element.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
            className={cx(
              "glass-panel absolute top-3 left-1/2 z-20 inline-flex h-[30px] -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium text-ink transition-colors hover:text-accent tactile",
              jumpTop.state === "closing"
                ? "animate-popover-out pointer-events-none"
                : "animate-pop-in",
            )}
          >
            <Icon name="arrowUp" size={12} />
            {t("logs.backToTop")}
          </button>
        ) : null}
      </div>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title={t("logs.clearLogs")}
        closeLabel={t("common.close")}
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClearOpen(false)}>
              {t("logs.cancel")}
            </Button>
            <Button variant="danger" onClick={() => void clear()}>
              {t("logs.clear")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {source === "all"
            ? t("logs.clearConfirmAll")
            : t("logs.clearConfirmSource", { source: sourceLabel })}
        </p>
      </Modal>
    </div>
  );
}

function LogRowView({ line, query, enter }: { line: LogLine; query: string; enter: boolean }) {
  const { t } = useTranslation();
  const { resolvedMode } = useTheme();
  const brand = sourceBrands[line.source];
  const color =
    line.source === "app"
      ? "var(--accent)"
      : brand
        ? resolvedMode === "dark"
          ? brand.dark
          : brand.light
        : "var(--ink3)";
  const [expanded, setExpanded] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const [originHeight, setOriginHeight] = useState<number | null>(null);
  const [collapsedHeight, setCollapsedHeight] = useState<number | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  // 自带换行的记录天然超出一行；长单行按截断后的实际列宽测量。
  const overflowing = line.text.includes("\n") || wrapped;

  // 长单行只在悬停或点击时测量是否溢出。挂载时为每行读 scrollWidth，会让
  // content-visibility 跳过的上千行逐行强制排版，切到日志页一次卡半秒。
  const measureOverflow = () => {
    const element = textRef.current;
    if (!element) return false;
    if (line.text.includes("\n")) return true;
    if (expanded) return wrapped;
    const next = element.scrollWidth > element.clientWidth + 1;
    setWrapped((prev) => (prev === next ? prev : next));
    return next;
  };

  const toggle = () => {
    // 拖选日志文本时不触发折叠/展开，复制不受干扰。普通点击自身产生的
    // 折叠选区（anchor 就在本行内）不算拖选，必须放行。
    const selection = window.getSelection();
    if (
      selection &&
      !selection.isCollapsed &&
      selection.anchorNode &&
      rowRef.current?.contains(selection.anchorNode)
    ) {
      return;
    }
    const element = textRef.current;
    if (!element || !measureOverflow()) return;
    setOriginHeight(element.getBoundingClientRect().height);
    // 折叠高度恒为一行：直接取行高，动画中途连点也不会捕获到错误目标。
    if (!expanded) setCollapsedHeight(parseFloat(getComputedStyle(element).lineHeight));
    setExpanded((value) => !value);
  };

  const rowClassName = cx(
    // 滚动区外的行跳过布局与绘制：日志逐批更新时不为看不见的内容付排版成本。
    "[content-visibility:auto] [contain-intrinsic-size:auto_20px] group flex items-start gap-2.5 rounded-[5px] px-2 py-px hover:bg-well/70",
    overflowing && "cursor-pointer",
  );
  const textClassName = cx(
    "min-w-0 flex-1 select-text",
    expanded ? "whitespace-pre-wrap break-all" : "truncate",
    line.level === "error" ? "text-bad" : "text-ink2",
  );
  const text = highlight(line.text, query);
  const content = (
    <>
      <span className="w-[62px] shrink-0 select-text pt-px text-right text-[11px] text-ink3">{clock(line.at)}</span>
      <span className="w-[64px] shrink-0 truncate pt-px font-medium" style={{ color }} title={line.source}>
        {line.source}
      </span>
      <span
        className={cx(
          "w-[42px] shrink-0 pt-px text-[10px] font-medium uppercase",
          line.level === "error" ? "text-bad" : line.level === "warning" ? "text-warn" : "text-ink3",
        )}
      >
        {line.level}
      </span>
      {/* 首次展开后才换成 motion.span：上千行挂载时不为每行建 motion 组件。 */}
      {expanded || collapsedHeight !== null ? (
        <motion.span
          key={expanded ? "open" : "closed"}
          ref={textRef}
          initial={originHeight !== null ? { height: originHeight } : false}
          animate={{ height: expanded ? "auto" : collapsedHeight ?? "auto" }}
          transition={{ duration: durations.normal, ease: easings.smooth }}
          style={{ overflow: "hidden" }}
          className={textClassName}
        >
          {text}
        </motion.span>
      ) : (
        <span ref={textRef} style={{ overflow: "hidden" }} className={textClassName}>
          {text}
        </span>
      )}
      {overflowing ? (
        <span
          title={expanded ? t("logs.collapse") : t("logs.expand")}
          className={cx(
            "shrink-0 pt-1 text-ink3 transition-opacity",
            expanded ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
        >
          <Icon
            name="chevronDown"
            size={11}
            className={cx("transition-transform", expanded ? "" : "-rotate-90")}
          />
        </span>
      ) : null}
    </>
  );

  // 只有切入日志页之后新到的行才做位移入场：首屏上千行逐个挂 motion 节点本身
  // 就有帧开销，直接渲染普通 div。
  return enter ? (
    <motion.div
      ref={rowRef}
      // 入场只用位移不动 opacity：WKWebView 窗口不可见时会把透明度动画停在
      // 首帧（同 Chat 消息入场的教训），流式新行冻结在 opacity 0 会整行空白。
      initial={{ y: 4 }}
      animate={{ y: 0 }}
      transition={springs.snappy}
      className={rowClassName}
      onClick={toggle}
      onMouseEnter={measureOverflow}
    >
      {content}
    </motion.div>
  ) : (
    <div
      ref={rowRef}
      className={rowClassName}
      onClick={toggle}
      onMouseEnter={measureOverflow}
    >
      {content}
    </div>
  );
}

// 日志按批刷新时只有开头新增，历史行不需要跟着重建。
const LogRow = memo(LogRowView);

function highlight(text: string, query: string) {
  const needle = query.trim();
  if (!needle) return text;
  // Match case-insensitively on the original string: lowercasing can change
  // length (e.g. "İ" → "i̇"), so indices taken from a lowercased copy would
  // slice the wrong characters out of `text`.
  const pattern = new RegExp(
    needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "gi",
  );
  const parts: Array<string | { hit: string }> = [];
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const found = match.index ?? 0;
    if (found > index) parts.push(text.slice(index, found));
    parts.push({ hit: match[0] });
    index = found + match[0].length;
  }
  if (index < text.length) parts.push(text.slice(index));
  return parts.map((part, position) =>
    typeof part === "string" ? (
      part
    ) : (
      <mark key={position} className="rounded-[2px] bg-accent-soft px-0.5 text-accent">
        {part.hit}
      </mark>
    ),
  );
}
