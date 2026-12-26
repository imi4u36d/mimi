// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::paths::{self, Paths};

use super::descriptor::{self, EngineDescriptor, ModelLayout};
use super::manifest::{Manifest, Tuning};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackView {
    pub id: String,
    pub version: String,
    pub root: String,
    pub source: String,
    pub removable: bool,
}

#[derive(Debug, Clone)]
pub struct InstalledPack {
    pub id: String,
    pub version: String,
    pub root: PathBuf,
    pub source: String,
    pub removable: bool,
    pub manifest: Manifest,
}

impl InstalledPack {
    pub fn view(&self) -> PackView {
        PackView {
            id: self.id.clone(),
            version: self.version.clone(),
            root: self.root.display().to_string(),
            source: self.source.clone(),
            removable: self.removable,
        }
    }

    pub fn descriptor(&self) -> EngineDescriptor {
        let fallback = descriptor::descriptor(&self.id);
        self.manifest.describe(&fallback)
    }
}

#[derive(Debug, Default, Clone)]
pub struct InstalledPacks {
    pub by_engine: BTreeMap<String, Vec<InstalledPack>>,
    pub issues: Vec<String>,
}

/// How many user-installed versions per engine stay on disk; installing a
/// fourth one prunes the oldest user-installed pack. Bundled, vendor and
/// `ENGINE_PACKS_DIR` packs are never deleted and never take a slot.
pub const MAX_KEPT_VERSIONS: usize = 3;

impl InstalledPacks {
    pub fn scan(paths: &Paths) -> Self {
        let mut result = Self::default();
        let mut seen: Vec<PathBuf> = Vec::new();

        if let Some(extra) = crate::paths::env_var("ENGINE_PACKS_DIR") {
            result.scan_root(Path::new(&extra), "override", true, &mut seen);
        }
        result.scan_root(&paths.engines_dir(), "user", true, &mut seen);

        // Checkout builds can point the scanner at vendor/engines explicitly;
        // the shipped app must not treat build artefacts as installed packs.
        if let Some(vendor) = crate::paths::env_var("VENDOR_DIR") {
            result.scan_root(
                Path::new(&vendor).join("engines").as_path(),
                "vendor",
                false,
                &mut seen,
            );
        }

        if let Ok(exe) = std::env::current_exe() {
            if let Some(contents) = exe.parent().and_then(Path::parent) {
                let bundled = contents.join("Resources/engines");
                result.scan_root(&bundled, "bundle", false, &mut seen);
            }
        }

        for packs in result.by_engine.values_mut() {
            packs.sort_by(|left, right| version_cmp(&right.version, &left.version));
            packs.dedup_by(|left, right| left.root == right.root);
        }
        result
    }

    fn scan_root(&mut self, root: &Path, source: &str, removable: bool, seen: &mut Vec<PathBuf>) {
        if !root.is_dir() {
            return;
        }
        if root.join("manifest.json").is_file() {
            self.add(root, source, removable, seen);
            return;
        }
        let Ok(children) = std::fs::read_dir(root) else {
            return;
        };
        for child in children.flatten() {
            let id_dir = child.path();
            if !id_dir.is_dir() {
                continue;
            }
            let Ok(versions) = std::fs::read_dir(&id_dir) else {
                continue;
            };
            for version in versions.flatten() {
                let version_dir = version.path();
                if version_dir.is_dir() {
                    self.add(&version_dir, source, removable, seen);
                }
            }
        }
    }

    fn add(&mut self, root: &Path, source: &str, removable: bool, seen: &mut Vec<PathBuf>) {
        let normalized = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
        if seen.contains(&normalized) {
            return;
        }
        match Manifest::load(root) {
            Ok(manifest) => {
                let version = if manifest.version.trim().is_empty() {
                    root.file_name()
                        .map(|value| value.to_string_lossy().to_string())
                        .unwrap_or_default()
                } else {
                    manifest.version.clone()
                };
                seen.push(normalized);
                let pack = InstalledPack {
                    id: manifest.id.clone(),
                    version,
                    root: root.to_path_buf(),
                    source: source.to_string(),
                    removable,
                    manifest,
                };
                self.by_engine
                    .entry(pack.id.clone())
                    .or_default()
                    .push(pack);
            }
            Err(error) => self.issues.push(format!("{}: {error}", root.display())),
        }
    }

    pub fn latest(&self, id: &str) -> Option<&InstalledPack> {
        self.by_engine.get(id).and_then(|packs| packs.first())
    }

    pub fn all(&self) -> impl Iterator<Item = &InstalledPack> {
        self.by_engine.values().flat_map(|packs| packs.iter())
    }

    /// Delete user-installed packs beyond the newest `MAX_KEPT_VERSIONS` per
    /// engine. `protected` lists roots a managed process still runs from; they
    /// survive even past the limit so an install while an engine is up never
    /// deletes the pack it runs from. Packs are sorted newest-first, so the
    /// tail is the oldest.
    pub fn prune_over_limit(&mut self, engines_dir: &Path, protected: &[PathBuf]) -> Vec<String> {
        let mut removed = Vec::new();
        for packs in self.by_engine.values_mut() {
            let mut kept: Vec<InstalledPack> = Vec::new();
            let mut user_versions = 0usize;
            for pack in packs.drain(..) {
                let deletable = pack.removable
                    && pack.root.starts_with(engines_dir)
                    && !protected.contains(&pack.root);
                // A failed deletion keeps the pack; it still occupies a slot.
                let pruned = deletable
                    && user_versions >= MAX_KEPT_VERSIONS
                    && std::fs::remove_dir_all(&pack.root).is_ok();
                if pruned {
                    removed.push(pack.version.clone());
                    continue;
                }
                if deletable {
                    user_versions += 1;
                }
                kept.push(pack);
            }
            *packs = kept;
        }
        removed
    }
}

pub fn version_cmp(left: &str, right: &str) -> std::cmp::Ordering {
    fn parts(value: &str) -> Vec<u64> {
        value
            .split(|ch: char| !ch.is_ascii_digit())
            .filter(|part| !part.is_empty())
            .filter_map(|part| part.parse::<u64>().ok())
            .collect()
    }
    let left = parts(left);
    let right = parts(right);
    let length = left.len().max(right.len());
    for index in 0..length {
        match left
            .get(index)
            .unwrap_or(&0)
            .cmp(right.get(index).unwrap_or(&0))
        {
            std::cmp::Ordering::Equal => {}
            other => return other,
        }
    }
    left.len().cmp(&right.len())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EngineConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub version: Option<String>,
    pub port: Option<u16>,
    pub last_model: Option<String>,
    pub auto_start: bool,
    pub tuning: Option<Tuning>,
    pub draft_assignments: Option<BTreeMap<String, String>>,
    /// Per-model settings for the engines that have no settings API of their
    /// own: model id -> field -> value. oMLX keeps these in its own store and
    /// is not in this map. See `docs/model-settings.md`.
    pub model_settings: Option<BTreeMap<String, Value>>,
}

fn default_true() -> bool {
    true
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            version: None,
            port: None,
            last_model: None,
            auto_start: false,
            tuning: None,
            draft_assignments: None,
            model_settings: None,
        }
    }
}

#[derive(Debug)]
pub struct EngineConfigStore {
    path: PathBuf,
    entries: BTreeMap<String, Value>,
}

impl EngineConfigStore {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.engine_config_file();
        let entries = match std::fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<BTreeMap<String, Value>>(&text) {
                Ok(entries) => entries,
                Err(error) => {
                    quarantine_corrupt_config(&path, &format!("解析失败（{error}）"));
                    BTreeMap::new()
                }
            },
            // 没有文件是首启的正常状态。
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            // 其他读取失败（非法 UTF-8 截断、权限等）：原文件可能还能抢救，隔离留底，
            // 否则下一次 save() 会直接覆盖。
            Err(error) => {
                quarantine_corrupt_config(&path, &format!("读取失败（{error}）"));
                BTreeMap::new()
            }
        };
        Self { path, entries }
    }

    pub fn config(&self, id: &str) -> EngineConfig {
        self.entries
            .get(id)
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default()
    }

    pub fn port(&self, id: &str, descriptor: &EngineDescriptor) -> u16 {
        self.config(id)
            .port
            .filter(|port| *port > 0)
            .unwrap_or(descriptor.default_port)
    }

    pub fn tuning(&self, id: &str) -> Tuning {
        Tuning::effective(id, self.config(id).tuning.as_ref())
    }

    pub fn set(&mut self, id: &str, config: &EngineConfig) -> Result<(), String> {
        let value = serde_json::to_value(config).map_err(|error| error.to_string())?;
        self.entries.insert(id.to_string(), value);
        self.save()
    }

    pub fn active_id(&self) -> Option<String> {
        self.entries
            .get("active")
            .and_then(|value| value.get("version"))
            .and_then(Value::as_str)
            .map(str::to_string)
    }

    pub fn default_id(&self) -> Option<String> {
        self.entries
            .get("default")
            .and_then(|value| value.get("version"))
            .and_then(Value::as_str)
            .map(str::to_string)
    }

    pub fn set_active(&mut self, id: &str) -> Result<(), String> {
        self.entries.insert(
            "active".into(),
            serde_json::json!({"enabled": true, "autoStart": false, "version": id}),
        );
        self.entries.insert(
            "default".into(),
            serde_json::json!({"enabled": true, "autoStart": false, "version": id}),
        );
        self.save()
    }

    pub fn set_default(&mut self, id: &str) -> Result<(), String> {
        self.entries.insert(
            "default".into(),
            serde_json::json!({"enabled": true, "autoStart": false, "version": id}),
        );
        self.save()
    }

    /// Reserved entry holding the model aliases: model id -> alias. It is not an
    /// engine — `config` handed this key decodes to defaults, and nothing reads
    /// it as an engine configuration. Aliases live here rather than in a
    /// per-engine map because the gateway catalog dedupes models by id across
    /// engines, so one alias per model id is the only shape that always
    /// resolves. See `docs/model-settings.md`.
    const MODEL_ALIASES_KEY: &str = "modelAliases";

    /// Model id -> alias. An alias is a short name agents may send instead of
    /// the full model id when calling a model through the gateway.
    pub fn model_aliases(&self) -> BTreeMap<String, String> {
        self.entries
            .get(Self::MODEL_ALIASES_KEY)
            .and_then(|value| serde_json::from_value(value.clone()).ok())
            .unwrap_or_default()
    }

    /// Set or clear one model's alias; `None` or a blank alias clears it.
    ///
    /// The gateway resolves an alias to exactly one model, so an alias another
    /// model already holds is refused instead of silently stealing the other
    /// model's name. The comparison is case-insensitive because gateway
    /// matching is.
    pub fn set_model_alias(&mut self, model: &str, alias: Option<&str>) -> Result<(), String> {
        let model = model.trim();
        if model.is_empty() {
            return Err("没有指定模型".into());
        }
        let alias = alias.map(str::trim).filter(|value| !value.is_empty());
        let mut map = self.model_aliases();
        if let Some(alias) = alias {
            if let Some((other, _)) = map
                .iter()
                .find(|(other, used)| other.as_str() != model && used.eq_ignore_ascii_case(alias))
            {
                return Err(format!("别名 {alias} 已被模型 {other} 使用"));
            }
            map.insert(model.to_string(), alias.to_string());
        } else {
            map.remove(model);
        }
        if map.is_empty() {
            self.entries.remove(Self::MODEL_ALIASES_KEY);
        } else {
            self.entries.insert(
                Self::MODEL_ALIASES_KEY.into(),
                serde_json::to_value(&map).map_err(|error| error.to_string())?,
            );
        }
        self.save()
    }

    fn save(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let text =
            serde_json::to_string_pretty(&self.entries).map_err(|error| error.to_string())?;
        // 原子写：与 settings/downloads/sharing 一致，写中途崩溃不能截断在用配置。
        let temp = self.path.with_extension("tmp");
        std::fs::write(&temp, text).map_err(|error| error.to_string())?;
        std::fs::rename(&temp, &self.path).map_err(|error| {
            let _ = std::fs::remove_file(&temp);
            error.to_string()
        })
    }
}

/// Resolve a selected model id to its on-disk directory. Nested layouts preserve
/// the repository path (`owner/repo`); flat layouts use `owner--repo`.
pub fn model_path(paths: &Paths, id: &str, layout: ModelLayout, model: &str) -> PathBuf {
    let base = paths::repository_base(model);
    if id == "splash" && layout == ModelLayout::Nested && paths::is_safe_repository(base) {
        // Splash reads MIMI's model root and the pack's older data root;
        // prefer whichever actually holds the model, so the root the scanner
        // picks never hides a download from the launcher.
        for root in crate::models::splash_model_roots(paths) {
            let candidate = root.join(base);
            if candidate.exists() {
                return candidate;
            }
        }
        return paths.models_dir("splash").join(base);
    }
    let root = paths.engine_models_dir(id);
    match layout {
        ModelLayout::Nested if paths::is_safe_repository(base) => root.join(base),
        _ => root.join(paths::model_folder_name(base)),
    }
}

/// 损坏或读不了的 engines.json 隔离为 `.corrupt` 留底，而不是被下一次保存覆盖。
fn quarantine_corrupt_config(path: &Path, reason: &str) {
    let backup = path.with_extension("corrupt");
    match std::fs::rename(path, &backup) {
        Ok(()) => eprintln!(
            "引擎配置{reason}，已备份到 {} 并改用默认配置",
            backup.display()
        ),
        Err(rename_error) => eprintln!(
            "引擎配置{reason}，备份到 {} 也失败：{rename_error}",
            backup.display()
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn corrupt_engine_config_is_quarantined_and_starts_fresh() {
        let root = std::env::temp_dir().join("mimi-engine-config-quarantine-test");
        let _ = std::fs::remove_dir_all(&root);
        let paths = crate::paths::Paths {
            home: root.clone(),
            support: root.join("support"),
            logs: root.join("logs"),
        };
        std::fs::create_dir_all(&paths.support).unwrap();
        std::fs::write(paths.engine_config_file(), b"{ not json").unwrap();

        let store = EngineConfigStore::load(&paths);
        assert!(store.entries.is_empty());
        // 损坏文件被隔离留底，而不是静默丢弃。
        assert!(paths
            .engine_config_file()
            .with_extension("corrupt")
            .exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn invalid_utf8_engine_config_is_quarantined() {
        let root = std::env::temp_dir().join("mimi-engine-config-utf8-test");
        let _ = std::fs::remove_dir_all(&root);
        let paths = crate::paths::Paths {
            home: root.clone(),
            support: root.join("support"),
            logs: root.join("logs"),
        };
        std::fs::create_dir_all(&paths.support).unwrap();
        // 中文配置被截断到半个字符：非法 UTF-8，read_to_string 必然失败。
        std::fs::write(paths.engine_config_file(), vec![0xe4, 0xbd]).unwrap();

        let store = EngineConfigStore::load(&paths);
        assert!(store.entries.is_empty());
        assert!(!paths.engine_config_file().exists());
        assert_eq!(
            std::fs::read(paths.engine_config_file().with_extension("corrupt")).unwrap(),
            vec![0xe4, 0xbd]
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn versions_sort_numerically() {
        assert_eq!(version_cmp("1.10.0", "1.9.9"), std::cmp::Ordering::Greater);
        assert_eq!(version_cmp("2.13.3", "2.13.10"), std::cmp::Ordering::Less);
    }

    #[test]
    fn prune_keeps_three_user_versions_and_spares_foreign_packs() {
        let root = std::env::temp_dir().join("mimi-prune-over-limit-test");
        let engines = root.join("engines");
        let _ = std::fs::remove_dir_all(&root);
        let mut packs = InstalledPacks::default();
        let mut push = |version: &str, dir: PathBuf, source: &str, removable: bool| {
            std::fs::create_dir_all(&dir).unwrap();
            packs
                .by_engine
                .entry("splash".to_string())
                .or_default()
                .push(InstalledPack {
                    id: "splash".to_string(),
                    version: version.to_string(),
                    root: dir,
                    source: source.to_string(),
                    removable,
                    manifest: Default::default(),
                });
        };
        // Newest first, as `scan` sorts them: an override pack outside the
        // engines dir and a bundled pack neither count towards the limit.
        push("9.9.0", root.join("extra").join("9.9.0"), "override", true);
        push(
            "2.0.0",
            engines.join("splash").join("2.0.0"),
            "bundle",
            false,
        );
        push("1.0.0", engines.join("splash").join("1.0.0"), "user", true);
        push("0.9.0", engines.join("splash").join("0.9.0"), "user", true);
        push("0.8.0", engines.join("splash").join("0.8.0"), "user", true);
        push("0.7.0", engines.join("splash").join("0.7.0"), "user", true);
        // A pack a running process uses survives past the limit.
        assert!(packs
            .prune_over_limit(&engines, &[engines.join("splash/0.9.0")])
            .is_empty());
        assert!(engines.join("splash/0.7.0").exists());
        let removed = packs.prune_over_limit(&engines, &[]);
        assert_eq!(removed, vec!["0.7.0".to_string()]);
        assert!(!engines.join("splash/0.7.0").exists());
        assert!(engines.join("splash/0.8.0").exists());
        assert!(engines.join("splash/2.0.0").exists());
        assert!(root.join("extra/9.9.0").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn prune_keeps_pack_when_deletion_fails() {
        let root = std::env::temp_dir().join("mimi-prune-deletion-failure-test");
        let engines = root.join("engines");
        let _ = std::fs::remove_dir_all(&root);
        let mut packs = InstalledPacks::default();
        for version in ["1.0.0", "0.9.0", "0.8.0", "0.7.0"] {
            let dir = engines.join("splash").join(version);
            std::fs::create_dir_all(&dir).unwrap();
            packs
                .by_engine
                .entry("splash".to_string())
                .or_default()
                .push(InstalledPack {
                    id: "splash".to_string(),
                    version: version.to_string(),
                    root: dir,
                    source: "user".to_string(),
                    removable: true,
                    manifest: Default::default(),
                });
        }
        // A read-only parent makes the unlink fail: the over-limit pack and its
        // slot survive instead of vanishing from the store while on disk.
        std::fs::set_permissions(
            engines.join("splash"),
            std::os::unix::fs::PermissionsExt::from_mode(0o555),
        )
        .unwrap();
        let removed = packs.prune_over_limit(&engines, &[]);
        assert!(removed.is_empty());
        assert_eq!(packs.by_engine["splash"].len(), 4);
        std::fs::set_permissions(
            engines.join("splash"),
            std::os::unix::fs::PermissionsExt::from_mode(0o755),
        )
        .unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn model_aliases_set_rename_clear_and_persist() {
        let root = std::env::temp_dir().join("mimi-model-alias-test");
        let _ = std::fs::remove_dir_all(&root);
        let paths = Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root.join("logs"),
        };
        let mut store = EngineConfigStore::load(&paths);
        assert!(store.model_aliases().is_empty());
        store
            .set_model_alias("ISTA-DASLab/Qwen4-35B-A3B", Some("qwen4"))
            .unwrap();
        store
            .set_model_alias("incoai/Splash-27B", Some("splash27"))
            .unwrap();
        assert_eq!(
            store
                .model_aliases()
                .get("ISTA-DASLab/Qwen4-35B-A3B")
                .map(String::as_str),
            Some("qwen4")
        );
        // Renaming replaces the old alias; a blank alias clears the model.
        store
            .set_model_alias("ISTA-DASLab/Qwen4-35B-A3B", Some("  q4  "))
            .unwrap();
        assert_eq!(
            store
                .model_aliases()
                .get("ISTA-DASLab/Qwen4-35B-A3B")
                .map(String::as_str),
            Some("q4")
        );
        store
            .set_model_alias("ISTA-DASLab/Qwen4-35B-A3B", Some("   "))
            .unwrap();
        assert!(!store
            .model_aliases()
            .contains_key("ISTA-DASLab/Qwen4-35B-A3B"));
        // What was saved is what a reload sees.
        let mut reloaded = EngineConfigStore::load(&paths);
        assert_eq!(
            reloaded
                .model_aliases()
                .get("incoai/Splash-27B")
                .map(String::as_str),
            Some("splash27")
        );
        // Clearing the last alias drops the reserved entry entirely.
        reloaded.set_model_alias("incoai/Splash-27B", None).unwrap();
        let emptied = EngineConfigStore::load(&paths);
        assert!(emptied.model_aliases().is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn model_alias_rejects_an_alias_another_model_holds() {
        let root = std::env::temp_dir().join("mimi-model-alias-conflict-test");
        let _ = std::fs::remove_dir_all(&root);
        let paths = Paths {
            home: root.clone(),
            support: root.clone(),
            logs: root.join("logs"),
        };
        let mut store = EngineConfigStore::load(&paths);
        store.set_model_alias("owner/one", Some("qwen")).unwrap();
        // Case-insensitive, because gateway matching is: `QWEN` would resolve
        // to the same model as `qwen` and steal it.
        let error = store
            .set_model_alias("owner/two", Some("QWEN"))
            .unwrap_err();
        assert!(error.contains("owner/one"), "{error}");
        // A model keeping its own alias is not a conflict.
        store.set_model_alias("owner/one", Some("qwen")).unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }
}
