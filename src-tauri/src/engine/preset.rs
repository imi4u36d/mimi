// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! The single "optimal preset" entry point.
//!
//! Exposure stays minimal on purpose: one action per engine instead of a wall
//! of knobs. oMLX's preset is backed by upstream's own benchmark pipeline (see
//! `omlx_admin.rs::optimal_candidates`); the other three engines have no such
//! API, so the preset restores the curated process-level values below — the
//! defaults upstream itself ships on Metal — and says which fields it set.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::engine::manifest::Tuning;
use crate::state::AppState;

/// Curated process-level values per engine. Keys are the JSON names of the
/// `Tuning` fields; oMLX is absent because its store is owned upstream.
pub fn curated(engine: &str) -> Option<Vec<(&'static str, Value)>> {
    match engine {
        "splash" => Some(vec![
            ("dflash", json!(true)),
            ("pleSsdOffload", json!(true)),
            ("prefixCacheDiskGb", json!(20)),
        ]),
        "mtplx" => Some(vec![
            ("loadMtp", json!(true)),
            ("prefixCacheDiskGb", json!(20)),
        ]),
        "mlx-serve" => Some(vec![("prefixCacheDiskGb", json!(20))]),
        "nuomi" => Some(vec![("mtp", json!(true))]),
        _ => None,
    }
}

/// Every curated engine reads its tuning at launch, so the preset only lands
/// on the next start; oMLX applies per model through its own API instead.
pub fn restarts(engine: &str) -> bool {
    matches!(engine, "splash" | "mtplx" | "mlx-serve" | "nuomi")
}

fn label(key: &str) -> &str {
    match key {
        "dflash" => "DFlash2 草稿",
        "pleSsdOffload" => "PLE 流式读取",
        "loadMtp" => "预加载 MTP 头",
        "mtp" => "MTP 投机解码",
        "prefixCacheDiskGb" => "落盘前缀缓存",
        _ => key,
    }
}

pub fn summary(fields: &[(&str, Value)]) -> String {
    fields
        .iter()
        .map(|(key, value)| match value.as_bool() {
            Some(true) => format!("{}=开", label(key)),
            Some(false) => format!("{}=关", label(key)),
            None => format!("{}={}", label(key), value),
        })
        .collect::<Vec<_>>()
        .join("、")
}

/// Apply curated values to a tuning struct. Pure so tests can assert the argv
/// a preset actually produces, not just its summary text.
pub fn apply_fields(tuning: &mut Tuning, fields: &[(&str, Value)]) {
    for (key, value) in fields {
        match *key {
            "dflash" => tuning.dflash = value.as_bool(),
            "pleSsdOffload" => {
                tuning.ple_ssd_offload = value.as_bool();
                // `ple_memory` wins over `ple_ssd_offload` in `Tuning::arguments`:
                // a stored budget would keep the preset from taking effect while
                // the summary still claims it applied.
                if tuning.ple_ssd_offload == Some(true) {
                    tuning.ple_memory = None;
                }
            }
            "loadMtp" => tuning.load_mtp = value.as_bool(),
            "mtp" => tuning.mtp = value.as_bool(),
            "prefixCacheDiskGb" => {
                tuning.prefix_cache_disk_gb = value.as_u64().map(|value| value as u32);
            }
            _ => {}
        }
    }
}

/// Write the curated values into one engine's stored tuning.
pub fn apply_curated(
    state: &Arc<AppState>,
    engine: &str,
) -> Result<Vec<(&'static str, Value)>, String> {
    let fields = curated(engine).ok_or_else(|| format!("{engine} 没有最优预设"))?;
    state.update_engine_config(engine, |entry| {
        apply_fields(entry.tuning.get_or_insert_with(Tuning::default), &fields);
    })?;
    state.log_line(
        engine,
        "info",
        &format!("已应用最优预设：{}", summary(&fields)),
    );
    Ok(fields)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn curated_table_covers_every_engine_without_an_settings_api() {
        for engine in ["splash", "mtplx", "mlx-serve", "nuomi"] {
            assert!(
                !curated(engine).unwrap().is_empty(),
                "{engine} carries no curated values"
            );
        }
        // oMLX owns its store; its preset goes through the benchmark API.
        assert!(curated("omlx").is_none());
    }

    #[test]
    fn every_curated_engine_reads_its_tuning_at_launch() {
        assert!(restarts("splash"));
        assert!(restarts("mtplx"));
        assert!(restarts("mlx-serve"));
        assert!(!restarts("omlx"));
    }

    #[test]
    fn preset_clears_a_stored_ple_budget_so_the_argv_really_changes() {
        let mut tuning = Tuning {
            ple_memory: Some("off".into()),
            ..Default::default()
        };
        apply_fields(&mut tuning, &curated("splash").unwrap());
        let argv = tuning.arguments("splash", Path::new("/tmp/mimi-cache"));
        let position = argv.iter().position(|arg| arg == "--ple-memory").unwrap();
        assert_eq!(argv.get(position + 1), Some(&"auto".to_string()));
    }

    #[test]
    fn summary_names_every_field_it_applies() {
        let fields = curated("splash").unwrap();
        assert_eq!(
            summary(&fields),
            "DFlash2 草稿=开、PLE 流式读取=开、落盘前缀缓存=20"
        );
    }
}
