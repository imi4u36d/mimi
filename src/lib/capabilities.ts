// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { EngineView, ModelRow } from "./types";

/// Matches `engine::runtime::auxiliary_slot`; helper status events carry this
/// suffix so a text engine and its image helper can report independently.
export const IMAGE_SLOT_SUFFIX = "#image";

/// Matches the speech helper slot in `engine::runtime`.
export const SPEECH_SLOT_SUFFIX = "#tts";

/// Image models are a drawing capability, never chat weights. They stay out of
/// the chat model picker and out of every "which model should chat" fallback;
/// the `generate_images` tool resolves them on its own when the model asks.
export function isImageModel(model: ModelRow | undefined | null): boolean {
  return Boolean(model?.capabilities.includes("image"));
}

/// Speech models are a voice capability, never chat weights. The
/// `generate_speech` tool resolves them on its own when the model asks.
export function isSpeechModel(model: ModelRow | undefined | null): boolean {
  return Boolean(
    model?.capabilities.some(
      (capability) => capability === "speech" || capability === "audio",
    ),
  );
}

/// Capability token -> i18n key under the `models` namespace. Tokens mirror
/// the engine manifest; `audio` is the alternate speech token.
export const CAPABILITY_LABEL_KEYS: Record<string, string> = {
  chat: "models.capChat",
  vision: "models.capVision",
  image: "models.capImage",
  video: "models.capVideo",
  speech: "models.capSpeech",
  audio: "models.capSpeech",
  "3d": "models.cap3d",
};

/// Capability i18n keys for a model, de-duplicated and in manifest order
/// (`audio` and `speech` collapse onto the same label).
export function capabilityLabelKeys(
  model: Pick<ModelRow, "capabilities"> | undefined | null,
): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const capability of model?.capabilities ?? []) {
    const key = CAPABILITY_LABEL_KEYS[capability];
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

/// Helper-only engines such as NUOMI serve a tool capability (`3d`) and must
/// never become the active/default conversation engine or auto-start with MIMI.
export function isChatEngine(
  engine: Pick<EngineView, "capabilities"> | undefined | null,
): boolean {
  return Boolean(engine?.capabilities.includes("chat"));
}
