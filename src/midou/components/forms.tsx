// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { AnimatePresence, motion } from "motion/react";

import { Icon, type IconName } from "../icon";
import { useClickOutside, useOverlayEscape } from "../hooks";
import { springs } from "../motion";
import { cx } from "../utils";
import { Popover } from "./overlays";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, error, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={error || rest["aria-invalid"]}
      className={cx(
        "h-[34px] w-full rounded-[9px] border bg-well px-3 text-[13px] text-ink shadow-[var(--shadow-inset)] transition-[border-color,box-shadow,background-color] duration-150 dark:bg-black/30",
        "placeholder:text-ink3 focus:bg-surface focus:outline-none focus:ring-[3px] dark:focus:bg-raised/70",
        error
          ? "border-bad/60 focus:border-bad focus:ring-bad/20"
          : "border-line-strong/75 hover:border-line-strong focus:border-accent-fill focus:ring-accent-ring",
        className,
      )}
      {...rest}
    />
  );
});

export const SearchInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "size"> & {
    value: string;
    onChange: (value: string) => void;
    size?: "sm" | "md";
    containerClassName?: string;
    clearLabel?: string;
  }
>(function SearchInput(
  {
    value,
    onChange,
    size = "md",
    containerClassName,
    className,
    placeholder,
    clearLabel = "Clear search",
    ...rest
  },
  ref,
) {
  return (
    <div className={cx("group/search relative", containerClassName)}>
      <Icon
        name="search"
        size={size === "sm" ? 13 : 14}
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink3 transition-colors duration-150 group-focus-within/search:text-accent"
      />
      <Input
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? "Search…"}
        className={cx(
          // Input 基类写死 h-[34px]/rounded-[9px]，没有 tailwind-merge 时 sm 档需 important。
          size === "sm" ? "!h-[30px] !rounded-[8px] pl-8 text-[12px]" : "h-[34px] pl-8.5",
          value ? "pr-7" : "pr-3",
          className,
        )}
        {...rest}
      />
      <AnimatePresence initial={false}>
        {value ? (
          <motion.button
            key="clear"
            type="button"
            initial={{ opacity: 0, scale: 0.65 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.65 }}
            whileTap={{ scale: 0.85 }}
            transition={springs.snappy}
            onClick={() => onChange("")}
            aria-label={clearLabel}
            className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ink3 transition-colors hover:bg-well hover:text-ink"
          >
            <Icon name="close" size={11} />
          </motion.button>
        ) : null}
      </AnimatePresence>
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

export function Textarea({ className, error, ...rest }: TextareaProps) {
  return (
    <textarea
      aria-invalid={error || rest["aria-invalid"]}
      className={cx(
        "w-full resize-none rounded-[10px] border bg-well px-3 py-2.5 text-[13px] leading-5 text-ink shadow-[var(--shadow-inset)] transition-[border-color,box-shadow,background-color] duration-150 dark:bg-black/30",
        "placeholder:text-ink3 focus:bg-surface focus:outline-none focus:ring-[3px] dark:focus:bg-raised/70",
        error
          ? "border-bad/60 focus:border-bad focus:ring-bad/20"
          : "border-line-strong/75 hover:border-line-strong focus:border-accent-fill focus:ring-accent-ring",
        className,
      )}
      {...rest}
    />
  );
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  icon,
  placeholder,
  size = "md",
  className,
  menuWidth,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; disabled?: boolean }>;
  onChange: (value: T) => void;
  icon?: IconName;
  placeholder?: string;
  size?: "sm" | "md";
  className?: string;
  menuWidth?: number | string;
}) {
  const [open, setOpen] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const listId = useId();
  const close = useCallback(() => {
    setOpen(false);
    setHoveredIdx(null);
  }, []);
  const ref = useClickOutside<HTMLDivElement>(close);
  useOverlayEscape(open, close);

  const selectedIndex = options.findIndex((item) => item.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (open) {
      setHoveredIdx(selectedIndex >= 0 ? selectedIndex : null);
    }
  }, [open, selectedIndex]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const dir = event.key === "ArrowDown" ? 1 : -1;
      let next = hoveredIdx ?? selectedIndex;
      for (let i = 0; i < options.length; i += 1) {
        next = (next + dir + options.length) % options.length;
        if (!options[next].disabled) {
          setHoveredIdx(next);
          break;
        }
      }
    } else if (event.key === "Enter" || event.key === " ") {
      if (hoveredIdx !== null && options[hoveredIdx] && !options[hoveredIdx].disabled) {
        event.preventDefault();
        onChange(options[hoveredIdx].value);
        close();
      }
    }
  };

  return (
    <div className={cx("relative inline-block", className)} ref={ref}>
      <motion.button
        type="button"
        whileTap={{ scale: 0.985 }}
        transition={springs.tactile}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={cx(
          "inline-flex w-full cursor-pointer items-center justify-between gap-2 border bg-surface text-left text-ink shadow-[var(--shadow-control)] transition-[border-color,box-shadow,background-color] duration-150 outline-none hover:border-line-strong hover:bg-well/40 focus-visible:ring-[3px] focus-visible:ring-accent-ring dark:bg-white/[0.04] dark:hover:bg-white/[0.07]",
          size === "sm"
            ? "h-[30px] rounded-[8px] px-2.5 text-[12px]"
            : "h-[34px] rounded-[9px] px-3 text-[13px]",
          open ? "border-accent-line ring-[3px] ring-accent-ring" : "border-line-strong/75",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {icon ? (
            <Icon
              name={icon}
              size={size === "sm" ? 12.5 : 13.5}
              className={cx("shrink-0 transition-colors", open ? "text-accent" : "text-ink3")}
            />
          ) : null}
          <span className={cx("truncate", selected ? "text-ink" : "text-ink3")}>
            {selected ? selected.label : placeholder ?? "Select…"}
          </span>
        </span>
        <motion.span
          animate={{ rotate: open ? 180 : 0 }}
          transition={springs.snappy}
          className="inline-flex shrink-0 text-ink3"
        >
          <Icon name="chevronDown" size={11} />
        </motion.span>
      </motion.button>
      <Popover
        open={open}
        className="absolute left-0 top-[calc(100%+6px)] z-40 min-w-full origin-top-left"
      >
        <div
          role="listbox"
          className="max-h-[240px] overflow-y-auto"
          style={menuWidth ? { width: menuWidth } : undefined}
          onMouseLeave={() => setHoveredIdx(selectedIndex >= 0 ? selectedIndex : null)}
        >
          {options.map((option, idx) => {
            const active = option.value === value;
            const highlighted = hoveredIdx === idx && !option.disabled;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                disabled={option.disabled}
                onMouseEnter={() => !option.disabled && setHoveredIdx(idx)}
                onClick={() => {
                  onChange(option.value);
                  close();
                }}
                className={cx(
                  "relative flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[12px] transition-colors duration-100",
                  option.disabled
                    ? "cursor-not-allowed text-ink3/45"
                    : active
                      ? "font-medium text-ink"
                      : "text-ink2 hover:text-ink",
                )}
              >
                {highlighted ? (
                  <motion.span
                    layoutId={`${listId}-highlight`}
                    transition={springs.smooth}
                    aria-hidden="true"
                    className={cx(
                      "pointer-events-none absolute inset-0 rounded-[7px]",
                      active
                        ? "bg-accent-soft"
                        : "bg-[color-mix(in_oklab,var(--ink)_6.5%,transparent)]",
                    )}
                  />
                ) : active ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[7px] bg-accent-soft"
                  />
                ) : null}
                <span className="relative z-10 min-w-0 flex-1 truncate">{option.label}</span>
                {active ? (
                  <motion.span
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={springs.bouncy}
                    className="relative z-10 inline-flex shrink-0 text-accent"
                  >
                    <Icon name="check" size={12} strokeWidth={2.2} />
                  </motion.span>
                ) : null}
              </button>
            );
          })}
        </div>
      </Popover>
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 0.01,
  onChange,
  label,
  className,
  showValue,
  formatValue,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  label?: string;
  className?: string;
  /** 拖动或悬停时在滑块上方浮现当前读数胶囊。 */
  showValue?: boolean;
  formatValue?: (value: number) => string;
}) {
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const span = max - min || 1;
  const pct = Math.min(100, Math.max(0, ((value - min) / span) * 100));
  const formatted = formatValue ? formatValue(value) : value.toFixed(step >= 1 ? 0 : 2);

  return (
    <div
      className={cx("group relative flex h-6 w-full items-center", className)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <AnimatePresence>
        {showValue && (dragging || hovered) ? (
          <motion.span
            initial={{ opacity: 0, y: 4, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 3, scale: 0.9 }}
            transition={springs.snappy}
            className="num pointer-events-none absolute -top-7 z-20 -translate-x-1/2 rounded-[6px] border border-line-strong bg-raised px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-ink shadow-[var(--shadow-control)]"
            style={{ left: `clamp(14px, ${pct}%, calc(100% - 14px))` }}
          >
            {formatted}
          </motion.span>
        ) : null}
      </AnimatePresence>
      <div className="relative h-[5px] w-full overflow-hidden rounded-full bg-well shadow-[var(--shadow-inset)]">
        <div
          className="h-full rounded-full bg-accent-fill transition-[width] duration-75"
          style={{ width: `${pct}%` }}
        />
      </div>
      <motion.div
        aria-hidden="true"
        animate={{
          scale: dragging ? 1.24 : hovered ? 1.12 : 1,
          boxShadow: dragging
            ? "0 0 0 5px var(--accent-soft), 0 2px 6px rgba(0,0,0,0.22)"
            : hovered
              ? "0 0 0 3px var(--accent-soft), 0 1px 4px rgba(0,0,0,0.2)"
              : "0 1px 3px rgba(0,0,0,0.22)",
        }}
        transition={springs.snappy}
        className="pointer-events-none absolute top-1/2 h-[15px] w-[15px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/10 bg-white dark:border-white/20"
        style={{ left: `clamp(7.5px, ${pct}%, calc(100% - 7.5px))` }}
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onPointerDown={() => setDragging(true)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onBlur={() => setDragging(false)}
        onChange={(event) => onChange(Number(event.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onPointerDown={() => !disabled && setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full border p-[2px] transition-[background-color,border-color,box-shadow] duration-200 outline-none",
        "focus-visible:ring-[3px] focus-visible:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-40",
        checked
          ? "justify-end border-transparent bg-accent-fill shadow-[0_0_0_2px_var(--accent-soft),inset_0_1px_1px_rgba(255,255,255,0.25)]"
          : "justify-start border-line-strong/80 bg-[color-mix(in_oklab,var(--ink3)_28%,transparent)] shadow-[var(--shadow-inset)]",
      )}
    >
      <motion.span
        layout
        transition={springs.snappy}
        animate={{
          width: pressed ? 20 : 16,
        }}
        className="block h-[16px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.24),0_0_0_0.5px_rgba(0,0,0,0.06)]"
      />
    </button>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cx(
        "inline-flex items-center gap-2 text-[12.5px] text-ink2 transition-colors select-none",
        disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:text-ink",
      )}
    >
      <motion.span
        whileTap={disabled ? undefined : { scale: 0.88 }}
        transition={springs.tactile}
        className={cx(
          "flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5.5px] border transition-[background-color,border-color,box-shadow] duration-150",
          checked
            ? "border-transparent bg-accent-fill text-on-accent-fill shadow-[0_1px_2px_rgba(0,0,0,0.14),0_0_0_2px_var(--accent-soft)]"
            : "border-line-strong bg-surface shadow-[var(--shadow-inset)]",
        )}
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <motion.path
            d="M2.2 6.3 4.8 8.9 9.8 3.2"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{
              pathLength: checked ? 1 : 0,
              opacity: checked ? 1 : 0,
            }}
            transition={{
              pathLength: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
              opacity: { duration: 0.1 },
            }}
          />
        </svg>
      </motion.span>
      <input
        id={id}
        type="checkbox"
        disabled={disabled}
        className="sr-only"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = "md",
  variant = "surface",
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; icon?: IconName; disabled?: boolean }>;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
  variant?: "surface" | "accent";
}) {
  const segId = useId();
  return (
    <div
      role="tablist"
      className={cx(
        "tactile-trough relative inline-flex items-center gap-0.5 rounded-[11px] p-[3px]",
        className,
      )}
    >
      {options.map((option) => {
        const active = value === option.value;
        return (
          <motion.button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            whileTap={option.disabled ? undefined : { scale: 0.96 }}
            transition={springs.tactile}
            onClick={() => onChange(option.value)}
            disabled={option.disabled}
            className={cx(
              "relative inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
              size === "sm" ? "h-[24px] px-2.5 text-[11.5px]" : "h-[28px] px-3 text-[12.5px]",
              active
                ? variant === "accent"
                  ? "text-on-accent"
                  : "text-ink"
                : "text-ink2 hover:text-ink",
              option.disabled && "cursor-not-allowed opacity-40 hover:text-ink2",
            )}
          >
            {active ? (
              <motion.span
                layoutId={`${segId}-pill`}
                transition={springs.smooth}
                aria-hidden="true"
                className={cx(
                  "pointer-events-none absolute inset-0 rounded-[8px]",
                  variant === "accent" ? "btn-primary" : "tactile-keycap",
                )}
              />
            ) : null}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {option.icon ? <Icon name={option.icon} size={12.5} /> : null}
              {option.label}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] font-medium text-ink2">{label}</span>
        {hint ? <span className="text-[11px] text-ink3">{hint}</span> : null}
      </span>
      {children}
      <AnimatePresence initial={false}>
        {error ? (
          <motion.span
            initial={{ opacity: 0, height: 0, y: -2 }}
            animate={{ opacity: 1, height: "auto", y: 0 }}
            exit={{ opacity: 0, height: 0, y: -2 }}
            transition={springs.snappy}
            className="mt-1 block overflow-hidden text-[11px] font-medium text-bad"
          >
            {error}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </label>
  );
}
