// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! The menu bar item. Its visibility follows the Dock / menu bar setting, its
//! title carries the active engine's speed when the content setting asks for
//! it, and the menu it opens on click mirrors the overview's vitals and live
//! sessions, so the app can be read and driven without opening the window.

use std::sync::Arc;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::engine::runtime::EngineRuntimeView;
use crate::metrics::ActiveProgress;
use crate::state::AppState;

/// The menu bar icon source, shared with the initial build so re-applying the
/// content setting can put the same picture back after `"speed"` removed it.
const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/128x128.png");

/// How many live sessions the click menu lists before collapsing the rest into
/// a count: a menu that grows with every request stops being a quick read.
const MAX_MENU_SESSIONS: usize = 6;

/// What the status item currently shows. The engine poller refreshes once a
/// second; this cache keeps a no-change refresh from dispatching to the main
/// thread for a menu bar that already says exactly this.
#[derive(Clone, PartialEq)]
pub struct Render {
    pub title: Option<String>,
    pub icon: bool,
    pub items: Vec<String>,
}

/// One entry of the click menu. Separator rows carry no text of their own.
struct ItemSpec {
    id: String,
    text: String,
    enabled: bool,
    separator: bool,
}

/// Build the menu bar icon. The icon exists for the whole run and only its
/// visibility follows the setting, so flipping "仅 Dock / Dock + 菜单栏 / 仅
/// 菜单栏" in Settings takes effect without a restart. The menu itself is
/// assembled by [`refresh`] once there is data to show in it.
pub fn install(app: &mut tauri::App, state: &Arc<AppState>) -> Option<tauri::tray::TrayIcon> {
    let state = state.clone();
    let icon = tauri::image::Image::from_bytes(TRAY_ICON_BYTES)
        .ok()
        .map(|image| image.to_owned());
    let mut builder = TrayIconBuilder::with_id("mimi-tray")
        .tooltip("MIMI")
        .show_menu_on_left_click(true);
    if let Some(icon) = icon {
        builder = builder.icon(icon);
    }
    builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "toggle" => {
                let state = state.clone();
                tauri::async_runtime::spawn(async move {
                    let engine = state
                        .config
                        .read()
                        .active_id()
                        .or_else(|| state.config.read().default_id())
                        .unwrap_or_else(|| "splash".into());
                    if state.runtime.engine_running(&engine) {
                        let _ = state.runtime.stop(&state, &engine).await;
                    } else {
                        let model = state.config.read().config(&engine).last_model;
                        let _ = state.runtime.start(&state, &engine, model).await;
                    }
                });
            }
            "copy" => {
                if let Some(window) = app.get_webview_window("main") {
                    let base = state.gateway.read().base_url.clone();
                    let _ = window.emit("tray://copy-gateway", base);
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "quit" => {
                state.runtime.kill_all_now(&state);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)
        .ok()
}

/// Point the status item at the requested Dock / menu bar mode and render it.
/// `"dock"` keeps only the Dock icon, `"dock+menubar"` shows both, and
/// `"menubar"` drops the Dock icon. The icon stays registered either way, so
/// this takes effect without restarting the app.
pub fn apply_mode(state: &Arc<AppState>, mode: &str) -> Result<(), String> {
    if !matches!(mode, "dock" | "dock+menubar" | "menubar") {
        return Err("菜单栏图标模式应为 dock、dock+menubar 或 menubar".into());
    }
    // The stored setting is recorded a moment later by update_settings; keep
    // the in-memory value in step now so the refresh renders the new mode.
    state.settings.write().value.tray_icon = mode.to_string();
    state.set_tray_visible(mode != "dock")?;
    #[cfg(target_os = "macos")]
    {
        let policy = if mode == "menubar" {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Regular
        };
        state
            .app
            .set_activation_policy(policy)
            .map_err(|error| error.to_string())?;
    }
    refresh(state);
    Ok(())
}

/// Set what the menu bar item carries and render it immediately; the caller
/// records the setting afterwards.
pub fn apply_content(state: &Arc<AppState>, content: &str) -> Result<(), String> {
    if !matches!(content, "icon" | "icon+speed" | "speed") {
        return Err("菜单栏内容应为 icon、icon+speed 或 speed".into());
    }
    state.settings.write().value.tray_content = content.to_string();
    refresh(state);
    Ok(())
}

/// Re-render the status item from the current settings and engine state. The
/// engine poller calls this once a second; readings that did not change skip
/// the main-thread dispatch entirely.
pub fn refresh(state: &AppState) {
    if state.settings.read().value.tray_icon == "dock" {
        return;
    }
    let content = state.settings.read().value.tray_content.clone();
    let title = speed_title(state, &content);
    // "speed" with nothing to show would leave an empty, unclickable item; the
    // icon keeps it visible and its menu reachable.
    let icon = content != "speed" || title.is_none();
    let specs = menu_specs(state);
    let items: Vec<String> = specs.iter().map(|spec| spec.text.clone()).collect();
    let render = Render {
        title,
        icon,
        items: items.clone(),
    };
    let (icon_changed, title_changed, menu_changed) = {
        let mut cache = state.tray_render.lock();
        let changed = (
            cache.as_ref().is_none_or(|prev| prev.icon != render.icon),
            cache.as_ref().is_none_or(|prev| prev.title != render.title),
            cache.as_ref().is_none_or(|prev| prev.items != render.items),
        );
        if changed.0 || changed.1 || changed.2 {
            *cache = Some(render.clone());
        }
        changed
    };
    if !(icon_changed || title_changed || menu_changed) {
        return;
    }
    let tray = state.tray.lock();
    let Some(tray) = tray.as_ref() else {
        return;
    };
    if icon_changed {
        if render.icon {
            if let Ok(image) = tauri::image::Image::from_bytes(TRAY_ICON_BYTES) {
                let _ = tray.set_icon(Some(image));
            }
        } else {
            let _ = tray.set_icon(None);
        }
    }
    if title_changed {
        let _ = tray.set_title(render.title.as_deref());
    }
    if menu_changed {
        if let Some(menu) = build_menu(&state.app, &specs) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

/// The menu bar's speed readout: the active engine's prefill and decode rates
/// in the overview's compact shape. `None` when no engine runs or nothing is
/// being processed, which is also what makes `"speed"` fall back to the icon.
fn speed_title(state: &AppState, content: &str) -> Option<String> {
    if content == "icon" {
        return None;
    }
    let engine = {
        let config = state.config.read();
        config.active_id().or_else(|| config.default_id())?
    };
    let view = state.runtime.view(&engine)?;
    if !view.is_running() {
        return None;
    }
    let throughput = view.throughput.as_ref()?;
    let mut parts = Vec::new();
    if let Some(value) = throughput.live_prefill_tps.filter(|value| *value > 0.0) {
        parts.push(format!("↑{}", fmt_rate(value)));
    }
    if let Some(value) = throughput.live_decode_tps.filter(|value| *value > 0.0) {
        parts.push(format!("↓{}", fmt_rate(value)));
    }
    if parts.is_empty() {
        return None;
    }
    Some(parts.join(" "))
}

/// The click menu's rows: the overview's five vitals, the live sessions, then
/// the actions that have always lived here. A reading the engine cannot give
/// stays as "—" instead of vanishing, so the menu keeps its shape.
fn menu_specs(state: &AppState) -> Vec<ItemSpec> {
    let mut specs: Vec<ItemSpec> = Vec::new();
    let engine = {
        let config = state.config.read();
        config.active_id().or_else(|| config.default_id())
    };
    let view = engine
        .as_deref()
        .and_then(|id| state.runtime.view(id))
        .unwrap_or_else(EngineRuntimeView::stopped);
    let running = view.is_running();
    let throughput = view.throughput.as_ref();
    let prefill = throughput
        .and_then(|tp| tp.live_prefill_tps.filter(|value| *value > 0.0))
        .or_else(|| throughput.and_then(|tp| tp.last_prefill_tps.filter(|value| *value > 0.0)));
    let decode = throughput.and_then(|tp| tp.live_decode_tps.filter(|value| *value > 0.0));
    push_reading(
        &mut specs,
        "stat-prefill",
        format!("预填充速率 · {}", rate_text(prefill)),
    );
    push_reading(
        &mut specs,
        "stat-decode",
        format!("解码速率 · {}", rate_text(decode)),
    );
    let context = match (running, view.context_tokens, view.context_window) {
        (true, Some(used), Some(window)) if window > 0 => Some((used, window)),
        _ => None,
    };
    push_reading(
        &mut specs,
        "stat-context",
        match context {
            Some((used, window)) => format!(
                "上下文占用 · {}% · {} / {}",
                (used as f64 * 100.0 / window as f64).round() as i64,
                fmt_tokens(used),
                fmt_tokens_short(window)
            ),
            None => "上下文占用 · —".into(),
        },
    );
    let memory = crate::models::system_memory_usage();
    let engine_memory = running.then_some(view.memory_bytes).flatten();
    push_reading(
        &mut specs,
        "stat-memory",
        format!(
            "内存占用 · {} / {}{}",
            fmt_memory(memory.used_bytes),
            fmt_gb(memory.total_bytes),
            engine_memory
                .map(|bytes| format!(" · 引擎 {}", fmt_memory(bytes)))
                .unwrap_or_default()
        ),
    );
    push_reading(
        &mut specs,
        "stat-kv",
        view.cache_hit_rate
            .map(|rate| format!("KV 缓存 · {}%", (rate * 100.0).round() as i64))
            .unwrap_or_else(|| "KV 缓存 · —".into()),
    );
    push_separator(&mut specs);
    let sessions = state.meter.snapshot().active;
    if !sessions.is_empty() {
        push_reading(
            &mut specs,
            "stat-sessions",
            format!("活跃会话 · {} 个进行中", sessions.len()),
        );
        for row in sessions.iter().take(MAX_MENU_SESSIONS) {
            push_reading(&mut specs, "stat-session", session_text(row));
        }
        if sessions.len() > MAX_MENU_SESSIONS {
            push_reading(
                &mut specs,
                "stat-more",
                format!("…还有 {} 个会话", sessions.len() - MAX_MENU_SESSIONS),
            );
        }
        push_separator(&mut specs);
    }
    push_action(&mut specs, "show", "显示 咪咪");
    push_action(&mut specs, "toggle", "启动 / 停止默认引擎");
    push_separator(&mut specs);
    push_action(&mut specs, "copy", "复制网关地址");
    push_action(&mut specs, "quit", "退出 咪咪");
    specs
}

/// One live session as a single menu line: who it is, how fast it is going,
/// and what it has spent so far — the overview's row, flattened to text.
fn session_text(row: &ActiveProgress) -> String {
    let phase = match row.engine_phase.as_deref() {
        Some("decode") => Some("解码"),
        Some("prefill") => Some("预填充"),
        _ => None,
    };
    let rate = rate_text(row.tps);
    let mut parts = vec![row.model.clone()];
    parts.push(match phase {
        Some(phase) => format!("{} {}", phase, rate),
        None => rate,
    });
    parts.push(format!("{:.1}s", row.elapsed));
    parts.push(format!(
        "输入 {}",
        row.prompt_tokens
            .map(fmt_tokens)
            .unwrap_or_else(|| "—".into())
    ));
    parts.push(format!("已生成 {}", fmt_tokens(row.tokens)));
    parts.push(format!(
        "首字 {}",
        row.first_token_seconds
            .map(|seconds| format!("{}ms", (seconds * 1000.0).round() as i64))
            .unwrap_or_else(|| "—".into())
    ));
    parts.join(" · ")
}

fn push_reading(specs: &mut Vec<ItemSpec>, id: &str, text: String) {
    specs.push(ItemSpec {
        id: id.to_string(),
        text,
        enabled: false,
        separator: false,
    });
}

fn push_action(specs: &mut Vec<ItemSpec>, id: &str, text: &str) {
    specs.push(ItemSpec {
        id: id.to_string(),
        text: text.to_string(),
        enabled: true,
        separator: false,
    });
}

fn push_separator(specs: &mut Vec<ItemSpec>) {
    specs.push(ItemSpec {
        id: String::new(),
        text: String::new(),
        enabled: false,
        separator: true,
    });
}

fn rate_text(value: Option<f64>) -> String {
    value
        .map(|value| format!("{} tok/s", fmt_rate(value)))
        .unwrap_or_else(|| "—".into())
}

fn build_menu(app: &AppHandle, specs: &[ItemSpec]) -> Option<Menu<tauri::Wry>> {
    let mut builder = MenuBuilder::new(app);
    for spec in specs {
        if spec.separator {
            builder = builder.separator();
            continue;
        }
        let Ok(item) = MenuItemBuilder::with_id(spec.id.as_str(), &spec.text)
            .enabled(spec.enabled)
            .build(app)
        else {
            return None;
        };
        builder = builder.item(&item);
    }
    builder.build().ok()
}

/// tok/s readout, in the overview's shape: thousands abbreviate to K so a
/// four-digit prefill rate does not crowd the rest of the line.
fn fmt_rate(value: f64) -> String {
    if value >= 10000.0 {
        format!("{}K", (value / 1000.0).round() as i64)
    } else if value >= 1000.0 {
        format!("{:.1}K", value / 1000.0)
    } else if value >= 100.0 {
        format!("{}", value.round() as i64)
    } else if value >= 10.0 {
        format!("{:.1}", value)
    } else {
        format!("{:.2}", value)
    }
}

/// 12.3K / 692.8M / 1.4B: the per-token readout's carry, as in the overview.
fn fmt_tokens(value: u64) -> String {
    const UNITS: [&str; 4] = ["", "K", "M", "B"];
    let mut size = value as f64;
    let mut index = 0;
    while size >= 999.95 && index < UNITS.len() - 1 {
        size /= 1000.0;
        index += 1;
    }
    if index == 0 {
        format!("{}", size.round() as i64)
    } else {
        format!("{:.1}{}", size, UNITS[index])
    }
}

/// 131072 → 131K, the context window's whole-thousand readout.
fn fmt_tokens_short(value: u64) -> String {
    const UNITS: [&str; 4] = ["", "K", "M", "B"];
    let mut size = value as f64;
    let mut index = 0;
    while size >= 999.5 && index < UNITS.len() - 1 {
        size /= 1000.0;
        index += 1;
    }
    format!("{}{}", size.round() as i64, UNITS[index])
}

/// Binary GiB with one decimal, as the overview's memory readout.
fn fmt_memory(bytes: u64) -> String {
    let gib = bytes as f64 / 1024.0f64.powi(3);
    if gib >= 1.0 {
        format!("{:.1} GB", gib)
    } else {
        format!("{:.1} MB", bytes as f64 / 1024.0f64.powi(2))
    }
}

/// Whole GiB, as the memory card's `/ 128 GB` denominator.
fn fmt_gb(bytes: u64) -> String {
    format!("{:.0} GB", bytes as f64 / 1024.0f64.powi(3))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_readouts_keep_the_overview_shape() {
        assert_eq!(fmt_rate(4400.0), "4.4K");
        assert_eq!(fmt_rate(12345.0), "12K");
        assert_eq!(fmt_rate(288.0), "288");
        assert_eq!(fmt_rate(42.56), "42.6");
        assert_eq!(fmt_rate(9.75), "9.75");
    }

    #[test]
    fn token_and_memory_readouts_match_the_frontend() {
        assert_eq!(fmt_tokens(0), "0");
        assert_eq!(fmt_tokens(903), "903");
        assert_eq!(fmt_tokens(60_900), "60.9K");
        assert_eq!(fmt_tokens(1_000_000), "1.0M");
        assert_eq!(fmt_tokens_short(131_072), "131K");
        assert_eq!(fmt_tokens_short(1_000_000), "1M");
        assert_eq!(fmt_memory((105.5 * 1024.0f64.powi(3)) as u64), "105.5 GB");
        assert_eq!(fmt_gb((128.0f64 * 1024.0f64.powi(3)) as u64), "128 GB");
    }

    #[test]
    fn session_lines_carry_phase_rate_and_spend() {
        let row = ActiveProgress {
            id: "r1".into(),
            model: "Qwen4-35B-A3B".into(),
            engine: "splash".into(),
            protocol: "openai".into(),
            thread_id: None,
            started_at: 0.0,
            engine_phase: Some("decode".into()),
            tokens: 903,
            elapsed: 9.7,
            first_token_seconds: Some(0.82),
            tps: Some(131.0),
            prompt_tokens: Some(60_900),
            prompt_estimated: false,
            prompt_processed: Some(60_900),
        };
        assert_eq!(
            session_text(&row),
            "Qwen4-35B-A3B · 解码 131 tok/s · 9.7s · 输入 60.9K · 已生成 903 · 首字 820ms"
        );
    }
}
