// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ComponentType, SVGProps } from "react";
import {
  ArrowCounterClockwiseIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  ArrowUpIcon,
  ArrowsClockwiseIcon,
  ArrowsLeftRightIcon,
  BookOpenTextIcon,
  BrainIcon,
  CameraIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  ChatCircleDotsIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleDashedIcon,
  CircuitryIcon,
  ClockIcon,
  CodeIcon,
  CommandIcon,
  CopyIcon,
  CpuIcon,
  CubeIcon,
  DatabaseIcon,
  DotsThreeIcon,
  DotsThreeVerticalIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FileTextIcon,
  FilmStripIcon,
  FolderIcon,
  FunnelSimpleIcon,
  GaugeIcon,
  GearSixIcon,
  GraphicsCardIcon,
  GlobeIcon,
  HeartIcon,
  ImageIcon,
  InfoIcon,
  KeyIcon,
  LightningIcon,
  LinkIcon,
  ListBulletsIcon,
  LockIcon,
  MagnifyingGlassIcon,
  MemoryIcon,
  MicrophoneIcon,
  MoonIcon,
  NotePencilIcon,
  PaletteIcon,
  PaperclipIcon,
  PaperPlaneTiltIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  PowerIcon,
  PulseIcon,
  PushPinIcon,
  ShieldCheckIcon,
  SidebarSimpleIcon,
  SlidersHorizontalIcon,
  SparkleIcon,
  SpeakerHighIcon,
  SquaresFourIcon,
  StackIcon,
  StarFourIcon,
  StopIcon,
  SunIcon,
  TerminalWindowIcon,
  ThermometerIcon,
  TrashIcon,
  WarningCircleIcon,
  WarningIcon,
  WaveformIcon,
  WrenchIcon,
  XIcon,
  type IconProps as PhosphorIconProps,
} from "@phosphor-icons/react";

import { useTheme, type IconWeight } from "./theme";

export type { IconWeight };

export type IconName =
  | "overview"
  | "chat"
  | "models"
  | "engines"
  | "logs"
  | "settings"
  | "search"
  | "plus"
  | "close"
  | "chevronDown"
  | "chevronRight"
  | "chevronLeft"
  | "arrowUp"
  | "arrowDown"
  | "arrowLeft"
  | "play"
  | "speaker"
  | "stop"
  | "power"
  | "refresh"
  | "copy"
  | "check"
  | "warning"
  | "info"
  | "trash"
  | "pin"
  | "download"
  | "pause"
  | "folder"
  | "external"
  | "more"
  | "send"
  | "image"
  | "clock"
  | "bolt"
  | "shield"
  | "tool"
  | "eye"
  | "link"
  | "spark"
  | "compose"
  | "film"
  | "chip"
  | "gpu"
  | "globe"
  | "terminal"
  | "book"
  | "sliders"
  | "restore"
  | "thermometer"
  | "transfer"
  | "pulse"
  | "circleDashed"
  | "dots"
  | "filter"
  | "slash"
  | "heart"
  | "sun"
  | "moon"
  | "palette"
  | "cpu"
  | "layers"
  | "command"
  | "sidebar"
  | "checkCircle"
  | "alertCircle"
  | "sparkles"
  | "brain"
  | "database"
  | "gauge"
  | "microphone"
  | "waveform"
  | "code"
  | "key"
  | "lock"
  | "paperclip"
  | "fileText"
  | "camera";

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: IconName;
  size?: number;
  /** 图标视觉字重，默认读取 MidouProvider 的 iconWeight（"duotone"）。 */
  weight?: IconWeight;
  /** 向下兼容：未显式传入 weight 时，>= 2.1 自动映射为 "bold"。 */
  strokeWidth?: number;
}

/**
 * Phosphor 未内置带边框的斜杠命令键图标，这里按 Phosphor 256×256
 * 光学网格与 6 种字重几何规范定制一枚，确保风格与整套图标完全统一。
 */
function SlashKeyIcon({
  size = 16,
  weight = "duotone",
  className,
  ...rest
}: PhosphorIconProps) {
  const sw =
    weight === "bold"
      ? 24
      : weight === "light"
        ? 12
        : weight === "thin"
          ? 8
          : 16;

  if (weight === "fill") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 256 256"
        fill="currentColor"
        className={className}
        {...rest}
      >
        <path d="M208,32H48A24,24,0,0,0,24,56V200a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V56A24,24,0,0,0,208,32ZM158.6,84.4l-48,96a8,8,0,0,1-14.3-7.2l48-96a8,8,0,0,1,14.3,7.2Z" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      className={className}
      {...rest}
    >
      {weight === "duotone" ? (
        <rect
          x="36"
          y="40"
          width="184"
          height="176"
          rx="20"
          fill="currentColor"
          opacity="0.2"
        />
      ) : null}
      <rect
        x="36"
        y="40"
        width="184"
        height="176"
        rx="20"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M152 80 104 176"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
      />
    </svg>
  );
}

const iconMap: Record<IconName, ComponentType<PhosphorIconProps>> = {
  overview: SquaresFourIcon,
  chat: ChatCircleDotsIcon,
  models: CubeIcon,
  engines: CircuitryIcon,
  logs: ListBulletsIcon,
  settings: GearSixIcon,
  search: MagnifyingGlassIcon,
  plus: PlusIcon,
  close: XIcon,
  chevronDown: CaretDownIcon,
  chevronRight: CaretRightIcon,
  chevronLeft: CaretLeftIcon,
  arrowUp: ArrowUpIcon,
  arrowDown: ArrowDownIcon,
  arrowLeft: ArrowLeftIcon,
  play: PlayIcon,
  speaker: SpeakerHighIcon,
  stop: StopIcon,
  power: PowerIcon,
  refresh: ArrowsClockwiseIcon,
  copy: CopyIcon,
  check: CheckIcon,
  warning: WarningIcon,
  info: InfoIcon,
  trash: TrashIcon,
  pin: PushPinIcon,
  download: DownloadSimpleIcon,
  pause: PauseIcon,
  folder: FolderIcon,
  external: ArrowSquareOutIcon,
  more: DotsThreeIcon,
  send: PaperPlaneTiltIcon,
  image: ImageIcon,
  clock: ClockIcon,
  bolt: LightningIcon,
  shield: ShieldCheckIcon,
  tool: WrenchIcon,
  eye: EyeIcon,
  link: LinkIcon,
  spark: StarFourIcon,
  compose: NotePencilIcon,
  film: FilmStripIcon,
  chip: MemoryIcon,
  gpu: GraphicsCardIcon,
  globe: GlobeIcon,
  terminal: TerminalWindowIcon,
  book: BookOpenTextIcon,
  sliders: SlidersHorizontalIcon,
  restore: ArrowCounterClockwiseIcon,
  thermometer: ThermometerIcon,
  transfer: ArrowsLeftRightIcon,
  pulse: PulseIcon,
  circleDashed: CircleDashedIcon,
  dots: DotsThreeVerticalIcon,
  filter: FunnelSimpleIcon,
  slash: SlashKeyIcon,
  heart: HeartIcon,
  sun: SunIcon,
  moon: MoonIcon,
  palette: PaletteIcon,
  cpu: CpuIcon,
  layers: StackIcon,
  command: CommandIcon,
  sidebar: SidebarSimpleIcon,
  checkCircle: CheckCircleIcon,
  alertCircle: WarningCircleIcon,
  sparkles: SparkleIcon,
  brain: BrainIcon,
  database: DatabaseIcon,
  gauge: GaugeIcon,
  microphone: MicrophoneIcon,
  waveform: WaveformIcon,
  code: CodeIcon,
  key: KeyIcon,
  lock: LockIcon,
  paperclip: PaperclipIcon,
  fileText: FileTextIcon,
  camera: CameraIcon,
};

// Phosphor 的 duotone 样式会给 +、×、✓、箭头等极简线条图标垫上一块半透明灰底，
// 看起来像脏色块；在全局 duotone 模式下自动回落为干净的 regular 线条。
const CLEAN_STROKE_ICONS: ReadonlySet<IconName> = new Set<IconName>([
  "plus",
  "close",
  "check",
  "chevronDown",
  "chevronRight",
  "chevronLeft",
  "arrowUp",
  "arrowDown",
  "arrowLeft",
  "more",
  "dots",
  "filter",
  "transfer",
  "refresh",
  "restore",
]);

export function Icon({
  name,
  size = 16,
  weight,
  strokeWidth,
  className,
  ...rest
}: IconProps) {
  const { iconWeight } = useTheme();
  const baseWeight: IconWeight =
    weight ??
    (strokeWidth !== undefined && strokeWidth >= 2.1 ? "bold" : iconWeight);
  const resolvedWeight: IconWeight =
    baseWeight === "duotone" && CLEAN_STROKE_ICONS.has(name)
      ? "regular"
      : baseWeight;
  const Comp = iconMap[name];
  return (
    <Comp
      size={size}
      weight={resolvedWeight}
      aria-hidden="true"
      className={className}
      {...(rest as Omit<PhosphorIconProps, "size" | "weight">)}
    />
  );
}
