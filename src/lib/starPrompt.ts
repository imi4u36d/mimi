// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// 「点个 Star」支持弹窗的本地使用台账：首次启动时间、累计发出消息数、
/// 「以后再说」的静默截止与是否已点过 star。全部记在 localStorage，主窗口
/// 与面板窗口共享同一份计数（发送方在 store 的 send / generateVideo），
/// 不涉及后端。localStorage 在受限环境可能抛异常：所有读写都包在
/// try/catch 里，一旦失败就整体停用弹窗功能（台账不持久，弹窗永不出现），
/// 不影响其他功能。

const STORAGE_KEY = "mimi.starPrompt";

/// 读写任一失败即视为存储不可用；本会话内后续调用全部短路为 null。
let storageBroken = false;

/// 弹窗触发条件：累计发出 20 条消息，或首次启动满 7 天且至少发过 1 条。
const MESSAGE_THRESHOLD = 20;
const ACTIVE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/// 「以后再说」的静默时长：30 天内不再弹出，到期后按触发条件重新评估。
const SNOOZE_MS = 30 * DAY_MS;

export interface StarPromptRecord {
  firstSeenAt: number;
  sentMessages: number;
  /// 0 表示没有静默。
  dismissedUntil: number;
  done: boolean;
}

function read(): StarPromptRecord | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    storageBroken = true;
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StarPromptRecord>;
    if (
      typeof parsed.firstSeenAt !== "number" ||
      typeof parsed.sentMessages !== "number"
    ) {
      return null;
    }
    return {
      firstSeenAt: parsed.firstSeenAt,
      sentMessages: parsed.sentMessages,
      dismissedUntil:
        typeof parsed.dismissedUntil === "number" ? parsed.dismissedUntil : 0,
      done: parsed.done === true,
    };
  } catch {
    // 台账损坏：当作没有数据，下次写入用新台账覆盖，不停用弹窗。
    return null;
  }
}

function write(record: StarPromptRecord) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    storageBroken = true;
  }
}

/// 首次启动时建立台账（记下 firstSeenAt），否则返回现有台账。
/// 存储不可用时返回 null，调用方据此停用弹窗。
export function ensureStarPrompt(): StarPromptRecord | null {
  if (storageBroken) return null;
  const existing = read();
  if (existing) return existing;
  const record: StarPromptRecord = {
    firstSeenAt: Date.now(),
    sentMessages: 0,
    dismissedUntil: 0,
    done: false,
  };
  write(record);
  return storageBroken ? null : record;
}

/// 记一次成功发出的消息（对话或视频），返回更新后的台账。
export function noteMessageSent(): StarPromptRecord | null {
  const record = ensureStarPrompt();
  if (!record) return null;
  const next = { ...record, sentMessages: record.sentMessages + 1 };
  write(next);
  return storageBroken ? null : next;
}

/// 是否应该弹窗：未点过 star、不在静默期，且满足任一触发条件。
export function shouldShowStarPrompt(
  record: StarPromptRecord | null,
  now = Date.now(),
): boolean {
  if (!record || record.done) return false;
  if (now < record.dismissedUntil) return false;
  if (record.sentMessages >= MESSAGE_THRESHOLD) return true;
  return (
    now - record.firstSeenAt >= ACTIVE_DAYS * DAY_MS && record.sentMessages >= 1
  );
}

/// 「点个 Star」：永久标记完成，此后不再弹窗。
export function markStarPromptDone() {
  const record = ensureStarPrompt();
  if (record) write({ ...record, done: true });
}

/// 「以后再说」：静默 30 天。
export function snoozeStarPrompt() {
  const record = ensureStarPrompt();
  if (record) write({ ...record, dismissedUntil: Date.now() + SNOOZE_MS });
}