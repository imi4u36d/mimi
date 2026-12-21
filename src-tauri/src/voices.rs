// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Built-in voices for MIMI's speech synthesis.
//!
//! The app speaks with its built-in brand voice. `voices.json` is read-only
//! legacy data: it only feeds [`resolve_active_voice`], so a voice picked by
//! an older version keeps working. There is no preset management surface.

use std::path::Path;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::logs::now_seconds;
use crate::paths::Paths;
use crate::state::AppState;

pub const DEFAULT_VOICE_ID: &str = "mimi-official";
const DEFAULT_SAMPLE_TEXT: &str = "晚上好，今天想聊点什么？";
const VALID_GENDERS: &[&str] = &["female", "male", "other"];

const MAX_NAME_CHARS: usize = 32;
const MAX_TAGLINE_CHARS: usize = 80;
const MAX_STYLE_CHARS: usize = 1200;
const MAX_VOICE_CHARS: usize = 64;
const MAX_SAMPLE_TEXT_CHARS: usize = 240;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VoicePreset {
    pub id: String,
    pub name: String,
    pub gender: String,
    pub tagline: String,
    pub style: String,
    pub voice: Option<String>,
    pub seed: Option<u64>,
    pub sample_text: String,
    pub builtin: bool,
    pub created_at: f64,
    pub updated_at: f64,
}

impl Default for VoicePreset {
    fn default() -> Self {
        let now = now_seconds();
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            name: String::new(),
            gender: "female".into(),
            tagline: String::new(),
            style: String::new(),
            voice: None,
            seed: None,
            sample_text: DEFAULT_SAMPLE_TEXT.into(),
            builtin: false,
            created_at: now,
            updated_at: now,
        }
    }
}

fn builtin_voices() -> Vec<VoicePreset> {
    let base_time = 1.0;
    vec![
        VoicePreset {
            id: DEFAULT_VOICE_ID.into(),
            name: "咪咪娘".into(),
            gender: "female".into(),
            tagline: "清甜 · 灵动 · 猫系".into(),
            style: crate::settings::DEFAULT_SPEECH_STYLE.into(),
            voice: None,
            seed: Some(9_000_127),
            sample_text: "主人回来啦？今天想陪你聊点什么呀？".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "yujie".into(),
            name: "御姐".into(),
            gender: "female".into(),
            tagline: "低沉 · 沙哑 · 慢".into(),
            style: "体现四十岁左右成熟御姐的声音：女中音，音色低沉宽厚，胸腔共鸣明显，带一点沙哑烟嗓，语速缓慢从容，不要少女感。".into(),
            voice: None,
            seed: None,
            sample_text: DEFAULT_SAMPLE_TEXT.into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "loli".into(),
            name: "萝莉".into(),
            gender: "female".into(),
            tagline: "偏高 · 起伏明显 · 软萌".into(),
            style: "体现撒娇稚嫩的萝莉女声，音调偏高且起伏明显，营造出黏人、做作又刻意卖萌的听觉效果。".into(),
            voice: None,
            seed: None,
            sample_text: "哥哥，你今天怎么这么晚才来陪我聊天呀？".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "gentle".into(),
            name: "温柔".into(),
            gender: "female".into(),
            tagline: "柔和 · 亲切 · 偏慢".into(),
            style: "体现温柔知性的成年女声，音色柔和干净，语气亲切自然，语速偏慢，像在耳边轻声聊天。".into(),
            voice: None,
            seed: None,
            sample_text: "别着急，慢慢说，我一直在听呢。".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "cool".into(),
            name: "清冷".into(),
            gender: "female".into(),
            tagline: "偏冷 · 克制 · 利落".into(),
            style: "体现清冷干练的成年女声，音色偏冷、质感清晰，语调平稳克制，语速干净利落，不带多余的情绪起伏。".into(),
            voice: None,
            seed: None,
            sample_text: "重点只有三个，我直接跟你说。".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "anchor-female".into(),
            name: "播报".into(),
            gender: "female".into(),
            tagline: "标准 · 清晰 · 大气".into(),
            style: "体现专业播音女声，标准普通话，吐字清晰、气息稳定，语调自然大气，适合新闻和旁白。".into(),
            voice: None,
            seed: None,
            sample_text: "欢迎收听，接下来为您带来今天的重点内容。".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "deep-male".into(),
            name: "低沉".into(),
            gender: "male".into(),
            tagline: "厚实 · 磁性 · 慢".into(),
            style: "体现低沉磁性的成熟男声：低音区，音色厚实温暖，语速从容偏慢，语调平稳，吐字清晰自然。".into(),
            voice: None,
            seed: None,
            sample_text: "夜深了，坐下来歇口气吧。".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "youth-male".into(),
            name: "青年".into(),
            gender: "male".into(),
            tagline: "清朗 · 自然 · 轻松".into(),
            style: "体现二十多岁的青年男性，男中音：音色清朗干净，语速适中，语气轻松自然，像日常聊天。".into(),
            voice: None,
            seed: None,
            sample_text: "嗨，今天过得怎么样？有什么新鲜事吗？".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
        VoicePreset {
            id: "anchor-male".into(),
            name: "播音".into(),
            gender: "male".into(),
            tagline: "标准 · 浑厚 · 稳重".into(),
            style: "体现专业播音男声：标准普通话，中低音区，气息稳定，吐字清晰，语调稳重自然，适合新闻和旁白。".into(),
            voice: None,
            seed: None,
            sample_text: "现在开始为您播报，请注意以下重要信息。".into(),
            builtin: true,
            created_at: base_time,
            updated_at: base_time,
        },
    ]
}

fn truncate_chars(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

fn normalize_gender(raw: &str) -> String {
    let trimmed = raw.trim().to_ascii_lowercase();
    if VALID_GENDERS.contains(&trimmed.as_str()) {
        trimmed
    } else if raw.contains('男') {
        "male".into()
    } else if raw.contains('女') {
        "female".into()
    } else {
        "other".into()
    }
}

fn normalize_voice(mut preset: VoicePreset) -> VoicePreset {
    if preset.id.trim().is_empty() {
        preset.id = uuid::Uuid::new_v4().to_string();
    } else {
        preset.id = preset.id.trim().to_string();
    }
    preset.name = truncate_chars(&preset.name, MAX_NAME_CHARS);
    preset.gender = normalize_gender(&preset.gender);
    preset.tagline = truncate_chars(&preset.tagline, MAX_TAGLINE_CHARS);
    preset.style = truncate_chars(&preset.style, MAX_STYLE_CHARS);
    preset.voice = preset
        .voice
        .as_deref()
        .map(|value| truncate_chars(value, MAX_VOICE_CHARS))
        .filter(|value| !value.is_empty());
    preset.seed = preset.seed.filter(|seed| *seed > 0);
    let sample = truncate_chars(&preset.sample_text, MAX_SAMPLE_TEXT_CHARS);
    preset.sample_text = if sample.is_empty() {
        DEFAULT_SAMPLE_TEXT.into()
    } else {
        sample
    };
    preset
}

fn insert_builtin_in_order(items: &mut Vec<VoicePreset>, preset: VoicePreset) {
    let order = builtin_voices();
    let Some(rank) = order.iter().position(|item| item.id == preset.id) else {
        items.push(preset);
        return;
    };
    let insert_at = items
        .iter()
        .position(|item| {
            order
                .iter()
                .position(|candidate| candidate.id == item.id)
                .is_none_or(|existing_rank| existing_rank > rank)
        })
        .unwrap_or(items.len());
    items.insert(insert_at, preset);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct VoiceDisk {
    version: u32,
    items: Vec<VoicePreset>,
    /// Built-in ids the user deleted in an older version. Honoured so `load`
    /// does not resurrect them.
    deleted_builtins: Vec<String>,
}

impl Default for VoiceDisk {
    fn default() -> Self {
        Self {
            version: 2,
            items: Vec::new(),
            deleted_builtins: Vec::new(),
        }
    }
}

/// Read-only view of the voice presets on disk. Speech synthesis resolves the
/// active voice through [`resolve_active_voice`]; nothing writes this store.
pub struct VoiceStore {
    items: Mutex<Vec<VoicePreset>>,
}

impl VoiceStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.voices_file();
        let builtins = builtin_voices();
        let mut items = match std::fs::read_to_string(&path) {
            Ok(raw) => match serde_json::from_str::<VoiceDisk>(&raw) {
                Ok(disk) => {
                    let mut deleted: Vec<String> = disk
                        .deleted_builtins
                        .into_iter()
                        .map(|id| id.trim().to_string())
                        .filter(|id| !id.is_empty())
                        .collect();
                    deleted.sort();
                    deleted.dedup();
                    // The default brand voice is protected: a tombstone can
                    // never silence speech synthesis.
                    deleted.retain(|id| id != DEFAULT_VOICE_ID);
                    let mut existing: Vec<VoicePreset> = disk
                        .items
                        .into_iter()
                        .map(normalize_voice)
                        .filter(|item| !item.name.is_empty())
                        .collect();
                    for preset in &builtins {
                        if !existing.iter().any(|item| item.id == preset.id)
                            && !deleted.iter().any(|id| id == &preset.id)
                        {
                            insert_builtin_in_order(&mut existing, preset.clone());
                        }
                    }
                    existing
                }
                Err(error) => {
                    // Keep the unparseable file (and any custom voices in it)
                    // instead of overwriting it with the built-ins.
                    quarantine_corrupt(&path, &error);
                    builtins
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => builtins,
            Err(error) => {
                eprintln!("读取音色预设文件失败（{}）：{error}", path.display());
                builtins
            }
        };
        if items.is_empty() {
            items = builtin_voices();
        }
        Self {
            items: Mutex::new(items),
        }
    }

    pub fn get(&self, id: &str) -> Option<VoicePreset> {
        self.items.lock().iter().find(|item| item.id == id).cloned()
    }
}

/// Moves an unparseable voices file aside so its contents stay recoverable.
fn quarantine_corrupt(path: &Path, error: &serde_json::Error) {
    let backup = path.with_extension("corrupt");
    match std::fs::rename(path, &backup) {
        Ok(()) => eprintln!(
            "音色预设文件解析失败（{error}），已备份到 {}",
            backup.display()
        ),
        Err(rename_error) => eprintln!(
            "音色预设文件解析失败（{error}），备份到 {} 也失败：{rename_error}",
            backup.display()
        ),
    }
}

/// Resolve the active voice preset when `settings.active_voice_id` still
/// matches `settings.speech_style` (or `speech_style` is empty). Manual edits
/// to `speechStyle` that diverge from the preset are respected without being
/// overridden by a stale preset's `voice` or `seed`.
pub fn resolve_active_voice(state: &AppState) -> Option<VoicePreset> {
    let (active_id, speech_style) = {
        let settings = state.settings.read();
        (
            settings.value.active_voice_id.clone(),
            settings.value.speech_style.trim().to_string(),
        )
    };
    let id = active_id?;
    let preset = state.voices.get(&id)?;
    if speech_style.is_empty() || preset.style.trim() == speech_style {
        Some(preset)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_paths() -> Paths {
        let root = std::env::temp_dir().join(format!("flashcat-voices-{}", uuid::Uuid::new_v4()));
        Paths {
            home: root.clone(),
            support: root.join("support"),
            logs: root.join("logs"),
        }
    }

    #[test]
    fn load_serves_the_builtin_voices_without_touching_disk() {
        let paths = temp_paths();
        let store = VoiceStore::load(&paths);
        let default_voice = store.get(DEFAULT_VOICE_ID).unwrap();
        assert_eq!(default_voice.name, "咪咪娘");
        assert_eq!(default_voice.style, crate::settings::DEFAULT_SPEECH_STYLE);
        assert_eq!(default_voice.seed, Some(9_000_127));
        assert!(store.get("yujie").is_some());
        // The store is read-only: a missing file stays missing.
        assert!(!paths.voices_file().exists());
        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn load_keeps_legacy_choices_and_respects_tombstones() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let old_builtin = builtin_voices()
            .into_iter()
            .find(|item| item.id == "yujie")
            .unwrap();
        let custom = VoicePreset {
            id: "custom-voice".into(),
            name: "自定义".into(),
            style: "测试".into(),
            ..Default::default()
        };
        let disk = VoiceDisk {
            version: 1,
            items: vec![old_builtin, custom],
            deleted_builtins: vec!["loli".into(), DEFAULT_VOICE_ID.into()],
        };
        let written = serde_json::to_string_pretty(&disk).unwrap();
        std::fs::write(paths.voices_file(), &written).unwrap();

        let store = VoiceStore::load(&paths);
        // The tombstoned default brand voice is protected and still serves.
        assert!(store.get(DEFAULT_VOICE_ID).is_some());
        assert!(store.get("loli").is_none());
        // A legacy custom voice survives; built-ins missing from the file join.
        assert!(store.get("custom-voice").is_some());
        assert!(store.get("yujie").is_some());
        assert!(store.get("gentle").is_some());
        // Read-only: the file on disk is untouched.
        assert_eq!(
            std::fs::read_to_string(paths.voices_file()).unwrap(),
            written
        );
        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn corrupt_voices_file_is_quarantined_instead_of_reseeded() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let path = paths.voices_file();
        let broken = r#"{"version":1,"items":[{"id":"custom-voice","name":"我的"#;
        std::fs::write(&path, broken).unwrap();

        let store = VoiceStore::load(&paths);
        // Built-ins still serve in memory, but the file (and the custom voices
        // inside it) is not overwritten by the seed set.
        assert!(store.get(DEFAULT_VOICE_ID).is_some());
        assert!(!path.exists());
        assert_eq!(
            std::fs::read_to_string(path.with_extension("corrupt")).unwrap(),
            broken
        );

        let _ = std::fs::remove_dir_all(paths.home);
    }
}
