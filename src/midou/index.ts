// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// midou：面向本地 AI 引擎的多主题、物理动效 React + Tailwind v4 UI 库。
/// 保留 v0.1 全部组件 API 向下兼容；文案通过 props 传入，库内不绑定 i18n。
import "./theme.css";

export { Icon } from "./icon";
export type { IconName, IconWeight } from "./icon";

export {
  MidouProvider,
  ThemeProvider,
  useTheme,
  AccentPicker,
  ACCENT_PRESETS,
} from "./theme";
export type {
  AccentTheme,
  ThemeMode,
  AccentPreset,
  MidouProviderProps,
  AccentPickerProps,
} from "./theme";

export {
  springs,
  easings,
  durations,
  useReducedMotionPreference,
} from "./motion";

export { Button, IconButton, Spinner, CopyButton } from "./components/Button";
export type { ButtonVariant, ButtonSize } from "./components/Button";

export {
  Input,
  SearchInput,
  Textarea,
  Select,
  Slider,
  Switch,
  Checkbox,
  Segmented,
  Field,
} from "./components/forms";
export type { InputProps, TextareaProps } from "./components/forms";

export {
  Modal,
  Popover,
  MenuItem,
  MenuDivider,
  MenuLabel,
  Collapsible,
  Tooltip,
  Drawer,
  Empty,
} from "./components/overlays";
export type { TooltipSide, DrawerSide, DrawerSize } from "./components/overlays";

export {
  Pill,
  Tag,
  Metric,
  Progress,
  PulseDot,
  SectionHeader,
  Row,
  MarqueeText,
  SwitcherList,
} from "./components/display";
export type { Tone, SwitcherRow, SwitcherGroup } from "./components/display";

export {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
  StatCard,
  SettingsGroup,
  Callout,
} from "./components/Card";
export type {
  CardVariant,
  CardPadding,
  CardProps,
  StatCardProps,
} from "./components/Card";

export {
  Divider,
  Toolbar,
  Grid,
  GridItem,
  SidebarNav,
  AppShell,
  SplitPane,
} from "./components/Layout";
export type { SidebarNavItem, SidebarNavGroup } from "./components/Layout";

export { Tabs, TabPanel } from "./components/Tabs";
export type { TabOption } from "./components/Tabs";

export { Kbd } from "./components/Kbd";
export { Skeleton } from "./components/Skeleton";

export { Toaster, toast, useToast } from "./components/toast";
export type { ToastOptions, ToastAction, ToasterPosition } from "./components/toast";

export { ThinkingIndicator, ResourceMeter, Sparkline } from "./components/ai";
export type { ThinkingVariant, ResourceSegment } from "./components/ai";

export {
  SendButton,
  AttachButton,
  VoiceButton,
  ComposerToggle,
  ReasoningPicker,
  ModelTrigger,
  AttachmentChip,
  Composer,
} from "./components/composer";
export type {
  SendButtonState,
  SendButtonSize,
  SendButtonProps,
  AttachButtonProps,
  VoiceButtonState,
  ReasoningOption,
  AttachmentKind,
  ComposerGlowMode,
} from "./components/composer";

export {
  AreaChart,
  BarChart,
  DonutChart,
  RadialGauge,
  MiniRing,
  HeatmapChart,
} from "./components/charts";
export type {
  ChartSeries,
  DonutSlice,
  GaugeTone,
  HeatmapCell,
} from "./components/charts";

export {
  MenuBarPanel,
  TrayHeader,
  TrayActionGrid,
  TrayActionButton,
  TrayTrendCard,
  TrayMetricTile,
  TraySessionList,
  TraySessionRow,
} from "./components/menubar";

export {
  Reveal,
  StaggerList,
  StaggerItem,
  AnimatedNumber,
  SpotlightCard,
  Magnetic,
  MorphPill,
  GlowFrame,
  StreamingText,
} from "./components/Motion";
export type {
  SpringPreset,
  RevealDirection,
  SpotlightCardProps,
} from "./components/Motion";

export { usePresence, useClickOutside, useOverlayEscape } from "./hooks";
export { cx, copyText } from "./utils";
