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
        _ => None,
    }
}

/// Engines that restart to change models read their tuning at launch, so the
/// preset only lands on the next start there.
pub fn restarts(engine: &str) -> bool {
    matches!(engine, "splash" | "mtplx")
}

fn label(key: &str) -> &str {
    match key {
        "dflash" => "DFlash2 草稿",
        "pleSsdOffload" => "PLE 流式读取",
        "loadMtp" => "预加载 MTP 头",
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

/// Write the curated values into one engine's stored tuning.
pub fn apply_curated(
    state: &Arc<AppState>,
    engine: &str,
) -> Result<Vec<(&'static str, Value)>, String> {
    let fields = curated(engine).ok_or_else(|| format!("{engine} 没有最优预设"))?;
    state.update_engine_config(engine, |entry| {
        let tuning = entry.tuning.get_or_insert_with(Tuning::default);
        for (key, value) in &fields {
            match *key {
                "dflash" => tuning.dflash = value.as_bool(),
                "pleSsdOffload" => tuning.ple_ssd_offload = value.as_bool(),
                "loadMtp" => tuning.load_mtp = value.as_bool(),
                "prefixCacheDiskGb" => {
                    tuning.prefix_cache_disk_gb = value.as_u64().map(|value| value as u32);
                }
                _ => {}
            }
        }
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
    use super::*;

    #[test]
    fn curated_table_covers_every_engine_without_an_settings_api() {
        for engine in ["splash", "mtplx", "mlx-serve"] {
            assert!(
                !curated(engine).unwrap().is_empty(),
                "{engine} carries no curated values"
            );
        }
        // oMLX owns its store; its preset goes through the benchmark API.
        assert!(curated("omlx").is_none());
    }

    #[test]
    fn only_the_restart_engines_need_a_restart_note() {
        assert!(restarts("splash"));
        assert!(restarts("mtplx"));
        assert!(!restarts("mlx-serve"));
        assert!(!restarts("omlx"));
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
