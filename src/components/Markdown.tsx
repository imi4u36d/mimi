// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  Children,
  isValidElement,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import i18n from "../i18n";
import { api, errorMessage } from "../lib/api";
import { CopyButton, copyText, cx, toast, useReducedMotionPreference } from "midou-ui";

const REMARK_PLUGINS = [remarkGfm];

function CodeBlock({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const child = Children.toArray(children)[0];
  if (!isValidElement(child)) {
    return <pre>{children}</pre>;
  }
  const props = child.props as { className?: string; children?: ReactNode };
  const text = String(props.children ?? "").replace(/\n$/, "");
  const language = /language-([\w+#-]+)/.exec(props.className ?? "")?.[1];
  return (
    <div className="my-2.5 overflow-hidden rounded-[10px] border border-line bg-well">
      <div className="flex h-8 items-center justify-between border-b border-line px-3">
        <span className="font-mono text-[10.5px] font-medium tracking-[0.03em] text-ink3">
          {language ?? "text"}
        </span>
        <CopyButton
          text={text}
          label={t("chat.copyCode")}
          copiedLabel={t("common.copied")}
          size="iconXs"
        />
      </div>
      {/* 代码块直接渲染纯 <code>：不走 components.code，避免行内胶囊描边与
          缩小字号嵌套进 <pre>。 */}
      <pre className="max-h-[520px] overflow-auto p-3.5 font-mono text-[12.5px] leading-[1.62] text-ink">
        <code>{text}</code>
      </pre>
    </div>
  );
}

/// 流式光标：跟随最后一个段落的行尾；减少动效下静止。
function StreamCaret() {
  const reduced = useReducedMotionPreference();
  return (
    <motion.span
      aria-hidden="true"
      animate={reduced ? undefined : { opacity: [1, 0.25, 1] }}
      transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
      className="ml-1 inline-block h-[1.05em] w-[2.5px] translate-y-[0.15em] rounded-full bg-accent align-baseline shadow-[0_0_6px_var(--accent-glow)]"
    />
  );
}

/// 正文排版全部由工具类承担（midou-ui 令牌 + Tailwind 任意值）：
/// 首尾块边距、嵌套列表圆点这类全局规则用任意变体表达，不再有私有样式表。
const MD_WRAPPER =
  "select-text text-[14.5px] leading-[1.72] text-ink [overflow-wrap:anywhere] " +
  "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_ul_ul]:list-[circle]";

/// caret 为真时光标只落在块的最后一个段落后：引用块 / 松散列表的中间段落
/// 不闪光标（用 hast 段落的结束偏移与块文本长度比对）。
function mdComponents(caret: boolean, text = ""): Components {
  const caretEnd = text.trimEnd().length;
  return {
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    // 行内代码；className 透传保留 language-* 供 CodeBlock 识别语言，
    // CodeBlock 渲染时会把它剥掉。
    code: ({ children, className }) => (
      <code
        className={cx(
          "rounded-md border border-line bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] px-[0.38em] py-[0.1em] font-mono text-[0.87em]",
          className,
        )}
      >
        {children}
      </code>
    ),
    a: ({ href, children }) => (
      <a
        href={href}
        onClick={(event) => {
          event.preventDefault();
          if (!href) return;
          if (href.startsWith("http://") || href.startsWith("https://")) {
            api
              .openPath(href)
              .catch((error) => toast.error(errorMessage(error)));
          } else {
            void copyText(href).then((ok) => {
              if (ok) toast.success(i18n.t("chat.linkCopied"));
            });
          }
        }}
        className="text-accent underline underline-offset-[3px] decoration-accent-line"
      >
        {children}
      </a>
    ),
    p: ({ children, node }) => (
      <p className="m-0 mb-[0.8em]">
        {children}
        {caret && (node?.position?.end.offset ?? 0) >= caretEnd ? (
          <StreamCaret />
        ) : null}
      </p>
    ),
    h1: ({ children }) => (
      <h1 className="mt-[1.35em] mb-[0.55em] text-[1.32em] leading-[1.3] tracking-[-0.01em] [font-weight:650]">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mt-[1.35em] mb-[0.55em] text-[1.18em] leading-[1.3] tracking-[-0.01em] [font-weight:650]">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mt-[1.35em] mb-[0.55em] text-[1.06em] leading-[1.3] tracking-[-0.01em] [font-weight:650]">
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mt-[1.35em] mb-[0.55em] text-[1em] leading-[1.3] tracking-[-0.01em] [font-weight:650]">
        {children}
      </h4>
    ),
    ul: ({ children }) => (
      <ul className="m-0 mb-[0.8em] list-disc pl-[1.4em]">{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className="m-0 mb-[0.8em] list-decimal pl-[1.4em]">{children}</ol>
    ),
    li: ({ children }) => (
      <li className="my-[0.25em] marker:text-ink3 [&>p]:m-[0.2em_0]">
        {children}
      </li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-[0.85em] rounded-r-md border-l-2 border-accent-line/65 bg-well/45 py-[0.3em] pl-4 text-ink2">
        {children}
      </blockquote>
    ),
    strong: ({ children }) => (
      <strong className="[font-weight:640]">{children}</strong>
    ),
    hr: () => <hr className="my-[1.25em] border-0 border-t border-line" />,
    table: ({ children }) => (
      <div className="my-[0.8em] overflow-x-auto rounded-[10px] border border-line bg-surface/50 dark:bg-white/[0.015] [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 [&_tr:last-child_td]:border-b-0 [&_tbody_tr:hover]:bg-[color-mix(in_oklab,var(--ink)_2.5%,transparent)]">
        <table className="m-0 w-full border-collapse text-[0.92em]">{children}</table>
      </div>
    ),
    th: ({ children }) => (
      <th className="border-b border-r border-line bg-well/70 px-[11px] py-[7px] text-left font-semibold text-ink">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="border-b border-r border-line px-[11px] py-[7px] text-left">
        {children}
      </td>
    ),
    img: ({ src, alt }) => (
      <img src={src} alt={alt ?? ""} className="max-w-full rounded-[10px]" />
    ),
    input: ({ node: _node, ...props }) => (
      <input {...props} className="mr-[0.45em]" />
    ),
  };
}

const MarkdownBlock = memo(function MarkdownBlock({
  text,
  caret,
}: {
  text: string;
  caret?: boolean;
}) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={mdComponents(Boolean(caret), text)}>
      {text}
    </ReactMarkdown>
  );
});

/**
 * 将流式 Markdown 按顶层块切分，使已完成的块保持引用稳定，仅尾部活跃块随增量更新：
 * - 跟踪围栏代码块（``` / ~~~），避免块内空行拆段；
 * - 遇到松散列表或跨段引用时，根据下一非空行延续特征保持同一块；
 * - 末尾悬挂空行不提前封块，直到后续非空行开始新块才切分。
 */
export function splitMarkdownBlocks(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  const blocks: string[] = [];
  let start = 0;
  let fenceChar = "";
  let fenceLength = 0;
  let blockIsList = false;
  let blockIsQuote = false;

  const isBlank = (line: string) => line.trim().length === 0;
  const isListLine = (line: string) => /^ {0,3}(?:[-+*]|\d+[.)])\s/.test(line);
  const isQuoteLine = (line: string) => /^ {0,3}>/.test(line);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (fenceChar) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLength
      ) {
        fenceChar = "";
        fenceLength = 0;
      }
      i += 1;
      continue;
    }

    const openMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (openMatch) {
      const char = openMatch[1][0];
      const len = openMatch[1].length;
      const rest = line.slice(openMatch[0].length);
      if (char !== "`" || !rest.includes("`")) {
        fenceChar = char;
        fenceLength = len;
        i += 1;
        continue;
      }
    }

    if (isBlank(line)) {
      let nextNonBlank = i + 1;
      while (nextNonBlank < lines.length && isBlank(lines[nextNonBlank])) {
        nextNonBlank += 1;
      }

      if (nextNonBlank >= lines.length) {
        break;
      }

      const nextLine = lines[nextNonBlank];
      const continuesList =
        blockIsList &&
        (/^(?: {2,}|\t)/.test(nextLine) || /^ {0,3}(?:[-+*]|\d)/.test(nextLine));
      const continuesQuote = blockIsQuote && isQuoteLine(nextLine);

      if (continuesList || continuesQuote) {
        i = nextNonBlank;
        continue;
      }

      if (i > start) {
        const chunk = lines.slice(start, i).join("\n");
        if (chunk.trim().length > 0) {
          blocks.push(chunk);
        }
        start = nextNonBlank;
        blockIsList = false;
        blockIsQuote = false;
      } else {
        start = nextNonBlank;
      }
      i = nextNonBlank;
      continue;
    }

    if (i === start) {
      blockIsList = isListLine(line);
      blockIsQuote = isQuoteLine(line);
    } else {
      if (isListLine(line)) blockIsList = true;
      if (isQuoteLine(line)) blockIsQuote = true;
    }
    i += 1;
  }

  const tail = lines.slice(start).join("\n");
  if (tail.trim().length > 0) {
    blocks.push(tail);
  }
  return blocks;
}

function isReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.classList.contains("reduce-motion") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 按屏幕刷新率（VSync）自适应追赶流式输出，抹平引擎分片抖动：
 * - 挂载时以当前长度起步，切回进行中的对话不会重头播放；
 * - 积压越长推进越快（约 75ms 时间常数），同时保证代理对与 Markdown 重复定界符不半截撕裂。
 */
function useSmoothStream(target: string, streaming: boolean): string {
  const reduced = isReducedMotion();
  const [displayedLength, setDisplayedLength] = useState(target.length);
  const displayedRef = useRef(target.length);
  const targetRef = useRef(target);
  const prevTargetRef = useRef(target);
  const rafRef = useRef<number | null>(null);
  const prevFrameRef = useRef(0);

  targetRef.current = target;

  useEffect(() => {
    if (!streaming || reduced) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      prevFrameRef.current = 0;
      displayedRef.current = target.length;
      prevTargetRef.current = target;
      setDisplayedLength(target.length);
      return;
    }

    const prevShown = prevTargetRef.current.slice(0, displayedRef.current);
    prevTargetRef.current = target;

    if (
      target.length < displayedRef.current ||
      !target.startsWith(prevShown)
    ) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      prevFrameRef.current = 0;
      displayedRef.current = target.length;
      setDisplayedLength(target.length);
      return;
    }

    if (target.length === displayedRef.current || rafRef.current !== null) {
      return;
    }

    const stepFrame = (now: number) => {
      const curTarget = targetRef.current;
      const curDisplayed = displayedRef.current;
      if (curDisplayed >= curTarget.length) {
        rafRef.current = null;
        prevFrameRef.current = 0;
        return;
      }

      const dt = prevFrameRef.current
        ? Math.min(48, Math.max(4, now - prevFrameRef.current))
        : 16.67;
      prevFrameRef.current = now;

      const backlog = curTarget.length - curDisplayed;
      const step = Math.max(1, Math.ceil((backlog * dt) / 75));
      let next = Math.min(curTarget.length, curDisplayed + step);

      if (next < curTarget.length) {
        const code = curTarget.charCodeAt(next - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          next += 1;
        }
      }

      if (next < curTarget.length) {
        const prevCh = curTarget[next - 1];
        if (
          prevCh === "*" ||
          prevCh === "_" ||
          prevCh === "`" ||
          prevCh === "~"
        ) {
          while (next < curTarget.length && curTarget[next] === prevCh) {
            next += 1;
          }
        }
      }

      displayedRef.current = next;
      setDisplayedLength(next);

      if (next < curTarget.length) {
        rafRef.current = window.requestAnimationFrame(stepFrame);
      } else {
        rafRef.current = null;
        prevFrameRef.current = 0;
      }
    };

    rafRef.current = window.requestAnimationFrame(stepFrame);
  }, [target, reduced, streaming]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  if (!streaming || reduced) return target;
  return displayedLength >= target.length ? target : target.slice(0, displayedLength);
}

// 会话来回切换时同一段正文会被重新解析。React 元素是不可变描述，
// 按正文缓存渲染结果可以把切回旧会话的 Markdown 解析成本降到零。
// 条数与字符数双上限：几十条长文或几百条短文都不至于把整棵元素树
// 一直留在 WebView 堆里。
const markdownCache = new Map<string, ReactNode>();
const MARKDOWN_CACHE_LIMIT = 80;
const MARKDOWN_CACHE_CHARS = 240_000;
let markdownCacheChars = 0;

function renderMarkdown(text: string): ReactNode {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={mdComponents(false)}>
      {text}
    </ReactMarkdown>
  );
}

/// 历史长正文按块渲染的下限。流式正文本来就按块渲染，完成的瞬间只要外层组件不变，
/// 块列表与文本都能原样复用；这条下限只决定从未流式过的长消息是否也拆块。
const BLOCK_RENDER_MIN_CHARS = 8_000;

/// 引用式链接定义与脚注定义依赖整篇文档的上下文：按块解析会把定义留在自己那一块，
/// 落到结果上就是链接/脚注不再解析。这类正文一律整段解析（它们也极少出现在长回答里）。
const DOCUMENT_CONTEXT = /(^|\n) {0,3}\[[^\]]+\]:/;

/**
 * 流式与已完成消息共用同一棵块树。流式结束只把末块的 caret 撤掉，
 * `MarkdownBlock` 的 text 与 key 都没变，memo 命中、DOM 原地复用，
 * 不再整段重解析。
 */
function MarkdownBlocks({
  text,
  streaming,
  onRender,
}: {
  text: string;
  streaming: boolean;
  onRender?: () => void;
}) {
  const visibleText = useSmoothStream(text, streaming);
  const blocks = useMemo(() => splitMarkdownBlocks(visibleText), [visibleText]);

  useLayoutEffect(() => {
    if (streaming) onRender?.();
  }, [visibleText, streaming, onRender]);

  return (
    <div className={MD_WRAPPER}>
      {blocks.map((block, index) => (
        <MarkdownBlock
          key={index}
          text={block}
          caret={streaming && index === blocks.length - 1}
        />
      ))}
    </div>
  );
}

export const MarkdownView = memo(function MarkdownView({
  text,
  streaming = false,
  onRender,
}: {
  text: string;
  streaming?: boolean;
  onRender?: () => void;
}) {
  // 一旦在流式态挂载过，完成后继续留在块渲染路径上，确保 React 复用同一棵树；
  // 只有引用式定义这种依赖整篇上下文的正文才回退到整段渲染。
  const streamedRef = useRef(streaming);
  if (streaming) streamedRef.current = true;
  const documentContext = DOCUMENT_CONTEXT.test(text);

  if (streaming || (streamedRef.current && !documentContext)) {
    return (
      <MarkdownBlocks text={text} streaming={streaming} onRender={onRender} />
    );
  }

  if (text.length >= BLOCK_RENDER_MIN_CHARS && !documentContext) {
    return <MarkdownBlocks text={text} streaming={false} />;
  }

  let body = markdownCache.get(text);
  if (body === undefined) {
    body = renderMarkdown(text);
    markdownCache.set(text, body);
    markdownCacheChars += text.length;
    while (
      markdownCache.size > MARKDOWN_CACHE_LIMIT ||
      markdownCacheChars > MARKDOWN_CACHE_CHARS
    ) {
      const oldest = markdownCache.keys().next().value;
      if (oldest === undefined) break;
      markdownCache.delete(oldest);
      markdownCacheChars -= oldest.length;
    }
  }
  return <div className={MD_WRAPPER}>{body}</div>;
});
