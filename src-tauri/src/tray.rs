// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! The menu bar item. Its visibility follows the Dock / menu bar setting, its
//! title carries the active engine's speed when the content setting asks for
//! it, and clicking it toggles the overview panel beneath the status item.

use std::sync::Arc;

use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalPosition, Manager, Rect};

#[cfg(target_os = "macos")]
use objc2::MainThreadMarker;
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSFont, NSFontWeightRegular};

use crate::engine::runtime::EngineRuntimeView;
use crate::metrics::MetricsSnapshot;
use crate::state::AppState;

/// The menu bar icon source, shared with the initial build so re-applying the
/// content setting can put the same picture back after `"speed"` removed it.
const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/128x128.png");

/// The panel window's logical width, used to center it under the status item.
/// Keep in step with the panel window's `width` in `tauri.conf.json`.
const PANEL_WIDTH: f64 = 420.0;
/// The panel window's logical height, used to clamp it into the work area.
const PANEL_HEIGHT: f64 = 560.0;
/// Gap between the status item and the panel's top edge.
const PANEL_TOP_GAP: f64 = 4.0;
/// Inset from the work area's right edge when no status item rect is available.
const PANEL_EDGE_MARGIN: f64 = 8.0;

/// What the status item currently shows. The engine poller refreshes once a
/// second; this cache keeps a no-change refresh from dispatching to the main
/// thread for a menu bar that already says exactly this.
#[derive(Clone, PartialEq)]
pub struct Render {
    pub title: Option<String>,
    pub icon: bool,
}

/// Build the menu bar icon. The icon exists for the whole run and only its
/// visibility follows the setting, so flipping "仅 Dock / Dock + 菜单栏 / 仅
/// 菜单栏" in Settings takes effect without a restart.
pub fn install(app: &mut tauri::App) -> Option<tauri::tray::TrayIcon> {
    let icon = tauri::image::Image::from_bytes(TRAY_ICON_BYTES)
        .ok()
        .map(|image| image.to_owned());
    let mut builder = TrayIconBuilder::with_id("mimi-tray").tooltip("MIMI");
    if let Some(icon) = icon {
        builder = builder.icon(icon);
    }
    builder
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let scale = tray_screen_scale(tray);
                toggle_panel(tray.app_handle(), rect, scale);
            }
        })
        .build(app)
        .ok()
}

/// Give the status item's title the monospaced-digit system font. The menu
/// bar font's digits are proportional, so a reading growing from "288" to
/// "1.2K" would change the item's width and shove the icons to its left;
/// monospaced digits make the fixed-width title measure the same on every
/// tick. Best-effort: failing leaves the default font, and the padded title
/// still narrows the jitter.
pub fn apply_title_font(tray: &tauri::tray::TrayIcon) {
    let _ = tray;
    #[cfg(target_os = "macos")]
    {
        let _ = tray.with_inner_tray_icon(|inner| {
            let Some(item) = inner.ns_status_item() else {
                return;
            };
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let Some(button) = item.button(mtm) else {
                return;
            };
            // 13pt is the size the menu bar renders titles with. The weight
            // is an extern static, hence the unsafe block.
            let font = unsafe {
                NSFont::monospacedDigitSystemFontOfSize_weight(13.0, NSFontWeightRegular)
            };
            button.setFont(Some(&font));
        });
    }
}

/// The scale of the display owning the status item, read straight from AppKit.
/// The click event's rect is physical pixels times that display's scale, and
/// with mixed-DPI monitors the physical intervals of different displays
/// overlap, so only the owning display's scale turns the rect back into an
/// unambiguous global point. `None` off macOS or when the chain is unavailable.
#[cfg(target_os = "macos")]
fn tray_screen_scale(tray: &tauri::tray::TrayIcon) -> Option<f64> {
    tray.with_inner_tray_icon(|inner| {
        let item = inner.ns_status_item()?;
        let mtm = MainThreadMarker::new()?;
        let button = item.button(mtm)?;
        let window = button.window()?;
        let screen = window.screen()?;
        Some(screen.backingScaleFactor())
    })
    .ok()
    .flatten()
}

#[cfg(not(target_os = "macos"))]
fn tray_screen_scale(_tray: &tauri::tray::TrayIcon) -> Option<f64> {
    None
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
    let snapshot = state.meter.snapshot();
    let title = speed_title(state, &content, &snapshot);
    // "speed" with nothing to show would leave an empty, unclickable item; the
    // icon keeps it visible and clickable.
    let icon = content != "speed" || title.is_none();
    let render = Render { title, icon };
    // Startup's reconcile emits engine views before the status item exists:
    // remember nothing then, or the first refresh after install would consider
    // itself already applied and leave the item without its icon or title.
    let tray = state.tray.lock();
    let Some(tray) = tray.as_ref() else {
        return;
    };
    let (icon_changed, title_changed) = {
        let cache = state.tray_render.lock();
        match cache.as_ref() {
            None => (true, true),
            Some(prev) => (prev.icon != render.icon, prev.title != render.title),
        }
    };
    if !(icon_changed || title_changed) {
        return;
    }
    let mut applied = true;
    if icon_changed {
        applied &= if render.icon {
            match tauri::image::Image::from_bytes(TRAY_ICON_BYTES) {
                Ok(image) => tray.set_icon(Some(image)).is_ok(),
                Err(_) => false,
            }
        } else {
            tray.set_icon(None).is_ok()
        };
    }
    if title_changed {
        applied &= tray.set_title(render.title.as_deref()).is_ok();
    }
    // The cache records what the status item actually took: a failed native
    // call must stay retryable on the next refresh.
    if applied {
        let mut cache = state.tray_render.lock();
        *cache = Some(render.clone());
    }
}

/// Make the panel follow the user across spaces, including a fullscreen one.
/// The panel is created hidden on the space that was active at launch; a plain
/// window stays on that space, so clicking the status item while another app
/// is fullscreen shows it behind the fullscreen window — invisible. Joining
/// all spaces puts it on whatever space is active, and the fullscreen
/// auxiliary behavior lets it float over the fullscreen window instead of
/// being pulled into its tile.
pub fn configure_panel_spaces<R: tauri::Runtime>(panel: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
        let Ok(raw) = panel.ns_window() else {
            return;
        };
        if raw.is_null() {
            return;
        }
        // NSWindow is a pointer-sized wrapper around the Objective-C object,
        // so the raw handle borrows as a reference for the window's lifetime.
        let window = unsafe { &*(raw as *const NSWindow) };
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = panel;
    }
}

/// Toggle the panel window under the status item: a click while it is visible
/// hides it, otherwise position it beneath the clicked status item and focus.
fn toggle_panel(app: &AppHandle, rect: Rect, tray_scale: Option<f64>) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    if panel.is_visible().unwrap_or(false) {
        let _ = panel.hide();
        return;
    }
    position_panel(&panel, rect, tray_scale);
    let _ = panel.show();
    let _ = panel.set_focus();
}

/// Place the panel centered beneath the status item's rect, clamped into the
/// status item's monitor work area. Falls back to the primary display's
/// top-right corner below the menu bar when the rect is unavailable.
fn position_panel<R: tauri::Runtime>(
    panel: &tauri::WebviewWindow<R>,
    rect: Rect,
    tray_scale: Option<f64>,
) {
    let monitors = panel.available_monitors().unwrap_or_default();
    let position = rect.position.to_physical::<f64>(1.0);
    let size = rect.size.to_physical::<u32>(1.0);
    let has_rect = size.width > 0 && size.height > 0;
    // The owning display's scale turns the physical rect back into the global
    // point space, where each display's logical bounds are disjoint.
    let scale = tray_scale.unwrap_or(1.0);
    let point = (
        (position.x + size.width as f64 / 2.0) / scale,
        (position.y + size.height as f64) / scale,
    );
    let bounds: Vec<(f64, f64, f64, f64, f64)> = monitors
        .iter()
        .map(|monitor| {
            (
                monitor.scale_factor(),
                monitor.position().x as f64,
                monitor.position().y as f64,
                monitor.size().width as f64,
                monitor.size().height as f64,
            )
        })
        .collect();
    let owned = if has_rect {
        monitor_index_for_point(&bounds, point).map(|index| monitors[index].clone())
    } else {
        None
    };
    let Some(monitor) = owned.or_else(|| panel.primary_monitor().ok().flatten()) else {
        return;
    };
    let work = monitor.work_area();
    let position = panel_position(
        &rect,
        (
            work.position.x as f64,
            work.position.y as f64,
            work.size.width as f64,
            work.size.height as f64,
        ),
        monitor.scale_factor(),
    );
    let _ = panel.set_position(position);
}

/// Pure display matching: `monitors` carries each display's physical bounds
/// and scale, `point` the tray's global point. Mixed-DPI displays overlap in
/// physical pixels, so match in point space, where their logical bounds are
/// disjoint and the match is unique.
fn monitor_index_for_point(
    monitors: &[(f64, f64, f64, f64, f64)],
    point: (f64, f64),
) -> Option<usize> {
    monitors.iter().position(|(scale, x, y, width, height)| {
        point.0 >= x / scale
            && point.0 < (x + width) / scale
            && point.1 >= y / scale
            && point.1 < (y + height) / scale
    })
}

/// Pure placement geometry: center the panel under the status item's rect at
/// the target monitor's scale, or fall back to the work area's top-right
/// corner; clamp both axes into the work area so the panel stays reachable.
fn panel_position(rect: &Rect, work: (f64, f64, f64, f64), scale: f64) -> LogicalPosition<f64> {
    // The work area and the rect are physical pixels of the target display;
    // the placement math runs in its logical points.
    let (work_x, work_y, work_width, work_height) = (
        work.0 / scale,
        work.1 / scale,
        work.2 / scale,
        work.3 / scale,
    );
    let position = rect.position.to_physical::<f64>(1.0);
    let size = rect.size.to_physical::<u32>(1.0);
    let has_rect = size.width > 0 && size.height > 0;
    let (x, y) = if has_rect {
        let center = (position.x + size.width as f64 / 2.0) / scale;
        let below = (position.y + size.height as f64) / scale + PANEL_TOP_GAP;
        (center - PANEL_WIDTH / 2.0, below)
    } else {
        (
            work_x + work_width - PANEL_WIDTH - PANEL_EDGE_MARGIN,
            work_y + PANEL_TOP_GAP,
        )
    };
    let max_x = work_x + (work_width - PANEL_WIDTH).max(0.0);
    let max_y = work_y + (work_height - PANEL_HEIGHT).max(0.0);
    LogicalPosition::new(x.clamp(work_x, max_x), y.clamp(work_y, max_y))
}

/// The menu bar's speed readout: one number — the active engine's decode rate
/// while it decodes, its prefill rate otherwise — in the fixed-width shape
/// [`fmt_title_rate`] gives. `None` when no engine runs or nothing is being
/// processed, which is also what makes `"speed"` fall back to the icon.
fn speed_title(state: &AppState, content: &str, snapshot: &MetricsSnapshot) -> Option<String> {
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
    let rate = decode_tps(Some(engine.as_str()), &view, snapshot).or_else(|| {
        view.throughput
            .as_ref()
            .and_then(|tp| tp.live_prefill_tps)
            .filter(|value| *value > 0.0)
    })?;
    Some(fmt_title_rate(rate))
}

/// The decode rate for one engine, in the overview's order of trust: the
/// engine's own window-measured rate first — MTPLX's `latest` value is a
/// finished request's final rate, which the overview discards — then the
/// meter's live window rate over this engine's requests, which every engine
/// reports through the gateway.
fn decode_tps(
    engine: Option<&str>,
    view: &EngineRuntimeView,
    snapshot: &MetricsSnapshot,
) -> Option<f64> {
    let throughput = view.throughput.as_ref();
    if throughput.is_some_and(|tp| tp.live_decode_measured) {
        if let Some(value) = throughput
            .and_then(|tp| tp.live_decode_tps)
            .filter(|value| *value > 0.0)
        {
            return Some(value);
        }
    }
    let total: f64 = snapshot
        .active
        .iter()
        .filter(|row| engine.is_none_or(|id| row.engine == id))
        .filter_map(|row| row.tps)
        .sum();
    (total > 0.05).then_some(total)
}

/// One menu bar readout: the overview's K abbreviation, floored so a value
/// near a tier boundary can never grow the field, then padded with an
/// invisible trailing space to exactly four characters. With the
/// monospaced-digit font that keeps every field the same width, so a reading
/// changing never moves the icons beside the status item.
fn fmt_title_rate(value: f64) -> String {
    let core = if value >= 10_000_000.0 {
        format!("{:.0}M", (value / 1_000_000.0).floor())
    } else if value >= 1_000_000.0 {
        format!("{:.1}M", (value / 100_000.0).floor() / 10.0)
    } else if value >= 10_000.0 {
        format!("{:.0}K", (value / 1_000.0).floor())
    } else if value >= 1_000.0 {
        format!("{:.1}K", (value / 100.0).floor() / 10.0)
    } else if value >= 100.0 {
        format!("{:.0}", value.floor())
    } else if value >= 10.0 {
        format!("{:.1}", (value * 10.0).floor() / 10.0)
    } else {
        format!("{:.2}", (value * 100.0).floor() / 100.0)
    };
    if core.len() == 3 {
        format!("{core} ")
    } else {
        core
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::runtime::EngineThroughput;
    use crate::metrics::ActiveProgress;

    #[test]
    fn decode_falls_back_to_the_meter_when_the_engine_does_not_measure() {
        let mut view = EngineRuntimeView {
            throughput: Some(EngineThroughput {
                live_decode_tps: Some(42.5),
                // MTPLX shape: a finished request's final rate, not a live one.
                live_decode_measured: false,
                ..Default::default()
            }),
            ..Default::default()
        };
        let mut snapshot = MetricsSnapshot {
            recent: Vec::new(),
            samples: Vec::new(),
            active: Vec::new(),
            usage: Default::default(),
            live_tps: 0.0,
        };
        snapshot.active.push(ActiveProgress {
            id: "r1".into(),
            model: "m".into(),
            engine: "splash".into(),
            protocol: "openai".into(),
            thread_id: None,
            started_at: 0.0,
            engine_phase: None,
            tokens: 0,
            elapsed: 0.0,
            first_token_seconds: None,
            tps: Some(131.0),
            prompt_tokens: None,
            prompt_estimated: false,
            prompt_processed: None,
        });
        assert_eq!(decode_tps(None, &view, &snapshot), Some(131.0));
        assert_eq!(decode_tps(Some("mtplx"), &view, &snapshot), None);
        view.throughput.as_mut().unwrap().live_decode_measured = true;
        assert_eq!(decode_tps(None, &view, &snapshot), Some(42.5));
    }

    #[test]
    fn title_rate_is_a_fixed_four_character_field() {
        assert_eq!(fmt_title_rate(4400.0), "4.4K");
        assert_eq!(fmt_title_rate(12_345.0), "12K ");
        assert_eq!(fmt_title_rate(288.0), "288 ");
        assert_eq!(fmt_title_rate(42.56), "42.5");
        assert_eq!(fmt_title_rate(9.75), "9.75");
        assert_eq!(fmt_title_rate(999_999.0), "999K");
        assert_eq!(fmt_title_rate(4_400_000.0), "4.4M");
        assert_eq!(fmt_title_rate(12_345_678.0), "12M ");
        // The width invariant: every field measures exactly four characters,
        // so the title never changes the status item's width.
        for value in [
            0.01,
            9.99,
            10.0,
            99.9,
            100.0,
            999.0,
            1_000.0,
            9_999.0,
            10_000.0,
            999_999.0,
            1_000_000.0,
            9_999_999.0,
            12_345_678.0,
        ] {
            assert_eq!(fmt_title_rate(value).chars().count(), 4, "value {value}");
        }
    }

    #[test]
    fn panel_position_follows_the_monitor_scale_and_clamps() {
        // Real physical work areas: a 2x display's 3024x1890 panel space is
        // 1512x945 logical points, a 1x display's 1512x945 is the same in
        // points. Passing logical values here would mask the unit bug.
        let work_2x = (0.0, 50.0, 3024.0, 1890.0);
        let work_1x = (0.0, 50.0, 1512.0, 945.0);
        let rect = Rect {
            position: tauri::PhysicalPosition::new(600.0, 48.0).into(),
            size: tauri::PhysicalSize::new(40u32, 54u32).into(),
        };
        // The same physical rect lands at different logical places on a 2x and
        // a 1x monitor: the monitor's scale decides, not the panel's own.
        let two_x = panel_position(&rect, work_2x, 2.0);
        assert!((two_x.x - (620.0 / 2.0 - PANEL_WIDTH / 2.0)).abs() < 1e-9);
        assert!((two_x.y - ((48.0 + 54.0) / 2.0 + PANEL_TOP_GAP)).abs() < 1e-9);
        let one_x = panel_position(&rect, work_1x, 1.0);
        assert!((one_x.x - (620.0 - PANEL_WIDTH / 2.0)).abs() < 1e-9);
        assert!((one_x.y - (48.0 + 54.0 + PANEL_TOP_GAP)).abs() < 1e-9);
        // A tray at the 2x display's right edge clamps inside its logical
        // width instead of hanging off the screen.
        let edge = Rect {
            position: tauri::PhysicalPosition::new(2900.0, 48.0).into(),
            size: tauri::PhysicalSize::new(40u32, 54u32).into(),
        };
        let clamped = panel_position(&edge, work_2x, 2.0);
        assert!((clamped.x - (1512.0 - PANEL_WIDTH)).abs() < 1e-9);
        // A work area too short for the panel clamps y the same way.
        let short = panel_position(&rect, (0.0, 50.0, 3024.0, 1160.0), 2.0);
        assert!((short.y - (50.0 / 2.0 + (1160.0 / 2.0 - PANEL_HEIGHT))).abs() < 1e-9);
        // No rect at all: the work area's top-right corner in logical points.
        let none = Rect {
            position: tauri::PhysicalPosition::new(0.0, 0.0).into(),
            size: tauri::PhysicalSize::new(0u32, 0u32).into(),
        };
        let corner = panel_position(&none, work_2x, 2.0);
        assert!((corner.x - (3024.0 / 2.0 - PANEL_WIDTH - PANEL_EDGE_MARGIN)).abs() < 1e-9);
        assert!((corner.y - (50.0 / 2.0 + PANEL_TOP_GAP)).abs() < 1e-9);
    }

    #[test]
    fn monitor_matching_resolves_mixed_scale_displays() {
        // A 2x built-in display and a 1x external display whose physical
        // intervals overlap ([0,3024] vs [1512,4072]): matching in point
        // space keeps the two displays' logical bounds disjoint.
        let monitors = [
            (2.0, 0.0, 0.0, 3024.0, 1890.0),
            (1.0, 1512.0, 0.0, 2560.0, 1440.0),
        ];
        // A tray on the external display (point 2000) matches only it.
        assert_eq!(monitor_index_for_point(&monitors, (2000.0, 100.0)), Some(1));
        // A tray on the built-in display (point 700) matches only it.
        assert_eq!(monitor_index_for_point(&monitors, (700.0, 100.0)), Some(0));
        // The point-space edge 1512 belongs to the external display, matching
        // the half-open [x, x + width) bounds.
        assert_eq!(monitor_index_for_point(&monitors, (1512.0, 100.0)), Some(1));
        // Nothing on any display matches nowhere.
        assert_eq!(monitor_index_for_point(&monitors, (-10.0, 100.0)), None);
    }
}
