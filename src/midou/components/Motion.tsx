// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
  type HTMLMotionProps,
} from "motion/react";

import { Icon, type IconName } from "../icon";
import {
  easings,
  omitMotionConflicts,
  springs,
  useReducedMotionPreference,
} from "../motion";
import { cx } from "../utils";
import type { Tone } from "./display";

export type SpringPreset = keyof typeof springs;

/* ——— 1. Reveal：光学浮现入场 ——— */

export type RevealDirection = "up" | "down" | "left" | "right" | "none";

export function Reveal({
  direction = "up",
  distance = 12,
  delay = 0,
  blur = true,
  spring = "gentle",
  className,
  children,
}: {
  direction?: RevealDirection;
  distance?: number;
  delay?: number;
  blur?: boolean;
  spring?: SpringPreset;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotionPreference();
  const offset =
    direction === "up"
      ? { x: 0, y: distance }
      : direction === "down"
        ? { x: 0, y: -distance }
        : direction === "left"
          ? { x: distance, y: 0 }
          : direction === "right"
            ? { x: -distance, y: 0 }
            : { x: 0, y: 0 };

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{
        opacity: 0,
        x: offset.x,
        y: offset.y,
        filter: blur ? "blur(6px)" : "blur(0px)",
      }}
      animate={{
        opacity: 1,
        x: 0,
        y: 0,
        filter: "blur(0px)",
      }}
      transition={{
        ...springs[spring],
        delay,
        opacity: { duration: 0.28, delay, ease: easings.out },
        filter: { duration: 0.34, delay, ease: easings.out },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ——— 2. StaggerList / StaggerItem：错峰编排与布局重排 ——— */

export function StaggerList({
  stagger = 0.05,
  delay = 0,
  className,
  children,
}: {
  stagger?: number;
  delay?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: stagger,
            delayChildren: delay,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      layout
      variants={{
        hidden: { opacity: 0, y: 10, scale: 0.975 },
        visible: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: springs.gentle,
        },
      }}
      initial={{ opacity: 0, y: 10, scale: 0.975 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        scale: 0.95,
        y: -6,
        transition: { duration: 0.16, ease: easings.exit },
      }}
      transition={{
        layout: springs.smooth,
        ...springs.gentle,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ——— 3. AnimatedNumber：零重渲染弹簧数字滚动 ——— */

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  format,
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotionPreference();
  const ref = useRef<HTMLSpanElement | null>(null);
  const motionVal = useMotionValue(value);
  const springVal = useSpring(motionVal, {
    stiffness: 180,
    damping: 26,
    mass: 0.9,
  });

  const renderVal = (n: number) => {
    if (format) return `${prefix}${format(n)}${suffix}`;
    return `${prefix}${n.toFixed(decimals)}${suffix}`;
  };

  useEffect(() => {
    if (reduced) {
      motionVal.jump(value);
      if (ref.current) ref.current.textContent = renderVal(value);
      return;
    }
    motionVal.set(value);
  }, [value, reduced, motionVal]);

  useEffect(() => {
    const unsubscribe = springVal.on("change", (latest) => {
      if (ref.current) {
        ref.current.textContent = renderVal(latest);
      }
    });
    return () => unsubscribe();
  }, [springVal, decimals, prefix, suffix, format]);

  return (
    <span ref={ref} className={cx("num", className)}>
      {renderVal(value)}
    </span>
  );
}

/* ——— 4. SpotlightCard：光标聚光 + 可选 3D 微倾卡 ——— */

const spotlightPadding: Record<"none" | "sm" | "md" | "lg", string> = {
  none: "",
  sm: "p-3.5",
  md: "p-5",
  lg: "p-6",
};

export interface SpotlightCardProps extends HTMLAttributes<HTMLDivElement> {
  radius?: number;
  tilt?: boolean;
  padding?: "none" | "sm" | "md" | "lg";
}

export function SpotlightCard({
  radius = 260,
  tilt = false,
  padding = "md",
  className,
  children,
  ...rest
}: SpotlightCardProps) {
  const reduced = useReducedMotionPreference();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const glowOpacity = useMotionValue(0);

  const rotateXRaw = useMotionValue(0);
  const rotateYRaw = useMotionValue(0);
  const rotateX = useSpring(rotateXRaw, { stiffness: 320, damping: 28 });
  const rotateY = useSpring(rotateYRaw, { stiffness: 320, damping: 28 });

  const spotlightBg = useMotionTemplate`radial-gradient(${radius}px circle at ${mouseX}px ${mouseY}px, color-mix(in oklab, var(--accent-fill) 18%, transparent), transparent 72%)`;
  const borderGlowBg = useMotionTemplate`radial-gradient(${Math.round(radius * 0.72)}px circle at ${mouseX}px ${mouseY}px, var(--accent-line), transparent 70%)`;

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el || reduced) return;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    mouseX.set(x);
    mouseY.set(y);
    glowOpacity.set(1);

    if (tilt) {
      const px = (x / (rect.width || 1) - 0.5) * 2;
      const py = (y / (rect.height || 1) - 0.5) * 2;
      rotateYRaw.set(px * 4.5);
      rotateXRaw.set(-py * 4.5);
    }
  };

  const handlePointerLeave = () => {
    glowOpacity.set(0);
    rotateXRaw.set(0);
    rotateYRaw.set(0);
  };

  const safeProps = omitMotionConflicts(rest as Record<string, unknown>);

  return (
    <motion.div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={
        tilt && !reduced
          ? {
              rotateX,
              rotateY,
              transformPerspective: 820,
              transformStyle: "preserve-3d",
            }
          : undefined
      }
      className={cx(
        "surface-card relative overflow-hidden rounded-[var(--radius-card)] transition-colors duration-200",
        spotlightPadding[padding],
        className,
      )}
      {...(safeProps as HTMLMotionProps<"div">)}
    >
      {!reduced ? (
        <>
          <motion.span
            aria-hidden="true"
            style={{ background: spotlightBg, opacity: glowOpacity }}
            className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          />
          <motion.span
            aria-hidden="true"
            style={{
              background: borderGlowBg,
              opacity: glowOpacity,
              mask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
              maskComposite: "exclude",
              WebkitMask:
                "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
              WebkitMaskComposite: "xor",
              padding: 1,
            }}
            className="pointer-events-none absolute inset-0 rounded-[var(--radius-card)] transition-opacity duration-300"
          />
        </>
      ) : null}
      {/* vendor 本地改动：包装层作为 flex 项持有 z 层级而不再 position，
          children 的 flex/尺寸类与绝对定位基准回到卡片外层（见 README）。 */}
      <div className="z-10 flex min-h-0 flex-1 flex-col">{children}</div>
    </motion.div>
  );
}

/* ——— 5. Magnetic：磁吸微交互容器 ——— */

export function Magnetic({
  strength = 0.26,
  maxOffset = 8,
  disabled,
  className,
  children,
}: {
  strength?: number;
  maxOffset?: number;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotionPreference();
  const ref = useRef<HTMLDivElement | null>(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, springs.tactile);
  const y = useSpring(rawY, springs.tactile);

  const clamp = (v: number) => Math.max(-maxOffset, Math.min(maxOffset, v));

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || reduced) return;
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    rawX.set(clamp(dx * strength));
    rawY.set(clamp(dy * strength));
  };

  const onPointerLeave = () => {
    rawX.set(0);
    rawY.set(0);
  };

  return (
    <motion.div
      ref={ref}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={{ x, y }}
      className={cx("inline-flex", className)}
    >
      {children}
    </motion.div>
  );
}

/* ——— 6. MorphPill：灵动岛式状态变形胶囊 ——— */

const morphToneClasses: Record<Tone, string> = {
  neutral: "bg-well text-ink2 border-line",
  accent: "bg-accent-soft text-accent border-accent-line/75",
  good:
    "bg-[color-mix(in_oklab,var(--good)_12%,transparent)] text-good border-[color-mix(in_oklab,var(--good)_28%,transparent)]",
  bad:
    "bg-[color-mix(in_oklab,var(--bad)_11%,transparent)] text-bad border-[color-mix(in_oklab,var(--bad)_28%,transparent)]",
  warn:
    "bg-[color-mix(in_oklab,var(--warn)_13%,transparent)] text-warn border-[color-mix(in_oklab,var(--warn)_28%,transparent)]",
  info:
    "bg-[color-mix(in_oklab,var(--info)_11%,transparent)] text-info border-[color-mix(in_oklab,var(--info)_28%,transparent)]",
};

export function MorphPill({
  stateKey,
  label,
  meta,
  icon,
  leading,
  tone = "neutral",
  className,
}: {
  stateKey: string;
  label: ReactNode;
  meta?: ReactNode;
  icon?: IconName;
  leading?: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <motion.div
      layout
      transition={springs.smooth}
      className={cx(
        "inline-flex h-[32px] items-center gap-2 overflow-hidden rounded-full border px-3 text-[12px] font-medium whitespace-nowrap shadow-[var(--shadow-control)] transition-colors duration-200",
        morphToneClasses[tone],
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={stateKey}
          layout
          initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
          transition={springs.snappy}
          className="inline-flex items-center gap-2"
        >
          {leading ?? (icon ? <Icon name={icon} size={14} /> : null)}
          <span>{label}</span>
          {meta ? (
            <span className="num border-l border-current/20 pl-2 font-mono text-[11px] opacity-85">
              {meta}
            </span>
          ) : null}
        </motion.span>
      </AnimatePresence>
    </motion.div>
  );
}

/* ——— 7. GlowFrame：流光描边呼吸容器（兼容 Safari 15 / WKWebView） ——— */

export function GlowFrame({
  active = true,
  radius = 14,
  className,
  innerClassName,
  children,
}: {
  active?: boolean;
  radius?: number;
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  const innerRadius = Math.max(0, radius - 1.5);

  return (
    <div
      className={cx("relative overflow-hidden p-[1.5px]", className)}
      style={{ borderRadius: radius }}
    >
      {/* 静态底边框 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-line-strong/75"
        style={{ borderRadius: radius }}
      />
      {/* 旋转主题色流光束 */}
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ opacity: active ? 1 : 0 }}
        transition={{ duration: 0.35, ease: easings.smooth }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
        style={{ borderRadius: radius }}
      >
        <span
          className="animate-beam-spin block aspect-square w-[220%] shrink-0"
          style={{
            background:
              "conic-gradient(from 0deg, transparent 0deg, transparent 220deg, var(--accent-line) 275deg, var(--accent-fill) 315deg, transparent 360deg)",
          }}
        />
      </motion.span>
      {/* 内层实体表面 */}
      <div
        className={cx("relative z-10 bg-surface", innerClassName)}
        style={{ borderRadius: innerRadius }}
      >
        {children}
      </div>
    </div>
  );
}

/* ——— 8. StreamingText：AI 流式文字渐显动画 ——— */

function tokenizeStreamText(text: string): string[] {
  // CJK 逐字，拉丁词与空白保持整体，让中英混排流式输出更自然。
  return text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[A-Za-z0-9_'-]+|\s+|./g) ?? [];
}

export function StreamingText({
  text,
  active = true,
  speedMs = 26,
  blur = true,
  className,
}: {
  text: string;
  active?: boolean;
  speedMs?: number;
  blur?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotionPreference();
  const tokens = useMemo(() => tokenizeStreamText(text), [text]);
  const [count, setCount] = useState<number>(() =>
    reduced || !active ? tokens.length : 0,
  );

  useEffect(() => {
    if (reduced || !active) {
      setCount(tokens.length);
      return;
    }
    setCount(0);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 1;
      setCount(idx);
      if (idx >= tokens.length) {
        window.clearInterval(timer);
      }
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [tokens, active, speedMs, reduced]);

  if (reduced || !active) {
    return <p className={cx("m-0", className)}>{text}</p>;
  }

  return (
    <p className={cx("m-0", className)}>
      {tokens.slice(0, count).map((token, idx) => (
        <motion.span
          key={`${idx}-${token}`}
          initial={{
            opacity: 0,
            filter: blur ? "blur(3px)" : "blur(0px)",
          }}
          animate={{ opacity: 1, filter: "blur(0px)" }}
          transition={{ duration: 0.22, ease: easings.out }}
        >
          {token}
        </motion.span>
      ))}
      {count < tokens.length ? (
        <motion.span
          aria-hidden="true"
          animate={{ opacity: [1, 0.2, 1] }}
          transition={{ duration: 0.8, repeat: Infinity, ease: "easeInOut" }}
          className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] rounded-full bg-accent-fill align-baseline"
        />
      ) : null}
    </p>
  );
}
