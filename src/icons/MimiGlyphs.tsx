// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ReactNode } from "react";

/// MIMI 定制精工几何线性图标集（20×20 光学网格，安全区 2.5..17.5）。
/// 覆盖 midou-ui 全套 77 枚 Phosphor 图标与 3 枚应用专属图标（yen / maximize / minimize）。
export type MimiIconName =
  // Core Nav & Sections
  | "overview"
  | "chat"
  | "models"
  | "engines"
  | "logs"
  | "settings"
  | "sidebar"
  | "terminal"
  // Telemetry, AI & Hardware
  | "bolt"
  | "pulse"
  | "book"
  | "chip"
  | "spark"
  | "sparkles"
  | "cpu"
  | "gauge"
  | "thermometer"
  | "fan"
  | "brain"
  | "database"
  | "layers"
  // Arrows, Chevrons & Micro Controls
  | "chevronDown"
  | "chevronRight"
  | "chevronLeft"
  | "arrowUp"
  | "arrowDown"
  | "arrowLeft"
  | "transfer"
  | "plus"
  | "close"
  | "check"
  | "more"
  | "dots"
  | "search"
  | "filter"
  | "external"
  // Media, Playback & Power
  | "play"
  | "pause"
  | "stop"
  | "power"
  | "refresh"
  | "restore"
  | "speaker"
  | "microphone"
  | "waveform"
  | "image"
  | "film"
  | "camera"
  // Actions, Files & Tools
  | "copy"
  | "compose"
  | "send"
  | "download"
  | "trash"
  | "pin"
  | "folder"
  | "fileText"
  | "paperclip"
  | "code"
  | "sliders"
  | "tool"
  | "link"
  | "globe"
  | "clock"
  | "command"
  // Status, Security & Appearance
  | "info"
  | "warning"
  | "alertCircle"
  | "checkCircle"
  | "circleDashed"
  | "shield"
  | "eye"
  | "key"
  | "lock"
  | "heart"
  | "sun"
  | "moon"
  | "palette"
  // MIMI-Exclusive
  | "yen"
  | "maximize"
  | "minimize";

export const MIMI_GLYPHS: Record<MimiIconName, ReactNode> = {
  // Core Nav & Sections
  overview: (
    <>
      <rect x="2.75" y="2.75" width="6.1" height="6.1" rx="1.6" />
      <circle cx="14.2" cy="5.8" r="3.05" />
      <rect x="2.75" y="11.15" width="6.1" height="6.1" rx="1.6" />
      <rect x="11.15" y="11.15" width="6.1" height="6.1" rx="1.6" />
    </>
  ),
  chat: (
    <>
      <path d="M4.2 4h11.6A2.2 2.2 0 0 1 18 6.2v6.1a2.2 2.2 0 0 1-2.2 2.2H8.45L4.7 17.35V14.5h-.5A2.2 2.2 0 0 1 2 12.3V6.2A2.2 2.2 0 0 1 4.2 4Z" />
      <path d="M6.35 8h7.3M6.35 10.8h4.5" />
    </>
  ),
  models: (
    <>
      <path d="M10 2.6 16.5 6.3v7.4L10 17.4 3.5 13.7V6.3L10 2.6Z" />
      <path d="M3.7 6.4 10 10.05 16.3 6.4M10 10.05v7.25" />
    </>
  ),
  engines: (
    <>
      <rect x="3.4" y="3.4" width="13.2" height="13.2" rx="3" />
      <circle cx="7.4" cy="7.4" r="1.35" />
      <circle cx="12.6" cy="12.6" r="1.35" />
      <path d="M8.75 7.4h2.5a1.35 1.35 0 0 1 1.35 1.35v2.5M6.7 12.6h2.4" />
    </>
  ),
  logs: <path d="M3.25 5.5h2.15M7.65 5.5h9.1M3.25 10h2.15M7.65 10h6.6M3.25 14.5h2.15M7.65 14.5h8.2" />,
  settings: (
    <>
      <circle cx="10" cy="10" r="4.85" />
      <circle cx="10" cy="10" r="1.95" />
      <path d="M10 2.5v2.35M10 15.15v2.35M2.5 10h2.35M15.15 10h2.35M4.7 4.7l1.65 1.65M13.65 13.65l1.65 1.65M15.3 4.7l-1.65 1.65M6.35 13.65 4.7 15.3" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2.75" y="3.5" width="14.5" height="13" rx="2.4" />
      <path d="M7.25 3.5v13" />
    </>
  ),
  terminal: (
    <>
      <rect x="2.75" y="3.5" width="14.5" height="13" rx="2.4" />
      <path d="M6 8.2 8.2 10.2 6 12.2M10.2 12.2h3.6" />
    </>
  ),

  // Telemetry, AI & Hardware
  bolt: <path d="M11.2 2.4 4.75 10.8h4.7L8.8 17.6l6.45-8.4h-4.7l.65-6.8Z" />,
  pulse: <path d="M2.4 10.35h3.05l2.1-5.35 3.1 10 2.15-4.65h4.8" />,
  book: (
    <path d="M10 5.35c-1.7-1.15-4.25-1.45-6.75-.85v10.3c2.5-.6 5.05-.3 6.75.85m0-10.3c1.7-1.15 4.25-1.45 6.75-.85v10.3c-2.5-.6-5.05-.3-6.75.85m0-10.3v10.3" />
  ),
  chip: (
    <>
      <rect x="5.25" y="5.25" width="9.5" height="9.5" rx="2" />
      <rect x="8.15" y="8.15" width="3.7" height="3.7" rx="0.7" />
      <path d="M8 2.75v2.3M12 2.75v2.3M8 14.95v2.3M12 14.95v2.3M2.75 8h2.3M2.75 12h2.3M14.95 8h2.3M14.95 12h2.3" />
    </>
  ),
  spark: (
    <path d="M10 2.55c.85 4.35 3.1 6.6 7.45 7.45-4.35.85-6.6 3.1-7.45 7.45-.85-4.35-3.1-6.6-7.45-7.45 4.35-.85 6.6-3.1 7.45-7.45Z" />
  ),
  sparkles: (
    <>
      <path d="M8.5 3.6c.62 3.15 2.2 4.73 5.35 5.35-3.15.62-4.73 2.2-5.35 5.35-.62-3.15-2.2-4.73-5.35-5.35 3.15-.62 4.73-2.2 5.35-5.35Z" />
      <path d="M15.1 11.75c.27 1.38.97 2.08 2.35 2.35-1.38.27-2.08.97-2.35 2.35-.27-1.38-.97-2.08-2.35-2.35 1.38-.27 2.08-.97 2.35-2.35Z" />
    </>
  ),
  cpu: (
    <>
      <rect x="4.6" y="4.6" width="10.8" height="10.8" rx="2.2" />
      <path d="M7.75 7.75h1.1v1.1h-1.1zM11.15 7.75h1.1v1.1h-1.1zM7.75 11.15h1.1v1.1h-1.1zM11.15 11.15h1.1v1.1h-1.1z" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2" />
    </>
  ),
  gauge: (
    <>
      <path d="M3.5 13.8a6.5 6.5 0 1 1 13 0" />
      <path d="M10 12.6l3.45-3.45" />
      <circle cx="10" cy="12.6" r="1.25" />
      <path d="M5.6 15.7h8.8" />
    </>
  ),
  thermometer: (
    <>
      <path d="M12 11.2V4.75a2 2 0 1 0-4 0v6.45a3.5 3.5 0 1 0 4 0Z" />
      <path d="M10 8.5v4.9" />
      <circle cx="10" cy="14.1" r="1.05" fill="currentColor" stroke="none" />
    </>
  ),
  fan: (
    <>
      <circle cx="10" cy="10" r="1.35" />
      <path d="M10 8.7c1.7 -1.5 2.3 -4.4 1.3 -5.9c-2.1 0.7 -2.6 3.8 -1.3 5.9Z" />
      <path
        d="M10 8.7c1.7 -1.5 2.3 -4.4 1.3 -5.9c-2.1 0.7 -2.6 3.8 -1.3 5.9Z"
        transform="rotate(90 10 10)"
      />
      <path
        d="M10 8.7c1.7 -1.5 2.3 -4.4 1.3 -5.9c-2.1 0.7 -2.6 3.8 -1.3 5.9Z"
        transform="rotate(180 10 10)"
      />
      <path
        d="M10 8.7c1.7 -1.5 2.3 -4.4 1.3 -5.9c-2.1 0.7 -2.6 3.8 -1.3 5.9Z"
        transform="rotate(270 10 10)"
      />
    </>
  ),
  brain: (
    <>
      <path d="M10 4.8a2.35 2.35 0 0 0-4.65.45 2.8 2.8 0 0 0-1.9 4.2A2.9 2.9 0 0 0 4.6 14.3a2.7 2.7 0 0 0 5.4.15Z" />
      <path d="M10 4.8a2.35 2.35 0 0 1 4.65.45 2.8 2.8 0 0 1 1.9 4.2 2.9 2.9 0 0 1-1.15 4.85 2.7 2.7 0 0 1-5.4.15" />
      <path d="M10 4.8v9.85M7.2 8.7c.7.45 1.8.45 2.8 0M12.8 11.1c-.7-.45-1.8-.45-2.8 0" />
    </>
  ),
  database: (
    <>
      <ellipse cx="10" cy="5.2" rx="6" ry="2.2" />
      <path d="M4 5.2v9.6c0 1.22 2.69 2.2 6 2.2s6-.98 6-2.2V5.2" />
      <path d="M4 10c0 1.22 2.69 2.2 6 2.2s6-.98 6-2.2" />
    </>
  ),
  layers: (
    <>
      <path d="M10 3.2 17 6.8 10 10.4 3 6.8 10 3.2Z" />
      <path d="M3 10.2 10 13.8l7-3.6M3 13.6 10 17.2l7-3.6" />
    </>
  ),

  // Arrows, Chevrons & Micro Controls
  chevronDown: <path d="M5.5 7.75 10 12.25l4.5-4.5" />,
  chevronRight: <path d="M7.75 5.5 12.25 10l-4.5 4.5" />,
  chevronLeft: <path d="M12.25 5.5 7.75 10l4.5 4.5" />,
  arrowUp: <path d="M10 16V4M5.5 8.5 10 4l4.5 4.5" />,
  arrowDown: <path d="M10 4v12M5.5 11.5 10 16l4.5-4.5" />,
  arrowLeft: <path d="M16 10H4M8.5 5.5 4 10l4.5 4.5" />,
  transfer: <path d="M4 7.25h12M13 4.25l3 3-3 3M16 12.75H4M7 9.75l-3 3 3 3" />,
  plus: <path d="M10 4.25v11.5M4.25 10h11.5" />,
  close: <path d="M5 5l10 10M15 5 5 15" />,
  check: <path d="M4.25 10.5 8.1 14.35 15.75 6" />,
  more: (
    <>
      <circle cx="4.75" cy="10" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15.25" cy="10" r="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  dots: (
    <>
      <circle cx="10" cy="4.75" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10" cy="15.25" r="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  search: (
    <>
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.1 13.1l3.65 3.65" />
    </>
  ),
  filter: <path d="M3.5 5.75h13M6 10h8M8.5 14.25h3" />,
  external: (
    <path d="M11.2 4H16v4.8M16 4l-6.4 6.4M14.5 11.4v2.85A1.75 1.75 0 0 1 12.75 16h-7A1.75 1.75 0 0 1 4 14.25v-7A1.75 1.75 0 0 1 5.75 5.5H8.6" />
  ),

  // Media, Playback & Power
  play: <path d="M6.25 4.4 15.6 10l-9.35 5.6V4.4Z" />,
  pause: (
    <>
      <rect x="5.25" y="4.25" width="3.25" height="11.5" rx="1" />
      <rect x="11.5" y="4.25" width="3.25" height="11.5" rx="1" />
    </>
  ),
  stop: <rect x="4.75" y="4.75" width="10.5" height="10.5" rx="2.2" />,
  power: <path d="M10 3.25v6M6.1 5.65a6.25 6.25 0 1 0 7.8 0" />,
  refresh: (
    <>
      <path d="M16.4 10a6.4 6.4 0 1 1-1.6-4.25" />
      <path d="M16.5 3.4v3.4h-3.4" />
    </>
  ),
  restore: (
    <>
      <path d="M3.6 10a6.4 6.4 0 1 0 1.6-4.25" />
      <path d="M3.5 3.4v3.4h3.4" />
    </>
  ),
  speaker: (
    <>
      <path d="M3.5 7.75h2.75l4-3.25v11l-4-3.25H3.5a.75.75 0 0 1-.75-.75v-3a.75.75 0 0 1 .75-.75Z" />
      <path d="M13.2 7.35a3.75 3.75 0 0 1 0 5.3M15.4 5.35a6.5 6.5 0 0 1 0 9.3" />
    </>
  ),
  microphone: (
    <>
      <rect x="7.25" y="2.75" width="5.5" height="8.5" rx="2.75" />
      <path d="M4.75 9.75a5.25 5.25 0 0 0 10.5 0M10 15v2.5M7.25 17.5h5.5" />
    </>
  ),
  waveform: <path d="M3.5 8.5v3M6.75 6v8M10 3.75v12.5M13.25 6.75v6.5M16.5 8.5v3" />,
  image: (
    <>
      <rect x="2.75" y="3.5" width="14.5" height="13" rx="2.5" />
      <path d="M3.1 14.1l4-4a1.2 1.2 0 0 1 1.7 0l2.15 2.15 1.55-1.55a1.15 1.15 0 0 1 1.6 0l2.8 2.8" />
      <circle cx="13.2" cy="7.3" r="1.15" />
    </>
  ),
  film: (
    <>
      <rect x="2.75" y="4.25" width="14.5" height="11.5" rx="2" />
      <path d="M6.25 4.25v11.5M13.75 4.25v11.5M2.75 7.75h3.5M2.75 12.25h3.5M13.75 7.75h3.5M13.75 12.25h3.5" />
    </>
  ),
  camera: (
    <>
      <path d="M3 7.5a2 2 0 0 1 2-2h1.7l1.1-1.6a1.2 1.2 0 0 1 1-.55h2.4a1.2 1.2 0 0 1 1 .55l1.1 1.6H15a2 2 0 0 1 2 2v6.75a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
      <circle cx="10" cy="10.9" r="2.6" />
    </>
  ),

  // Actions, Files & Tools
  copy: (
    <>
      <rect x="7" y="7" width="9.5" height="9.5" rx="2" />
      <path d="M13 7V5.25A1.75 1.75 0 0 0 11.25 3.5h-6A1.75 1.75 0 0 0 3.5 5.25v6A1.75 1.75 0 0 0 5.25 13H7" />
    </>
  ),
  compose: (
    <>
      <path d="M10.5 3.5H5.75A2.25 2.25 0 0 0 3.5 5.75v8.5a2.25 2.25 0 0 0 2.25 2.25h8.5a2.25 2.25 0 0 0 2.25-2.25V9.5" />
      <path d="M14.7 3.05a1.55 1.55 0 0 1 2.2 2.2l-6.65 6.65-2.85.65.65-2.85 6.65-6.65Z" />
    </>
  ),
  send: (
    <path d="M16.8 3.2 9.4 10.6M16.8 3.2l-4.6 13.6-2.8-6.2L3.2 7.8l13.6-4.6Z" />
  ),
  download: (
    <>
      <path d="M10 3.2v9.2M6.5 9.2 10 12.7l3.5-3.5" />
      <path d="M3.5 14v1.5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5V14" />
    </>
  ),
  trash: (
    <>
      <path d="M4.2 6h11.6" />
      <path d="M8 6V4.4A1.15 1.15 0 0 1 9.15 3.25h1.7A1.15 1.15 0 0 1 12 4.4V6" />
      <path d="M5.75 6l.7 9.1a1.75 1.75 0 0 0 1.74 1.65h3.62a1.75 1.75 0 0 0 1.74-1.65L14.25 6" />
      <path d="M8.75 9.25v4.2M11.25 9.25v4.2" />
    </>
  ),
  pin: (
    <>
      <path d="M11.75 3.25l5 5" />
      <path d="M12.5 4 8.75 7.75c-1.5-.3-3 .1-4.1 1.2l6.4 6.4c1.1-1.1 1.5-2.6 1.2-4.1L16 7.5" />
      <path d="M7.85 12.15 3.5 16.5" />
    </>
  ),
  folder: (
    <path d="M3 6a2 2 0 0 1 2-2h3.1a1.5 1.5 0 0 1 1.15.54l1 1.21a1.5 1.5 0 0 0 1.15.54H15a2 2 0 0 1 2 2v5.96a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z" />
  ),
  fileText: (
    <>
      <path d="M5.5 2.75h6.25l3.75 3.75v9.25a1.5 1.5 0 0 1-1.5 1.5H5.5a1.5 1.5 0 0 1-1.5-1.5V4.25a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M11.5 2.9v3.6h3.6M7.25 10.25h5.5M7.25 13h3.75" />
    </>
  ),
  paperclip: (
    <path d="M14.75 8.75l-5.6 5.6a2.85 2.85 0 0 1-4.03-4.03l6.15-6.15a1.9 1.9 0 0 1 2.69 2.69l-5.6 5.6a.95.95 0 0 1-1.34-1.34l4.85-4.85" />
  ),
  code: <path d="M6.75 6.5 3.25 10l3.5 3.5M13.25 6.5l3.5 3.5-3.5 3.5M11.2 4.5l-2.4 11" />,
  sliders: (
    <>
      <path d="M3.5 5.8h2.2M8.9 5.8h7.6M3.5 10h7.8M14.5 10h2M3.5 14.2h3.4M10.1 14.2h6.4" />
      <circle cx="7.3" cy="5.8" r="1.55" />
      <circle cx="12.9" cy="10" r="1.55" />
      <circle cx="8.5" cy="14.2" r="1.55" />
    </>
  ),
  tool: (
    <path d="M13.8 3.6a3.7 3.7 0 0 0-4.6 4.95L4 13.75a1.65 1.65 0 1 0 2.33 2.33l5.2-5.2a3.7 3.7 0 0 0 4.95-4.6l-2.15 2.15-2.68-2.68L13.8 3.6Z" />
  ),
  link: (
    <path d="M8.5 11.5l3-3M10.75 6.25l1.4-1.4a3.1 3.1 0 0 1 4.4 4.4l-1.4 1.4M9.25 13.75l-1.4 1.4a3.1 3.1 0 0 1-4.4-4.4l1.4-1.4" />
  ),
  globe: (
    <>
      <circle cx="10" cy="10" r="7.2" />
      <ellipse cx="10" cy="10" rx="3.2" ry="7.2" />
      <path d="M3.1 10h13.8" />
    </>
  ),
  clock: (
    <>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M10 6.1v4.15l2.75 1.7" />
    </>
  ),
  command: (
    <path d="M7.25 7.25V5.5a1.75 1.75 0 1 0-1.75 1.75h9a1.75 1.75 0 1 0-1.75-1.75v9a1.75 1.75 0 1 0 1.75-1.75h-9a1.75 1.75 0 1 0 1.75 1.75v-7.25Z" />
  ),

  // Status, Security & Appearance
  info: (
    <>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M10 9.4v4.1" />
      <circle cx="10" cy="6.65" r="0.85" fill="currentColor" stroke="none" />
    </>
  ),
  warning: (
    <>
      <path d="M8.85 3.65a1.3 1.3 0 0 1 2.3 0l5.95 10.75a1.3 1.3 0 0 1-1.15 1.95H4.05a1.3 1.3 0 0 1-1.15-1.95L8.85 3.65Z" />
      <path d="M10 7.6v3.7" />
      <circle cx="10" cy="13.8" r="0.85" fill="currentColor" stroke="none" />
    </>
  ),
  alertCircle: (
    <>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M10 6.5v4.2" />
      <circle cx="10" cy="13.5" r="0.85" fill="currentColor" stroke="none" />
    </>
  ),
  checkCircle: (
    <>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M7 10.3l2 2 4.1-4.3" />
    </>
  ),
  circleDashed: <circle cx="10" cy="10" r="7.1" strokeDasharray="3.2 3.2" />,
  shield: (
    <>
      <path d="M10 2.75 4 5.2v4.6c0 3.7 2.55 6.45 6 7.45 3.45-1 6-3.75 6-7.45V5.2L10 2.75Z" />
      <path d="M7.4 10.2l1.8 1.8 3.6-3.7" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z" />
      <circle cx="10" cy="10" r="2.25" />
    </>
  ),
  key: (
    <>
      <circle cx="6.8" cy="10" r="3.3" />
      <path d="M10.1 10h6.9M14.5 10v2.5M17 10v2" />
    </>
  ),
  lock: (
    <>
      <rect x="4.25" y="8.75" width="11.5" height="8" rx="2" />
      <path d="M6.75 8.75V6.5a3.25 3.25 0 0 1 6.5 0v2.25" />
      <circle cx="10" cy="12.75" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  heart: (
    <path d="M10 16.4S3.25 12.1 3.25 7.6a3.7 3.7 0 0 1 6.75-2.1 3.7 3.7 0 0 1 6.75 2.1c0 4.5-6.75 8.8-6.75 8.8Z" />
  ),
  sun: (
    <>
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 2.6v1.6M10 15.8v1.6M2.6 10h1.6M15.8 10h1.6M4.75 4.75l1.15 1.15M14.1 14.1l1.15 1.15M15.25 4.75l-1.15 1.15M5.9 14.1l-1.15 1.15" />
    </>
  ),
  moon: (
    <path d="M15.8 12.3a6.5 6.5 0 0 1-8.1-8.1 6.6 6.6 0 1 0 8.1 8.1Z" />
  ),
  palette: (
    <>
      <path d="M10 2.75a7.25 7.25 0 0 0 0 14.5h1.2a1.75 1.75 0 0 0 1.3-2.92 1.65 1.65 0 0 1 1.22-2.75h1.6A1.93 1.93 0 0 0 17.25 9.65 7.25 7.25 0 0 0 10 2.75Z" />
      <circle cx="6.7" cy="8.4" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="9.7" cy="6.3" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="13.1" cy="7.8" r="0.85" fill="currentColor" stroke="none" />
    </>
  ),

  // MIMI-Exclusive
  yen: (
    <>
      <circle cx="10" cy="10" r="7.2" />
      <path d="M7.3 6.45 10 10.1l2.7-3.65M10 10.1v4.4M7.35 11.45h5.3M7.35 13.4h5.3" />
    </>
  ),
  maximize: (
    <path d="M7.25 3.5H3.5v3.75M12.75 3.5h3.75v3.75M7.25 16.5H3.5v-3.75M12.75 16.5h3.75v-3.75" />
  ),
  minimize: (
    <path d="M3.5 7.25h3.75V3.5M16.5 7.25h-3.75V3.5M3.5 12.75h3.75v3.75M16.5 12.75h-3.75v3.75" />
  ),
};

/// 显式使用 weight="fill" 时渲染实心几何体，避免退化为空心粗描边。
export const MIMI_FILLED_GLYPHS: Partial<Record<MimiIconName, ReactNode>> = {
  stop: <rect x="4.5" y="4.5" width="11" height="11" rx="2.4" fill="currentColor" stroke="none" />,
  play: <path d="M6.25 4.4 15.6 10l-9.35 5.6V4.4Z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="5.25" y="4.25" width="3.25" height="11.5" rx="1" fill="currentColor" stroke="none" />
      <rect x="11.5" y="4.25" width="3.25" height="11.5" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  heart: (
    <path
      d="M10 16.4S3.25 12.1 3.25 7.6a3.7 3.7 0 0 1 6.75-2.1 3.7 3.7 0 0 1 6.75 2.1c0 4.5-6.75 8.8-6.75 8.8Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  spark: (
    <path
      d="M10 2.55c.85 4.35 3.1 6.6 7.45 7.45-4.35.85-6.6 3.1-7.45 7.45-.85-4.35-3.1-6.6-7.45-7.45 4.35-.85 6.6-3.1 7.45-7.45Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  sparkles: (
    <>
      <path
        d="M8.5 3.6c.62 3.15 2.2 4.73 5.35 5.35-3.15.62-4.73 2.2-5.35 5.35-.62-3.15-2.2-4.73-5.35-5.35 3.15-.62 4.73-2.2 5.35-5.35Z"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M15.1 11.75c.27 1.38.97 2.08 2.35 2.35-1.38.27-2.08.97-2.35 2.35-.27-1.38-.97-2.08-2.35-2.35 1.38-.27 2.08-.97 2.35-2.35Z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  bolt: (
    <path
      d="M11.2 2.4 4.75 10.8h4.7L8.8 17.6l6.45-8.4h-4.7l.65-6.8Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  pin: (
    <>
      <path d="M11.75 3.25l5 5" />
      <path
        d="M12.5 4 8.75 7.75c-1.5-.3-3 .1-4.1 1.2l6.4 6.4c1.1-1.1 1.5-2.6 1.2-4.1L16 7.5Z"
        fill="currentColor"
        stroke="none"
      />
      <path d="M7.85 12.15 3.5 16.5" />
    </>
  ),
  checkCircle: (
    <>
      <circle cx="10" cy="10" r="7.5" fill="currentColor" stroke="none" />
      <path d="M7 10.3l2 2 4.1-4.3" stroke="var(--surface)" strokeWidth={1.9} />
    </>
  ),
  alertCircle: (
    <>
      <circle cx="10" cy="10" r="7.5" fill="currentColor" stroke="none" />
      <path d="M10 6.5v4.2" stroke="var(--surface)" strokeWidth={1.9} />
      <circle cx="10" cy="13.5" r="0.95" fill="var(--surface)" stroke="none" />
    </>
  ),
};
