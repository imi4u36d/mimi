// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeSet;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::paths::Paths;

pub const DEFAULT_GATEWAY_PORT: u16 = 9000;
const SETTINGS_VERSION: u32 = 2;
const LEGACY_DEFAULT_SPEECH_STYLE: &str =
    "体现四十岁左右成熟御姐的声音：女中音，音色低沉宽厚，胸腔共鸣明显，带一点沙哑烟嗓，语速缓慢从容，不要少女感。";

/// Default spoken voice for 咪咪娘. VoiceDesign checkpoints take the timbre from
/// free-form instructions, so this text is both the fallback and what the
/// settings page edits.
pub const DEFAULT_SPEECH_STYLE: &str =
    "体现咪咪娘的声音：年轻灵动的少女声线，音色清甜柔软、明亮干净，带一点猫系慵懒和俏皮感；平时语速轻快自然，陪伴时柔和松弛，认真处理技术问题时吐字清晰利落，不要机械播音腔，不要过度幼态。";

#[derive(Debug, Clone, Serialize, Deserialize)]
// serde 默认忽略未知键：老设置文件里的 enabled_plugins 等已删字段不会导致整份拒绝。
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub settings_version: u32,
    pub appearance: String,
    pub accent_preset: String,
    pub accent_seed: Option<u32>,
    pub gateway_port: u16,
    /// 网关对外提供的模型 id 白名单。`None` = 全部已安装模型都对外开放
    /// （默认，兼容旧配置）；`Some([])` = 一个都不对外提供；其它值只开放
    /// 列出的 id。网关在每个请求上实时读取，修改不需要重启。
    #[serde(default)]
    pub gateway_exposed_models: Option<Vec<String>>,
    pub auto_start_engine: bool,
    pub launch_at_login: bool,
    /// Where the app shows an icon outside its window: `"dock"` keeps only the
    /// Dock icon, `"dock+menubar"` also puts one in the macOS menu bar, and
    /// `"menubar"` drops the Dock icon and keeps only the menu bar item. The
    /// menu bar item is created either way and shown or hidden at runtime, so
    /// flipping this does not need a restart.
    pub tray_icon: String,
    /// What the menu bar item carries: `"icon"` shows the icon alone,
    /// `"icon+speed"` puts the active engine's prefill / decode rate beside
    /// it, and `"speed"` replaces the icon with the rate. With no rate to
    /// show, `"speed"` falls back to the icon so the item stays visible and
    /// its menu stays reachable.
    pub tray_content: String,
    pub default_engine: Option<String>,
    pub default_model: Option<String>,
    pub temperature: f64,
    pub top_p: f64,
    pub top_k: i64,
    pub min_p: f64,
    pub presence_penalty: f64,
    pub repetition_penalty: f64,
    pub max_tokens: i64,
    pub thinking_mode: String,
    pub reasoning_effort: String,
    pub system_prompt: String,
    pub hf_endpoint: String,
    pub hf_token: String,
    pub hub_source: String,
    pub chat_column_width: f64,
    pub last_page: String,
    pub reduce_motion: bool,
    pub active_voice_id: Option<String>,
    /// VoiceDesign instructions for the default spoken voice. Empty falls back
    /// to [`DEFAULT_SPEECH_STYLE`].
    pub speech_style: String,
    /// First-run guide state: `"pending"` shows the three-step onboarding card
    /// on Overview; `"done"` / `"dismissed"` never show it again. Settings files
    /// written before settings_version 2 migrate to `"done"` so upgrades stay quiet.
    pub onboarding: String,
    /// Hides the chat page: the page switcher drops the chat option and the
    /// overview's "go to chat" button disappears. ⌘N still creates a chat.
    #[serde(default)]
    pub hide_chat_page: bool,
    /// 三价折算（¥ / 百万 token）：概览「已省钱」与近 7 日活跃按它们估算。
    /// 0 = 未设置：卡片显示破折号并指向本设置。命中缓存的输入按
    /// `input_price × cache_discount` 计（折扣 0 = 命中免费）。
    #[serde(default)]
    pub input_price: f64,
    #[serde(default)]
    pub output_price: f64,
    #[serde(default)]
    pub cache_discount: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            settings_version: SETTINGS_VERSION,
            appearance: "system".into(),
            accent_preset: "ember".into(),
            accent_seed: None,
            gateway_port: DEFAULT_GATEWAY_PORT,
            gateway_exposed_models: None,
            auto_start_engine: false,
            launch_at_login: false,
            tray_icon: "dock+menubar".into(),
            tray_content: "icon".into(),
            default_engine: None,
            default_model: None,
            temperature: 1.0,
            top_p: 0.95,
            top_k: 20,
            min_p: 0.0,
            presence_penalty: 0.0,
            repetition_penalty: 1.0,
            max_tokens: 0,
            thinking_mode: "on".into(),
            reasoning_effort: "medium".into(),
            system_prompt: String::new(),
            hf_endpoint: String::new(),
            hf_token: String::new(),
            hub_source: "huggingFace".into(),
            chat_column_width: 780.0,
            last_page: "overview".into(),
            reduce_motion: false,
            active_voice_id: Some(crate::voices::DEFAULT_VOICE_ID.into()),
            speech_style: DEFAULT_SPEECH_STYLE.into(),
            onboarding: "pending".into(),
            hide_chat_page: false,
            input_price: 0.0,
            output_price: 0.0,
            cache_discount: 0.0,
        }
    }
}

impl Settings {
    pub fn effective_reasoning_effort(&self) -> Option<&'static str> {
        match self.thinking_mode.as_str() {
            "off" => Some("none"),
            _ => Some(match self.reasoning_effort.as_str() {
                "low" => "low",
                "high" => "high",
                "xhigh" => "xhigh",
                _ => "medium",
            }),
        }
    }

    pub fn hf_base(&self) -> &str {
        let trimmed = self.hf_endpoint.trim();
        if trimmed.is_empty() {
            "https://huggingface.co"
        } else {
            trimmed
        }
    }

    fn migrate_legacy_defaults(&mut self) {
        if self.settings_version >= SETTINGS_VERSION {
            return;
        }
        let used_legacy_voice = self
            .active_voice_id
            .as_deref()
            .map(str::trim)
            .is_some_and(|id| id == "yujie")
            && self.speech_style.trim() == LEGACY_DEFAULT_SPEECH_STYLE;
        if used_legacy_voice || self.speech_style.trim().is_empty() {
            self.active_voice_id = Some(crate::voices::DEFAULT_VOICE_ID.into());
            self.speech_style = DEFAULT_SPEECH_STYLE.into();
        }
        // The onboarding field arrived with settings_version 2: older files
        // predate the guide, so mark it done instead of surprising existing
        // users with a checklist card after the upgrade.
        if self.settings_version < 2 {
            self.onboarding = "done".into();
        }
        self.settings_version = SETTINGS_VERSION;
    }

    pub(crate) fn clamp(&mut self) {
        self.migrate_legacy_defaults();
        if let Some(models) = self.gateway_exposed_models.take() {
            let mut seen = BTreeSet::new();
            self.gateway_exposed_models = Some(
                models
                    .into_iter()
                    .map(|model| model.trim().to_string())
                    .filter(|model| !model.is_empty() && seen.insert(model.clone()))
                    .collect(),
            );
        }
        if !matches!(self.appearance.as_str(), "system" | "light" | "dark") {
            self.appearance = "system".into();
        }
        // 旧预设 id 保留以兼容已有 settings.json（前端读取时映射到 midou
        // 预设）；新 id 是 midou 的 data-accent 预设，原样保存落盘。
        if !matches!(
            self.accent_preset.as_str(),
            "iconOrange"
                | "peach"
                | "rose"
                | "teal"
                | "indigo"
                | "violet"
                | "custom"
                | "ember"
                | "cobalt"
                | "emerald"
                | "cyan"
                | "graphite"
        ) {
            self.accent_preset = "ember".into();
        }
        if !matches!(self.tray_icon.as_str(), "dock" | "dock+menubar" | "menubar") {
            self.tray_icon = "dock+menubar".into();
        }
        if !matches!(self.tray_content.as_str(), "icon" | "icon+speed" | "speed") {
            self.tray_content = "icon".into();
        }
        // Fail closed: an unreadable guide state must never pop the card.
        if !matches!(self.onboarding.as_str(), "pending" | "done" | "dismissed") {
            self.onboarding = "done".into();
        }
        // 三价只用于展示折算：NaN / 负数一律归零（0 = 未设置）；折扣限在 0–1。
        self.input_price = if self.input_price.is_finite() {
            self.input_price.clamp(0.0, 100_000.0)
        } else {
            0.0
        };
        self.output_price = if self.output_price.is_finite() {
            self.output_price.clamp(0.0, 100_000.0)
        } else {
            0.0
        };
        self.cache_discount = if self.cache_discount.is_finite() {
            self.cache_discount.clamp(0.0, 1.0)
        } else {
            0.0
        };
        if self.gateway_port == 0 {
            self.gateway_port = DEFAULT_GATEWAY_PORT;
        }
        self.temperature = self.temperature.clamp(0.0, 2.0);
        // Splash refuses a top_p of 0 and a repetition penalty of 0, so the
        // stored values stay inside what every installed engine accepts.
        self.top_p = self.top_p.clamp(0.01, 1.0);
        self.top_k = self.top_k.clamp(0, 1000);
        self.min_p = self.min_p.clamp(0.0, 1.0);
        self.presence_penalty = self.presence_penalty.clamp(-2.0, 2.0);
        self.repetition_penalty = self.repetition_penalty.clamp(0.1, 2.0);
        self.max_tokens = self.max_tokens.max(0);
        if self.thinking_mode != "off" {
            self.thinking_mode = "on".into();
        }
        if !matches!(
            self.reasoning_effort.as_str(),
            "low" | "medium" | "high" | "xhigh"
        ) {
            self.reasoning_effort = "medium".into();
        }
        self.chat_column_width = self.chat_column_width.clamp(560.0, 1100.0);
        if self.hf_endpoint.trim().is_empty() {
            self.hf_endpoint = String::new();
        }
        self.hub_source = match crate::hub::normalized_source(&self.hub_source) {
            "hfMirror" => "hfMirror".into(),
            "modelScope" => "modelScope".into(),
            _ => "huggingFace".into(),
        };
        self.active_voice_id = self
            .active_voice_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToString::to_string);
    }
}

#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
    pub value: Settings,
}

impl SettingsStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.settings_file();
        // 旧版本按 umask 落盘，已有安装可能仍是 0644：加载时收紧到 0600，
        // 覆盖用户不改设置、永不触发重写的情况；损坏隔离的 .corrupt 也一并受益。
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        // An unreadable or corrupt file keeps its bytes around under `.corrupt`
        // instead of being silently reset and later overwritten by the first save.
        let (mut value, should_save) = match std::fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<Settings>(&text) {
                Ok(settings) => {
                    let needs_migration = settings.settings_version < SETTINGS_VERSION;
                    (settings, needs_migration)
                }
                Err(error) => {
                    quarantine_corrupt(&path, &error);
                    (Settings::default(), false)
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                (Settings::default(), false)
            }
            Err(error) => {
                eprintln!("读取设置文件失败（{}）：{error}", path.display());
                (Settings::default(), false)
            }
        };
        value.clamp();
        let store = Self { path, value };
        if should_save {
            if let Err(error) = store.persist(&store.value) {
                eprintln!("保存迁移后的设置失败：{error}");
            }
        }
        store
    }

    pub fn update(&mut self, next: Settings) -> Result<Settings, String> {
        let mut next = next;
        next.clamp();
        // Persist first: a failed write must not leave the in-memory value ahead
        // of the file, or the next successful save would leak it to disk.
        self.persist(&next)?;
        self.value = next.clone();
        Ok(next)
    }

    fn persist(&self, value: &Settings) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let text = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
        let temp = self.path.with_extension("tmp");
        // 旧版本崩溃可能留下 0644 的 temp：truncate 打开会沿用旧权限，先删除再新建。
        let _ = std::fs::remove_file(&temp);
        // settings.json 含 HF token 等敏感字段：与 control.json 同样按 0600 落盘。
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&temp)
            .map_err(|error| error.to_string())?;
        use std::io::Write;
        file.write_all(text.as_bytes())
            .map_err(|error| error.to_string())?;
        drop(file);
        std::fs::rename(&temp, &self.path).map_err(|error| {
            let _ = std::fs::remove_file(&temp);
            error.to_string()
        })
    }
}

/// Moves an unparseable settings file aside so its contents stay recoverable.
fn quarantine_corrupt(path: &Path, error: &serde_json::Error) {
    let backup = path.with_extension("corrupt");
    match std::fs::rename(path, &backup) {
        Ok(()) => eprintln!(
            "设置文件解析失败（{error}），已备份到 {} 并改用默认设置",
            backup.display()
        ),
        Err(rename_error) => eprintln!(
            "设置文件解析失败（{error}），备份到 {} 也失败：{rename_error}",
            backup.display()
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        Settings, SettingsStore, DEFAULT_SPEECH_STYLE, LEGACY_DEFAULT_SPEECH_STYLE,
        SETTINGS_VERSION,
    };

    #[test]
    fn default_thinking_mode_is_on_medium() {
        let settings = Settings::default();
        assert_eq!(settings.thinking_mode, "on");
        assert_eq!(settings.reasoning_effort, "medium");
        assert_eq!(settings.effective_reasoning_effort(), Some("medium"));
    }

    #[test]
    fn sampling_defaults_follow_the_published_values() {
        let settings = Settings::default();
        assert_eq!(settings.temperature, 1.0);
        assert_eq!(settings.top_p, 0.95);
        assert_eq!(settings.top_k, 20);
        assert_eq!(settings.min_p, 0.0);
        assert_eq!(settings.presence_penalty, 0.0);
        assert_eq!(settings.repetition_penalty, 1.0);
    }

    #[test]
    fn legacy_settings_gain_the_new_sampling_defaults() {
        let legacy: Settings =
            serde_json::from_str(r#"{"temperature":0.7,"topP":0.95,"maxTokens":0}"#).unwrap();
        // A value the file already holds is kept; only the new fields default.
        assert_eq!(legacy.temperature, 0.7);
        assert_eq!(legacy.top_k, 20);
        assert_eq!(legacy.min_p, 0.0);
        assert_eq!(legacy.presence_penalty, 0.0);
        assert_eq!(legacy.repetition_penalty, 1.0);
        assert_eq!(
            legacy.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );
        assert_eq!(legacy.speech_style, DEFAULT_SPEECH_STYLE);
        assert_eq!(legacy.settings_version, 0);
    }

    #[test]
    fn gateway_exposed_models_defaults_to_all_and_dedupes_the_allowlist() {
        let settings = Settings::default();
        assert!(settings.gateway_exposed_models.is_none());

        let legacy: Settings = serde_json::from_str(r#"{"gatewayPort":9000}"#).unwrap();
        assert!(legacy.gateway_exposed_models.is_none());

        let mut settings = Settings {
            gateway_exposed_models: Some(vec![" a ".into(), "".into(), "b".into(), "a".into()]),
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(
            settings.gateway_exposed_models,
            Some(vec!["a".into(), "b".into()])
        );

        let mut none = Settings {
            gateway_exposed_models: Some(Vec::new()),
            ..Default::default()
        };
        none.clamp();
        assert_eq!(none.gateway_exposed_models, Some(Vec::new()));
    }

    #[test]
    fn clamp_accepts_only_the_known_tray_icon_modes() {
        let mut settings = Settings {
            tray_icon: "menubar-only".into(),
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.tray_icon, "dock+menubar");

        let dock = Settings {
            tray_icon: "dock".into(),
            ..Default::default()
        };
        assert_eq!(dock.tray_icon, "dock");
        let menubar = Settings {
            tray_icon: "menubar".into(),
            ..Default::default()
        };
        assert_eq!(menubar.tray_icon, "menubar");
        assert_eq!(Settings::default().tray_icon, "dock+menubar");
    }

    #[test]
    fn clamp_accepts_only_the_known_tray_content_modes() {
        let mut settings = Settings {
            tray_content: "icon+speed+kv".into(),
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.tray_content, "icon");

        for mode in ["icon", "icon+speed", "speed"] {
            let mut kept = Settings {
                tray_content: mode.into(),
                ..Default::default()
            };
            kept.clamp();
            assert_eq!(kept.tray_content, mode);
        }
        assert_eq!(Settings::default().tray_content, "icon");
    }

    #[test]
    fn clamp_keeps_sampling_values_servable() {
        let mut settings = Settings {
            temperature: 9.0,
            top_p: 0.0,
            top_k: -4,
            min_p: 2.0,
            presence_penalty: -5.0,
            repetition_penalty: 0.0,
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.temperature, 2.0);
        assert_eq!(settings.top_p, 0.01);
        assert_eq!(settings.top_k, 0);
        assert_eq!(settings.min_p, 1.0);
        assert_eq!(settings.presence_penalty, -2.0);
        assert_eq!(settings.repetition_penalty, 0.1);
    }

    #[test]
    fn clamp_migrates_automatic_and_normalizes_effort() {
        let mut legacy = Settings {
            thinking_mode: "automatic".into(),
            reasoning_effort: "unknown".into(),
            ..Default::default()
        };
        legacy.clamp();
        assert_eq!(legacy.thinking_mode, "on");
        assert_eq!(legacy.reasoning_effort, "medium");

        let mut off = Settings {
            thinking_mode: "off".into(),
            reasoning_effort: "high".into(),
            ..Default::default()
        };
        off.clamp();
        assert_eq!(off.thinking_mode, "off");
        assert_eq!(off.reasoning_effort, "high");
    }

    #[test]
    fn effective_reasoning_effort_maps_all_levels() {
        let mut settings = Settings {
            thinking_mode: "off".into(),
            ..Default::default()
        };
        assert_eq!(settings.effective_reasoning_effort(), Some("none"));

        settings.thinking_mode = "on".into();
        for effort in ["low", "medium", "high", "xhigh"] {
            settings.reasoning_effort = effort.into();
            assert_eq!(settings.effective_reasoning_effort(), Some(effort));
        }
    }

    #[test]
    fn active_voice_id_defaults_to_mimi_and_clamps_blank() {
        let defaults = Settings::default();
        assert_eq!(
            defaults.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );

        let legacy: Settings = serde_json::from_str(r#"{"speechStyle":"custom"}"#).unwrap();
        assert_eq!(
            legacy.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );

        let mut blank = Settings {
            active_voice_id: Some("   ".into()),
            ..Default::default()
        };
        blank.clamp();
        assert_eq!(blank.active_voice_id, None);

        let mut valid = Settings {
            active_voice_id: Some(" gentle ".into()),
            ..Default::default()
        };
        valid.clamp();
        assert_eq!(valid.active_voice_id.as_deref(), Some("gentle"));
    }

    #[test]
    fn legacy_defaults_migrate_once_and_custom_choices_survive() {
        let legacy = serde_json::json!({
            "activeVoiceId": "yujie",
            "speechStyle": LEGACY_DEFAULT_SPEECH_STYLE,
            "settingsVersion": 0,
        });
        let mut migrated: Settings = serde_json::from_value(legacy).unwrap();
        migrated.clamp();
        assert_eq!(
            migrated.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );
        assert_eq!(migrated.speech_style, DEFAULT_SPEECH_STYLE);
        assert_eq!(migrated.settings_version, SETTINGS_VERSION);

        // Once migrated, explicitly choosing the old preset must stick.
        migrated.active_voice_id = Some("yujie".into());
        migrated.speech_style = LEGACY_DEFAULT_SPEECH_STYLE.into();
        migrated.clamp();
        assert_eq!(migrated.active_voice_id.as_deref(), Some("yujie"));
        assert_eq!(migrated.speech_style, LEGACY_DEFAULT_SPEECH_STYLE);

        let legacy_custom = serde_json::json!({
            "activeVoiceId": "loli",
            "speechStyle": "萝莉音色",
            "settingsVersion": 0,
        });
        let mut custom: Settings = serde_json::from_value(legacy_custom).unwrap();
        custom.clamp();
        assert_eq!(custom.active_voice_id.as_deref(), Some("loli"));
        assert_eq!(custom.speech_style, "萝莉音色");
    }

    #[test]
    fn loading_legacy_settings_persists_the_migration_and_drops_old_assistant() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let legacy = serde_json::json!({
            "activeVoiceId": "yujie",
            "speechStyle": LEGACY_DEFAULT_SPEECH_STYLE,
            "assistantIdentity": {
                "name": "小闪",
                "imageSeed": 20260421,
                "referenceImages": ["/missing/old.png"]
            }
        });
        std::fs::write(
            paths.settings_file(),
            serde_json::to_string_pretty(&legacy).unwrap(),
        )
        .unwrap();

        let store = SettingsStore::load(&paths);
        assert_eq!(
            store.value.active_voice_id.as_deref(),
            Some(crate::voices::DEFAULT_VOICE_ID)
        );
        assert_eq!(store.value.settings_version, SETTINGS_VERSION);

        let persisted: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(paths.settings_file()).unwrap()).unwrap();
        assert_eq!(persisted["settingsVersion"], SETTINGS_VERSION);
        assert!(persisted.get("assistantIdentity").is_none());

        let _ = std::fs::remove_dir_all(paths.home);
    }

    fn temp_paths() -> crate::paths::Paths {
        let root = std::env::temp_dir().join(format!("flashcat-settings-{}", uuid::Uuid::new_v4()));
        crate::paths::Paths {
            home: root.clone(),
            support: root.join("support"),
            logs: root.join("logs"),
        }
    }

    #[test]
    fn corrupt_settings_file_is_quarantined_instead_of_reset_in_place() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let path = paths.settings_file();
        let broken = r#"{"temperature":0.7,"topP":"#;
        std::fs::write(&path, broken).unwrap();

        let store = SettingsStore::load(&paths);
        assert_eq!(store.value.temperature, Settings::default().temperature);
        // The unparseable bytes stay recoverable and the live file is gone, so
        // no later save can overwrite what the user had.
        assert!(!path.exists());
        assert_eq!(
            std::fs::read_to_string(path.with_extension("corrupt")).unwrap(),
            broken
        );

        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn update_keeps_memory_when_the_write_fails() {
        let paths = temp_paths();
        // A file where the support directory belongs makes every write fail.
        std::fs::create_dir_all(&paths.home).unwrap();
        std::fs::write(&paths.support, b"not a directory").unwrap();

        let mut store = SettingsStore::load(&paths);
        let before = store.value.temperature;
        let next = Settings {
            temperature: before + 0.5,
            ..store.value.clone()
        };
        assert!(store.update(next).is_err());
        assert_eq!(store.value.temperature, before);

        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn settings_file_is_written_with_private_permissions() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let mut store = SettingsStore::load(&paths);
        let next = Settings {
            temperature: store.value.temperature + 0.5,
            ..store.value.clone()
        };
        store.update(next).unwrap();

        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(paths.settings_file())
            .unwrap()
            .permissions()
            .mode();
        // settings.json 含 HF token 等敏感字段：落盘权限必须与 control.json 的 0600 一致。
        assert_eq!(mode & 0o777, 0o600);

        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn existing_loose_settings_file_is_tightened_on_load() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        // settingsVersion 已是当前版本：加载不触发迁移重写，收紧只能来自 load 本身。
        std::fs::write(paths.settings_file(), r#"{"settingsVersion":2}"#).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            paths.settings_file(),
            std::fs::Permissions::from_mode(0o644),
        )
        .unwrap();

        let _store = SettingsStore::load(&paths);

        let mode = std::fs::metadata(paths.settings_file())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);

        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn leftover_loose_temp_file_does_not_leak_permissions() {
        let paths = temp_paths();
        std::fs::create_dir_all(&paths.support).unwrap();
        let temp = paths.settings_file().with_extension("tmp");
        std::fs::write(&temp, b"stale").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&temp, std::fs::Permissions::from_mode(0o644)).unwrap();

        let mut store = SettingsStore::load(&paths);
        let next = Settings {
            temperature: store.value.temperature + 0.5,
            ..store.value.clone()
        };
        store.update(next).unwrap();

        let mode = std::fs::metadata(paths.settings_file())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
        // temp 已被 rename 掉，不会以旧权限残留。
        assert!(!temp.exists());

        let _ = std::fs::remove_dir_all(paths.home);
    }

    #[test]
    fn accent_preset_clamp_accepts_midou_and_legacy_ids() {
        let mut settings = Settings::default();
        for preset in [
            "ember",
            "cobalt",
            "emerald",
            "violet",
            "rose",
            "cyan",
            "graphite",
            "iconOrange",
            "peach",
            "teal",
            "indigo",
            "custom",
        ] {
            settings.accent_preset = preset.into();
            settings.clamp();
            assert_eq!(settings.accent_preset, preset);
        }
        settings.accent_preset = "neon".into();
        settings.clamp();
        assert_eq!(settings.accent_preset, "ember");
    }

    #[test]
    fn fresh_settings_start_onboarding_pending() {
        let settings = Settings::default();
        assert_eq!(settings.onboarding, "pending");
        let mut clamped = Settings::default();
        clamped.clamp();
        assert_eq!(clamped.onboarding, "pending");
    }

    #[test]
    fn legacy_settings_complete_onboarding_silently() {
        // A settings file from before the guide has no onboarding key; serde
        // falls back to pending, and the version-2 migration marks it done so
        // existing users never see the checklist card after upgrading.
        let mut legacy: Settings =
            serde_json::from_str(r#"{"settingsVersion":1,"temperature":0.7}"#).unwrap();
        assert_eq!(legacy.onboarding, "pending");
        legacy.clamp();
        assert_eq!(legacy.onboarding, "done");
        assert_eq!(legacy.settings_version, SETTINGS_VERSION);
    }

    #[test]
    fn clamp_keeps_known_onboarding_states_and_fails_closed() {
        for state in ["pending", "done", "dismissed"] {
            let mut settings = Settings {
                onboarding: state.into(),
                ..Default::default()
            };
            settings.clamp();
            assert_eq!(settings.onboarding, state);
        }
        let mut broken = Settings {
            onboarding: "skip".into(),
            ..Default::default()
        };
        broken.clamp();
        assert_eq!(broken.onboarding, "done");
    }

    #[test]
    fn price_fields_clamp_to_their_ranges() {
        // NaN / 负数归零（0 = 未设置），超上限夹到 100000。
        let mut settings = Settings {
            input_price: f64::NAN,
            output_price: -5.0,
            cache_discount: 3.0,
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.input_price, 0.0);
        assert_eq!(settings.output_price, 0.0);
        assert_eq!(settings.cache_discount, 1.0);

        let mut settings = Settings {
            input_price: 200_000.0,
            output_price: f64::INFINITY,
            cache_discount: -0.5,
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.input_price, 100_000.0);
        assert_eq!(settings.output_price, 0.0);
        assert_eq!(settings.cache_discount, 0.0);

        // 正常值原样保留。
        let mut settings = Settings {
            input_price: 1.0,
            output_price: 3.5,
            cache_discount: 0.25,
            ..Default::default()
        };
        settings.clamp();
        assert_eq!(settings.input_price, 1.0);
        assert_eq!(settings.output_price, 3.5);
        assert_eq!(settings.cache_discount, 0.25);
    }
}
