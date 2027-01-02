// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// 顶层只有三个页面：对话、概览与设置。画廊、模型、引擎、日志是设置页的
/// 分区，不再各占一个顶层页面。
export type PageId = "chat" | "overview" | "settings";

export type UpdateChannel = "test" | "stable";

export interface UpdateMetadata {
  rid: number;
  currentVersion: string;
  version: string;
  date?: string;
  body?: string;
  rawJson: Record<string, unknown>;
}

/// Where the app shows an icon outside its window.
export type TrayIconMode = "dock" | "dock+menubar" | "menubar";

/// What the menu bar item carries: the icon alone, the icon with the engine's
/// prefill / decode rate, or the rate on its own.
export type TrayContentMode = "icon" | "icon+speed" | "speed";

export interface Settings {
  appearance: "system" | "light" | "dark";
  accentPreset: string;
  accentSeed: number | null;
  gatewayPort: number;
  /// Which installed models the gateway offers. `null` = every installed model
  /// (default, compatible with settings files that predate the allowlist);
  /// `[]` = none; any other array exposes exactly those model ids.
  gatewayExposedModels: string[] | null;
  autoStartEngine: boolean;
  launchAtLogin: boolean;
  /// `"dock"` shows only the Dock icon; `"dock+menubar"` also shows one in the
  /// macOS menu bar; `"menubar"` drops the Dock icon.
  trayIcon: TrayIconMode;
  trayContent: TrayContentMode;
  defaultEngine: string | null;
  defaultModel: string | null;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  presencePenalty: number;
  repetitionPenalty: number;
  maxTokens: number;
  thinkingMode: "off" | "on";
  reasoningEffort: "low" | "medium" | "high" | "xhigh";
  systemPrompt: string;
  hfEndpoint: string;
  hfToken: string;
  hubSource: string;
  chatColumnWidth: number;
  lastPage: PageId;
  reduceMotion: boolean;
  settingsVersion: number;
  /// First-run guide state; kept in sync with src-tauri/src/settings.rs.
  onboarding: "pending" | "done" | "dismissed";
  /// Hides the chat page from the page switcher and the overview's go-chat button.
  hideChatPage: boolean;
  /// 三价折算（¥ / 百万 token）：输入、输出、缓存命中折扣（命中部分按输入价×折扣）；
  /// 价格 0 = 未设置。
  inputPrice: number;
  outputPrice: number;
  cacheDiscount: number;
  activeVoiceId: string | null;
  speechStyle: string;
}

export interface PackView {
  id: string;
  version: string;
  root: string;
  source: "user" | "override" | "vendor" | "bundle";
  removable: boolean;
}

/// What the engine owes on the requests it is serving right now. The lifetime
/// averages on `RuntimeView` say how fast the engine has been going; these say
/// what is still ahead, which is the only way to estimate a wait.
export interface EngineThroughput {
  liveDecodeTps: number | null;
  /// True when `liveDecodeTps` is a rate measured over time from the engine's
  /// cumulative counters, not a last-request rate that happens to be labelled
  /// live. Consumers that need "right now" require this flag.
  liveDecodeMeasured: boolean;
  livePrefillTps: number | null;
  /// The engine's most recently measured prefill rate, whether or not a
  /// prefill is running. Used to keep the last number on the overview card
  /// after the request moves on to decode.
  lastPrefillTps: number | null;
  pendingPrefillTokens: number;
  pendingOutputTokens: number | null;
  waitingRequests: number;
  takenAt: number;
}

export interface RuntimeView {
  state: "stopped" | "starting" | "loading" | "ready" | "unreachable" | "failed";
  phase: string | null;
  pid: number | null;
  port: number | null;
  model: string | null;
  startedAt: number | null;
  error: string | null;
  version: string | null;
  /// Background helper process (currently the resident image runtime).
  auxiliary: boolean;
  loadedModels: string[];
  activeRequests: number | null;
  waitingRequests: number | null;
  memoryBytes: number | null;
  peakMemoryBytes: number | null;
  contextWindow: number | null;
  contextTokens: number | null;
  avgDecodeTps: number | null;
  avgPrefillTps: number | null;
  chip: string | null;
  unifiedMemoryBytes: number | null;
  draftAcceptance: number | null;
  cacheHitRate: number | null;
  throughput: EngineThroughput | null;
}

export interface ModelRow {
  id: string;
  engine: string;
  name: string;
  path: string;
  bytes: number;
  modified: number;
  quantization: string | null;
  family: string | null;
  capabilities: string[];
  shared: boolean;
}

/// One oMLX model with the settings its page shows. oMLX stores these in its
/// own `model_settings.json`; MIMI reads and writes that store.
export interface OmlxModelSettings {
  id: string;
  displayName: string | null;
  modelType: string | null;
  loaded: boolean;
  thinkingDefault: boolean | null;
  preserveThinkingDefault: boolean | null;
  reasoningEfforts: string[];
  contextLength: number | null;
  /// Whether the model can use the speculative settings, and why not when it
  /// cannot. oMLX computes this; guessing would show switches the engine
  /// refuses at load time.
  dflashCompatible: boolean;
  dflashCompatibilityReason: string | null;
  mtpCompatible: boolean;
  mtpCompatibilityReason: string | null;
  /// Every setting as oMLX stores it. Render what is known, ignore the rest, so
  /// an upstream addition is an unknown key rather than a failed decode.
  settings: Record<string, unknown> | null;
}

/// What a settings change did. Saving is not applying: a speculative setting
/// needs the model reloaded, and a busy engine defers that.
export interface OmlxSettingsResult {
  settings: Record<string, unknown> | null;
  requiresReload: boolean;
  autoUnloaded: boolean;
  autoReloaded: boolean;
  /// The engine was busy, so the settings are saved but the running model still
  /// uses the old ones.
  reloadDeferred: boolean;
}

/// The single preset entry's result: oMLX applies an omlx.ai benchmark
/// snapshot per model; the other engines restore curated process-level values.
export interface OptimalPresetResult {
  kind: "omlx" | "curated";
  model?: string;
  benchmarkId?: string;
  restartRequired?: boolean;
  summary: string;
}

/// One per-model setting for an engine that stores them in engines.json.
/// `flag` is null when that engine has no argument for it, which the page shows
/// as unavailable rather than hiding — a field that silently does nothing is
/// what this table exists to prevent.
export interface ModelSettingField {
  key: string;
  title: string;
  detail: string;
  boolean: boolean;
  value: unknown;
  flag: string | null;
}

export type DownloadSource = "huggingFace" | "hfMirror" | "modelScope";

export interface PackRelease {
  version: string;
  url: string;
  sha256: string;
  bytes: number;
  minMacos: string;
  notes: string;
}

export interface HubItem {
  id: string;
  downloads: number;
  likes: number;
  lastModified: string | null;
  pipelineTag: string | null;
  library: string | null;
  tags: string[];
  format: "gguf" | "mlx" | "unknown" | string;
  kind: "model" | "draft" | string;
  gated: boolean;
  bytes: number | null;
}

export interface HubPage {
  items: HubItem[];
  page: number;
  hasMore: boolean;
  source: string;
  error: string | null;
}

export interface HubFile {
  name: string;
  bytes: number;
  lfs: boolean;
}

export interface HubVariant {
  id: string;
  label: string;
  bytes: number;
  parts: number;
  missingParts: number;
}

export interface HubCompanionOption {
  id: string;
  label: string;
  bytes: number;
  recommended: boolean;
}

export interface HubCompanion {
  kind: "ngram" | string;
  label: string;
  required: boolean;
  options: HubCompanionOption[];
}

export interface HubRepo {
  id: string;
  format: "gguf" | "mlx" | "unknown" | string;
  kind: "model" | "draft" | string;
  size: number;
  files: HubFile[];
  variants: HubVariant[];
  companions: HubCompanion[];
  requiresVariant: boolean;
  gated: boolean;
  tags: string[];
  library: string | null;
  suggestedEngines: string[];
  error: string | null;
}

export interface PackIndexView {
  engines: Record<string, PackRelease[]>;
  installed: Record<string, string[]>;
  source: string;
  sourceNote: string | null;
  updatedAt: number;
  available: boolean;
  error: string | null;
  /// True when the remote index was served from a fresh local cache without a
  /// network attempt, so the caller knows it can refresh in the background.
  cached: boolean;
}

export interface PackTaskView {
  id: string;
  engine: string;
  version: string;
  state: "waiting" | "downloading" | "verifying" | "extracting" | "done" | "failed" | "cancelled";
  received: number;
  total: number;
  phase: string;
  error: string | null;
  startedAt: number;
}

export interface Recommendation {
  id: string;
  engine: string;
  name: string;
  detail: string;
  memoryGb: number;
  sizeGb: number;
  installed: boolean;
  repo: string;
  variant: string | null;
  quant: string | null;
}

export interface EngineView {
  id: string;
  name: string;
  summary: string;
  accent: string;
  adapter: string;
  defaultPort: number;
  minMacos: string;
  switchMode: "hot" | "restart";
  capabilities: string[];
  license: string | null;
  upstreamRepository: string | null;
  installed: PackView | null;
  installedVersions: PackView[];
  enabled: boolean;
  autoStart: boolean;
  lastModel: string | null;
  /// Last model loaded by the background image helper for this engine.
  imageModel: string | null;
  configuredPort: number | null;
  tuning: Tuning;
  draftAssignments: Record<string, string> | null;
  active: boolean;
  runtime: RuntimeView;
  models: ModelRow[];
}

export interface DraftOption {
  id: string;
  label: string;
  path: string;
  kind: string;
  bytes: number;
}

export interface DraftOptions {
  model: string;
  editable: boolean;
  note: string | null;
  automatic: DraftOption | null;
  options: DraftOption[];
  current: "auto" | "off" | "custom";
  selectedPath: string | null;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolResult {
  callId: string;
  content: string;
}

/// 应用内模型 app_control 档 2 动作提议的变更，等待用户在确认窗里决定。
export interface ToolConfirm {
  confirmId: string;
  threadId: string;
  turnId: string;
  action: string;
  title: string;
  summary: string;
  details: string[];
  restartRequired: boolean;
}

export interface ToolActivity {
  callId: string;
  name: string;
  arguments: string;
  status: "running" | "done";
  result?: string;
}

export interface AttachmentPick {
  path: string;
  kind: "image" | "file" | "code";
  name: string;
}

/// 文件附件：落盘路径 + 显示名；拖入文件的落盘名不透明，显示名单独带一份。
export interface UserAttachment {
  path: string;
  name: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  model: string | null;
  createdAt: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  cachedTokens: number | null;
  finishReason: string | null;
  seconds: number | null;
  tokensPerSecond: number | null;
  firstTokenSeconds: number | null;
  thinkingSeconds: number | null;
  reasoning: string | null;
  streaming: boolean;
  interrupted: boolean;
  error: string | null;
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  toolProtocol: string | null;
  attachmentNames: string[];
  userImagePaths: string[];
  userFiles: UserAttachment[];
  imagePaths: string[];
  imagePath: string | null;
  imageNote: string | null;
  imageSeed?: number | null;
  imageModel?: string | null;
  videoPath: string | null;
  videoNote: string | null;
  speechPaths: string[];
  speechPath: string | null;
  speechNote: string | null;
  model3dPaths: string[];
  model3dNote: string | null;
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  pinnedAt: number | null;
  workspaceId: string | null;
  voiceReplies: boolean;
  messages: ChatMessage[];
}

export interface ChatSnapshot {
  threads: ChatThread[];
  activeThreadId: string | null;
  conversation: ChatMessage[];
}

export interface Workspace {
  path: string;
  name: string;
  sortIndex: number;
  pinnedAt: number | null;
}

export interface DownloadTask {
  id: string;
  engine: string;
  repo: string;
  variant: string | null;
  model: string;
  state:
    | "pending"
    | "downloading"
    | "paused"
    | "done"
    | "failed"
    | "cancelled";
  received: number;
  total: number;
  /// Smoothed transfer rate in bytes per second; 0 before the first sample,
  /// while paused or verifying. Drives the download center's remaining-time
  /// estimate.
  speed: number;
  filesDone: number;
  filesTotal: number;
  destination: string;
  error: string | null;
  shared: string[] | null;
  source: DownloadSource | string | null;
  companion: string | null;
  dedicated: boolean;
  /// A DFlash2 draft head installed beside the models it serves.
  draft: boolean;
  /// This run diffs an installed copy and transfers only changed files.
  updating: boolean;
  /// "verifying" while local files are hashed to decide an update.
  phase: string;
  startedAt: number;
  updatedAt: number;
}

/// One local copy of a Hub repository, with the selection it was downloaded
/// with, so the model square can offer an incremental update.
export interface RepoInstall {
  engine: string | null;
  shared: boolean;
  destination: string;
  variant: string | null;
  companion: string | null;
  source: DownloadSource | string | null;
  complete: boolean;
  modified: number;
  /// Top-level file names of the installed copy.
  files: string[];
  /// Table-shaped files of this copy that could stand in for a companion the
  /// square offers: the manifest's recorded table, then any table-shaped file
  /// the folder holds for a download made without a manifest.
  companionFiles: RepoInstallCompanion[];
}

export interface RepoInstallCompanion {
  /// The manifest's recorded table id; null for a file inferred from disk.
  remote: string | null;
  local: string;
  bytes: number;
  sha256: string | null;
  etag: string | null;
}

export interface Hardware {
  chip: string;
  cpuCores: number;
  memoryBytes: number;
  diskFreeBytes: number;
  platform: string;
}

export interface GatewayView {
  running: boolean;
  port: number;
  baseUrl: string;
  failure: string | null;
}

export interface RateSample {
  at: number;
  tps: number;
}

export interface RequestRecord {
  id: string;
  at: number;
  model: string;
  engine: string;
  protocol: string;
  client: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  firstTokenMs: number | null;
  durationMs: number;
  decodeTps: number | null;
  finishReason: string | null;
  error: string | null;
}

export interface ActiveProgress {
  id: string;
  model: string;
  engine: string;
  protocol: string;
  /// The conversation this request belongs to, when it came from one.
  threadId: string | null;
  startedAt: number;
  /// Phase the engine reports for this request. Splash names every request it
  /// holds: `queued`, `waiting_resources`, `waiting_prefix`, `prefill`,
  /// `decode`, `waiting_mask`. Null when the engine does not list requests.
  enginePhase: string | null;
  tokens: number;
  elapsed: number;
  firstTokenSeconds: number | null;
  tps: number | null;
  /// Total prompt size to prefill; an estimate until the engine reports one.
  promptTokens: number | null;
  promptEstimated: boolean;
  /// Prompt tokens already processed, only when the engine reports it.
  promptProcessed: number | null;
  /// True when the request registered a cancellation token.
  cancellable: boolean;
}

export interface UsageDay {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  /// 前缀缓存命中的输入 token（包含在 promptTokens 里）；老数据缺省为 0。
  cachedTokens?: number;
}

export interface MetricsSnapshot {
  recent: RequestRecord[];
  samples: RateSample[];
  active: ActiveProgress[];
  usage: { days: Record<string, UsageDay> };
  liveTps: number;
}

export interface LogLine {
  seq: number;
  at: number;
  source: string;
  level: "debug" | "info" | "warning" | "error" | string;
  text: string;
}

export interface AppSnapshot {
  version: string;
  supportDir: string;
  logsDir: string;
  hardware: Hardware;
  settings: Settings;
  engines: EngineView[];
  activeEngine: string | null;
  defaultEngine: string | null;
  chat: ChatSnapshot;
  workspaces: Workspace[];
  downloads: DownloadTask[];
  gateway: GatewayView;
  metrics: MetricsSnapshot;
  logs: LogLine[];
  issues: string[];
  startedAt: number;
}

// Process-level knobs only. Every field here must reach the engine's command
// line or an HTTP call in src-tauri; a field the backend never reads is a
// switch the page renders and nothing honors. `Tuning` in engine/manifest.rs
// carries the matching guard.
//
// A setting that belongs to a model rather than to the process is not here —
// oMLX keeps those in its own store, read and written through the model page.
// See docs/model-settings.md.
export interface Tuning {
  mtp?: boolean | null;
  loadMtp?: boolean | null;
  mtpQuantBits?: number | null;
  dflash?: boolean | null;
  draftModel?: string | null;
  maxMemory?: string | null;
  maxContext?: string | null;
  maxConcurrentRequests?: number | null;
  languageOnly?: boolean | null;
  idleReleaseOff?: boolean | null;
  pleMemory?: string | null;
  pleSsdOffload?: boolean | null;
  extraArguments?: string | null;
  prefixCacheDiskGb?: number | null;
}

export interface EngineConfig {
  enabled: boolean;
  version: string | null;
  port: number | null;
  lastModel: string | null;
  autoStart: boolean;
  tuning: Tuning | null;
  draftAssignments: Record<string, string> | null;
}

export interface SendReceipt {
  threadId: string;
  turnId: string;
  workspaceId?: string | null;
  user: ChatMessage;
  assistant: ChatMessage;
}
