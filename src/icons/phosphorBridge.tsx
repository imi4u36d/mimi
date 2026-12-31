// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 将 midou-ui 内部的 @phosphor-icons/react 外部导入桥接到 MIMI 自研精工几何线性图标。
// 仅保留历史遗留字形覆盖：未覆盖的图标（含 midou-ui 后续新增的）经下方 export * 直接
// 取自上游 @phosphor-icons/react 本体，不在本文件扩充；新增图标走上游 midou-ui。
// 注意：不能从 "@phosphor-icons/react" 裸包名导入（会被 Vite alias 循环解析），
// 只能走子路径 "@phosphor-icons/react/ssr"（vite.config 的 alias 只匹配裸包名）。

import type { ComponentType } from "react";

export * from "@phosphor-icons/react/ssr";

import type { MimiIconName } from "./MimiGlyphs";
import { MimiIcon, type MimiIconProps } from "./MimiIcon";

type BridgeIconProps = Omit<MimiIconProps, "name">;

function createBridgeIcon(name: MimiIconName, displayName: string): ComponentType<BridgeIconProps> {
  function BridgeIcon(props: BridgeIconProps) {
    return <MimiIcon name={name} {...props} />;
  }
  BridgeIcon.displayName = displayName;
  return BridgeIcon;
}

export const ArrowCounterClockwiseIcon = createBridgeIcon("restore", "ArrowCounterClockwiseIcon");
export const ArrowDownIcon = createBridgeIcon("arrowDown", "ArrowDownIcon");
export const ArrowLeftIcon = createBridgeIcon("arrowLeft", "ArrowLeftIcon");
export const ArrowSquareOutIcon = createBridgeIcon("external", "ArrowSquareOutIcon");
export const ArrowUpIcon = createBridgeIcon("arrowUp", "ArrowUpIcon");
export const ArrowsClockwiseIcon = createBridgeIcon("refresh", "ArrowsClockwiseIcon");
export const ArrowsLeftRightIcon = createBridgeIcon("transfer", "ArrowsLeftRightIcon");
export const BookOpenTextIcon = createBridgeIcon("book", "BookOpenTextIcon");
export const BrainIcon = createBridgeIcon("brain", "BrainIcon");
export const CameraIcon = createBridgeIcon("camera", "CameraIcon");
export const CaretDownIcon = createBridgeIcon("chevronDown", "CaretDownIcon");
export const CaretLeftIcon = createBridgeIcon("chevronLeft", "CaretLeftIcon");
export const CaretRightIcon = createBridgeIcon("chevronRight", "CaretRightIcon");
export const ChatCircleDotsIcon = createBridgeIcon("chat", "ChatCircleDotsIcon");
export const CheckCircleIcon = createBridgeIcon("checkCircle", "CheckCircleIcon");
export const CheckIcon = createBridgeIcon("check", "CheckIcon");
export const CircleDashedIcon = createBridgeIcon("circleDashed", "CircleDashedIcon");
export const CircuitryIcon = createBridgeIcon("engines", "CircuitryIcon");
export const ClockIcon = createBridgeIcon("clock", "ClockIcon");
export const CodeIcon = createBridgeIcon("code", "CodeIcon");
export const CommandIcon = createBridgeIcon("command", "CommandIcon");
export const CopyIcon = createBridgeIcon("copy", "CopyIcon");
export const CpuIcon = createBridgeIcon("cpu", "CpuIcon");
export const CubeIcon = createBridgeIcon("models", "CubeIcon");
export const DatabaseIcon = createBridgeIcon("database", "DatabaseIcon");
export const DotsThreeIcon = createBridgeIcon("more", "DotsThreeIcon");
export const DotsThreeVerticalIcon = createBridgeIcon("dots", "DotsThreeVerticalIcon");
export const DownloadSimpleIcon = createBridgeIcon("download", "DownloadSimpleIcon");
export const EyeIcon = createBridgeIcon("eye", "EyeIcon");
export const FileTextIcon = createBridgeIcon("fileText", "FileTextIcon");
export const FilmStripIcon = createBridgeIcon("film", "FilmStripIcon");
export const FolderIcon = createBridgeIcon("folder", "FolderIcon");
export const FunnelSimpleIcon = createBridgeIcon("filter", "FunnelSimpleIcon");
export const GaugeIcon = createBridgeIcon("gauge", "GaugeIcon");
export const GearSixIcon = createBridgeIcon("settings", "GearSixIcon");
export const GlobeIcon = createBridgeIcon("globe", "GlobeIcon");
export const HeartIcon = createBridgeIcon("heart", "HeartIcon");
export const ImageIcon = createBridgeIcon("image", "ImageIcon");
export const InfoIcon = createBridgeIcon("info", "InfoIcon");
export const KeyIcon = createBridgeIcon("key", "KeyIcon");
export const LightningIcon = createBridgeIcon("bolt", "LightningIcon");
export const LinkIcon = createBridgeIcon("link", "LinkIcon");
export const ListBulletsIcon = createBridgeIcon("logs", "ListBulletsIcon");
export const LockIcon = createBridgeIcon("lock", "LockIcon");
export const MagnifyingGlassIcon = createBridgeIcon("search", "MagnifyingGlassIcon");
export const MemoryIcon = createBridgeIcon("chip", "MemoryIcon");
export const MicrophoneIcon = createBridgeIcon("microphone", "MicrophoneIcon");
export const MoonIcon = createBridgeIcon("moon", "MoonIcon");
export const NotePencilIcon = createBridgeIcon("compose", "NotePencilIcon");
export const PaletteIcon = createBridgeIcon("palette", "PaletteIcon");
export const PaperPlaneTiltIcon = createBridgeIcon("send", "PaperPlaneTiltIcon");
export const PaperclipIcon = createBridgeIcon("paperclip", "PaperclipIcon");
export const PauseIcon = createBridgeIcon("pause", "PauseIcon");
export const PlayIcon = createBridgeIcon("play", "PlayIcon");
export const PlusIcon = createBridgeIcon("plus", "PlusIcon");
export const PowerIcon = createBridgeIcon("power", "PowerIcon");
export const PulseIcon = createBridgeIcon("pulse", "PulseIcon");
export const PushPinIcon = createBridgeIcon("pin", "PushPinIcon");
export const ShieldCheckIcon = createBridgeIcon("shield", "ShieldCheckIcon");
export const SidebarSimpleIcon = createBridgeIcon("sidebar", "SidebarSimpleIcon");
export const SlidersHorizontalIcon = createBridgeIcon("sliders", "SlidersHorizontalIcon");
export const SparkleIcon = createBridgeIcon("sparkles", "SparkleIcon");
export const SpeakerHighIcon = createBridgeIcon("speaker", "SpeakerHighIcon");
export const SquaresFourIcon = createBridgeIcon("overview", "SquaresFourIcon");
export const StackIcon = createBridgeIcon("layers", "StackIcon");
export const StarFourIcon = createBridgeIcon("spark", "StarFourIcon");
export const StopIcon = createBridgeIcon("stop", "StopIcon");
export const SunIcon = createBridgeIcon("sun", "SunIcon");
export const TerminalWindowIcon = createBridgeIcon("terminal", "TerminalWindowIcon");
export const ThermometerIcon = createBridgeIcon("thermometer", "ThermometerIcon");
export const TrashIcon = createBridgeIcon("trash", "TrashIcon");
export const WarningCircleIcon = createBridgeIcon("alertCircle", "WarningCircleIcon");
export const WarningIcon = createBridgeIcon("warning", "WarningIcon");
export const WaveformIcon = createBridgeIcon("waveform", "WaveformIcon");
export const WrenchIcon = createBridgeIcon("tool", "WrenchIcon");
export const XIcon = createBridgeIcon("close", "XIcon");
