// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo
// Namespace: logs — flat key -> string. zh is the source of truth.
export default {
  // Source filter options
  sourceAll: "全部日志",
  sourceGateway: "网关",
  sourceControl: "控制接口",
  sourceApp: "应用",
  // Level filter
  levelAll: "全部 ({{count}})",
  levelInfo: "提示 ({{count}})",
  levelWarning: "警告 ({{count}})",
  levelError: "错误 ({{count}})",
  // Toolbar
  pageDetail: "实时查看引擎、网关与应用的运行输出",
  searchPlaceholder: "搜索日志…",
  copyDirPath: "复制日志目录路径",
  dirCopied: "日志目录已复制",
  resume: "继续",
  pause: "暂停",
  clearLogs: "清空日志",
  lineCount: "{{count}} 行",
  // Line expand/collapse
  expand: "展开",
  collapse: "收起",
  // Empty states
  noMatchLines: "没有匹配的日志行",
  waitingForEngine: "等待引擎日志",
  adjustFilters: "调整筛选条件或清空搜索关键词。",
  engineLogsHint: "启动引擎后，日志会实时出现在这里。",
  // Jump-to-top button
  backToTop: "回到顶部 · LIVE",
  // Clear confirmation modal
  cancel: "取消",
  clear: "清空",
  clearConfirmAll: "会清空全部来源的内存缓冲和对应的日志文件，无法恢复。",
  clearConfirmSource: "会清空 {{source}} 的内存缓冲和对应的日志文件，无法恢复。",
  cleared: "日志已清空",
};