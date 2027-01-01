// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! The menu bar item. Its visibility follows the Dock / menu bar setting, its
//! title carries the active engine's speed when the content setting asks for
//! it, and clicking it toggles the overview panel beneath the status item.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

#[cfg(target_os = "macos")]
use objc2::{define_class, MainThreadMarker};
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSFont, NSFontWeightRegular, NSPanel, NSResponder, NSWindow};
#[cfg(target_os = "macos")]
use objc2_foundation::NSObject;

#[cfg(target_os = "macos")]
define_class!(
    #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
    #[thread_kind = objc2::MainThreadOnly]
    #[name = "MimiTrayPanel"]
    struct MimiTrayPanel;

    impl MimiTrayPanel {
        /// Allow Escape and `windowDidBecomeKey:` / `windowDidResignKey:` auto-refresh
        /// and click-away dismissal to work on the non-activating panel.
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool {
            true
        }

        /// Never take main-window status away from the app's main window.
        #[unsafe(method(canBecomeMainWindow))]
        fn can_become_main_window(&self) -> bool {
            false
        }
    }
);

use crate::engine::runtime::EngineRuntimeView;
use crate::metrics::MetricsSnapshot;
use crate::state::AppState;

/// The menu bar icon source, shared with the initial build so re-applying the
/// content setting can put the same picture back after `"speed"` removed it.
const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/128x128.png");

/// The panel window's logical width, used to center it under the status item
/// and for the on-demand window builder.
const PANEL_WIDTH: f64 = 420.0;
/// The panel window's logical height, used to clamp it into the work area and
/// for the on-demand window builder.
const PANEL_HEIGHT: f64 = 560.0;
/// Gap between the status item and the panel's top edge.
const PANEL_TOP_GAP: f64 = 4.0;

/// Whether the left mouse button is down on the status item: set by the tray's
/// press event and cleared by the release event that toggles the panel. The
/// focus-loss dismissal checks it so it leaves that toggle alone.
static TRAY_LEFT_PRESSED: AtomicBool = AtomicBool::new(false);

/// The class the panel window had before `configure_panel` swapped it to
/// `MimiTrayPanel`. Restored before the window is released: the instance was
/// allocated for that class, and freeing it under the substitute class trips
/// AppKit's dealloc checks.
#[cfg(target_os = "macos")]
static PANEL_BASE_CLASS: AtomicUsize = AtomicUsize::new(0);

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
                button_state,
                ..
            } = event
            {
                match button_state {
                    MouseButtonState::Down => {
                        TRAY_LEFT_PRESSED.store(true, Ordering::Relaxed);
                    }
                    MouseButtonState::Up => {
                        TRAY_LEFT_PRESSED.store(false, Ordering::Relaxed);
                        toggle_panel(tray);
                    }
                }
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

/// Configure the tray panel as a non-activating floating `NSPanel` that sits at
/// `NSPopUpMenuWindowLevel` across all spaces, including another app's
/// fullscreen space. Ordinary `NSWindow` instances are pushed behind fullscreen
/// apps or trigger a space switch when `ActivationPolicy::Regular` is active.
/// Safe to call repeatedly: every mutation is guarded or idempotent.
pub fn configure_panel<R: tauri::Runtime>(panel: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::AnyObject;
        use objc2::ClassType;
        use objc2_app_kit::{
            NSPopUpMenuWindowLevel, NSWindowCollectionBehavior, NSWindowStyleMask,
        };
        let Ok(raw) = panel.ns_window() else {
            return;
        };
        if raw.is_null() {
            return;
        }
        let panel_cls = MimiTrayPanel::class();
        // Step 1: swap the runtime class to MimiTrayPanel once. Use raw FFI
        // instead of `AnyObject::set_class` because objc2's wrapper debug-asserts
        // exact instance-size equality; TaoWindow carries 2 bytes of non-Drop
        // ivars (536 bytes vs NSPanel's 528 bytes), so the wrapper would panic
        // in debug builds.
        let current_cls = unsafe { &*(raw as *const AnyObject) }.class();
        if current_cls != panel_cls
            && NSPanel::class().instance_size() == NSWindow::class().instance_size()
            && panel_cls.instance_size() <= current_cls.instance_size()
        {
            let _ = PANEL_BASE_CLASS.compare_exchange(
                0,
                current_cls as *const objc2::runtime::AnyClass as usize,
                Ordering::Relaxed,
                Ordering::Relaxed,
            );
            unsafe {
                objc2::ffi::object_setClass(raw.cast(), panel_cls);
            }
        }
        // NSWindow is a pointer-sized wrapper around the Objective-C object,
        // so the raw handle borrows as a reference for the window's lifetime.
        let window = unsafe { &*(raw as *const NSWindow) };
        // Step 2: add `NonactivatingPanel` after the class swap so clicking the
        // panel never activates MIMI over a fullscreen app. Restore first
        // responder because `setStyleMask:` can rebuild the window's frame view.
        let mask = window.styleMask();
        if !mask.contains(NSWindowStyleMask::NonactivatingPanel) {
            window.setStyleMask(mask | NSWindowStyleMask::NonactivatingPanel);
            if let Some(content_view) = window.contentView() {
                let _ = window.makeFirstResponder(Some(&content_view));
            }
        }
        // Step 3: configure NSPanel-specific properties once converted.
        let is_panel = unsafe { &*(raw as *const AnyObject) }.class() == panel_cls;
        if is_panel {
            let ns_panel = unsafe { &*(raw as *const NSPanel) };
            if !ns_panel.isFloatingPanel() {
                ns_panel.setFloatingPanel(true);
            }
            ns_panel.setBecomesKeyOnlyIfNeeded(false);
            ns_panel.setWorksWhenModal(true);
        }
        // Step 4: apply level and space behavior AFTER `setFloatingPanel(true)`,
        // which resets the window level back to `NSFloatingWindowLevel` (3).
        // `hidesOnDeactivate` defaults to YES on NSPanel and must be cleared so
        // the non-activating panel stays visible while another app is active.
        // Do not combine `MoveToActiveSpace` with `CanJoinAllSpaces` — AppKit
        // rejects that combination.
        window.setHidesOnDeactivate(false);
        window.setLevel(NSPopUpMenuWindowLevel);
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = panel;
    }
}

/// Show the panel above fullscreen apps without activating MIMI. Tauri's
/// `set_focus()` calls `NSApp.activateIgnoringOtherApps(true)`, which breaks
/// non-activating overlay semantics and can pull focus away from the fullscreen
/// space.
#[cfg(target_os = "macos")]
fn show_panel_macos<R: tauri::Runtime>(panel: &tauri::WebviewWindow<R>) {
    let Ok(raw) = panel.ns_window() else {
        let _ = panel.show();
        return;
    };
    if raw.is_null() {
        let _ = panel.show();
        return;
    }
    let window = unsafe { &*(raw as *const NSWindow) };
    window.orderFrontRegardless();
    window.makeKeyAndOrderFront(None);
}

/// Whether a panel that lost focus should close now: visible and unfocused,
/// and not yielding to a left press on the status item. During that press the
/// release's tray toggle owns the close; closing here first would make the
/// toggle read the panel as hidden and reopen it, flickering.
fn hides_on_focus_loss(panel_visible: bool, panel_focused: bool, tray_left_pressed: bool) -> bool {
    panel_visible && !panel_focused && !tray_left_pressed
}

/// Build the panel window on demand. The panel used to be declared in
/// `tauri.conf.json` with `visible: false`, which kept a second WebView and its
/// WebContent process alive for the whole session even if the tray panel was
/// never opened.
fn create_panel<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<tauri::WebviewWindow<R>> {
    let panel =
        tauri::WebviewWindowBuilder::new(app, "panel", tauri::WebviewUrl::App("index.html".into()))
            .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .accept_first_mouse(true)
            .visible(false)
            .build()
            .ok()?;
    // Swap to the non-activating NSPanel before it is ever shown, so fullscreen
    // spaces treat it like a popup instead of activating MIMI.
    configure_panel(&panel);
    Some(panel)
}

fn show_panel<R: tauri::Runtime>(tray: &tauri::tray::TrayIcon<R>, panel: &tauri::WebviewWindow<R>) {
    // Re-assert the NSPanel class, level, and space behavior right before
    // showing so the panel stays above any fullscreen space.
    configure_panel(panel);
    #[cfg(target_os = "macos")]
    {
        let _ = position_panel_macos(tray, panel);
        show_panel_macos(panel);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = panel.show();
        let _ = panel.set_focus();
    }
}

/// Destroy the panel window through `destroy_panel`. Used by the close-request
/// interception so JS `close()` cannot free the window under the substituted
/// NSPanel class.
pub fn dismiss_panel<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(panel) = app.get_webview_window("panel") {
        destroy_panel(&panel);
    }
}

/// Restore the panel window to its allocating class and destroy it, releasing
/// the JS window and its WebContent process. Callers must not use Tauri's
/// generic `close`/`destroy` on the panel without going through here: freeing
/// the instance under the substituted `MimiTrayPanel` class raises an AppKit
/// exception that aborts the process.
fn destroy_panel<R: tauri::Runtime>(panel: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::AnyObject;
        use objc2::ClassType;
        if let Ok(raw) = panel.ns_window() {
            if !raw.is_null() {
                let current_cls = unsafe { &*(raw as *const AnyObject) }.class();
                if current_cls == MimiTrayPanel::class() {
                    let base = PANEL_BASE_CLASS.load(Ordering::Relaxed);
                    if base != 0 {
                        unsafe {
                            objc2::ffi::object_setClass(
                                raw.cast(),
                                base as *const objc2::runtime::AnyClass,
                            );
                        }
                    }
                }
            }
        }
    }
    let _ = panel.destroy();
}

/// Dismiss the panel when it loses focus, immediately: clicking anywhere else
/// closes it without a grace period. Destroying instead of hiding releases the
/// panel's WebContent process; the next tray click builds a fresh one. A left
/// press on the status item is the one exception: its press event is dispatched
/// ahead of the window's focus-loss event, so the flag is already set and the
/// release's toggle closes the panel.
pub fn hide_panel_on_focus_loss<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    let visible = panel.is_visible().unwrap_or(false);
    let focused = panel.is_focused().unwrap_or(false);
    if hides_on_focus_loss(visible, focused, TRAY_LEFT_PRESSED.load(Ordering::Relaxed)) {
        destroy_panel(&panel);
    }
}

/// Toggle the panel window under the status item: a click while it is visible
/// closes it, otherwise position it beneath the clicked status item and show
/// it, creating the window if this is the first open since it was dismissed.
fn toggle_panel<R: tauri::Runtime>(tray: &tauri::tray::TrayIcon<R>) {
    let app = tray.app_handle();
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            destroy_panel(&panel);
            return;
        }
        show_panel(tray, &panel);
        return;
    }
    let Some(panel) = create_panel(app) else {
        return;
    };
    show_panel(tray, &panel);
}

/// Pure placement geometry in AppKit screen points (bottom-left origin): center
/// the panel horizontally under the status item's center and clamp it into the
/// display's work area, hanging its top edge just below the menu bar. Returns
/// the window's bottom-left origin for `setFrameOrigin`.
fn panel_origin(item_center_x: f64, item_bottom_y: f64, work: (f64, f64, f64, f64)) -> (f64, f64) {
    let (work_x, work_y, work_width, work_height) = work;
    let mut x = item_center_x - PANEL_WIDTH / 2.0;
    let max_x = (work_x + work_width - PANEL_WIDTH).max(work_x);
    x = x.clamp(work_x, max_x);
    // The work area's top edge sits just below the menu bar on normal spaces.
    // In a fullscreen space with an auto-hidden menu bar, `visibleFrame` can
    // still span the full display height, so cap the anchor at the status
    // item's bottom edge to keep the panel below the revealed menu bar.
    // When the work area is shorter than the panel, anchor its bottom to the
    // work area's bottom instead of hanging it off-screen.
    let work_top = work_y + work_height;
    let anchor_top = if item_bottom_y > work_y {
        work_top.min(item_bottom_y)
    } else {
        work_top
    };
    let max_y = work_y + (work_height - PANEL_HEIGHT).max(0.0);
    let y = (anchor_top - PANEL_TOP_GAP - PANEL_HEIGHT).clamp(work_y, max_y);
    (x, y)
}

#[cfg(target_os = "macos")]
struct TrayGeometry {
    center_x: f64,
    bottom_y: f64,
    work: (f64, f64, f64, f64),
}

/// The status item's center X, its bottom edge Y, and its display's work area,
/// all in AppKit screen points (bottom-left origin). Reading them straight from
/// AppKit keeps the placement in one coordinate space: the click event's rect
/// lives in a pre-flipped physical-pixel space whose scale a HiDPI display does
/// not line up with the monitors' top-left-origin logical bounds, which is what
/// made the panel land on the wrong display. `None` when the chain is
/// unavailable.
#[cfg(target_os = "macos")]
fn tray_appkit_geometry<R: tauri::Runtime>(
    tray: &tauri::tray::TrayIcon<R>,
) -> Option<TrayGeometry> {
    tray.with_inner_tray_icon(|inner| {
        let item = inner.ns_status_item()?;
        let mtm = MainThreadMarker::new()?;
        let button = item.button(mtm)?;
        let window = button.window()?;
        let screen = window.screen()?;
        let frame = window.frame();
        let visible = screen.visibleFrame();
        Some(TrayGeometry {
            center_x: frame.origin.x + frame.size.width / 2.0,
            bottom_y: frame.origin.y,
            work: (
                visible.origin.x,
                visible.origin.y,
                visible.size.width,
                visible.size.height,
            ),
        })
    })
    .ok()
    .flatten()
}

/// Position the panel beneath the status item on the display that owns it, in
/// AppKit coordinates end to end. Returns false when the status item's geometry
/// or the panel's window handle is unavailable, leaving the panel where it was.
#[cfg(target_os = "macos")]
fn position_panel_macos<R: tauri::Runtime>(
    tray: &tauri::tray::TrayIcon<R>,
    panel: &tauri::WebviewWindow<R>,
) -> bool {
    use objc2_foundation::NSPoint;
    let Some(geometry) = tray_appkit_geometry(tray) else {
        return false;
    };
    let (x, y) = panel_origin(geometry.center_x, geometry.bottom_y, geometry.work);
    let Ok(raw) = panel.ns_window() else {
        return false;
    };
    if raw.is_null() {
        return false;
    }
    // NSWindow is a pointer-sized wrapper around the Objective-C object, so the
    // raw handle borrows as a reference for the window's lifetime.
    let window = unsafe { &*(raw as *const NSWindow) };
    window.setFrameOrigin(NSPoint::new(x, y));
    true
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
            cancellable: false,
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
    fn focus_loss_hides_now_except_while_the_status_item_is_pressed() {
        // Clicking anywhere else hides the panel immediately.
        assert!(hides_on_focus_loss(true, false, false));
        // A left press on the status item takes key first; its release toggle
        // owns the hide, so the focus-loss handler must leave the panel alone.
        assert!(!hides_on_focus_loss(true, false, true));
        // Already hidden or still focused: nothing to hide.
        assert!(!hides_on_focus_loss(false, false, false));
        assert!(!hides_on_focus_loss(true, true, false));
    }

    #[test]
    fn panel_origin_centers_under_the_item_and_clamps_into_the_work_area() {
        // AppKit screen points, bottom-left origin. A 1512x945 display with a
        // 24pt menu bar and no Dock: visible frame origin (0, 0), size
        // (1512, 921), so the work area's top edge is at y = 921.
        let work = (0.0, 0.0, 1512.0, 921.0);
        // An item near the right edge right-aligns the panel inside the work
        // area instead of hanging it off the screen.
        let (x, y) = panel_origin(1400.0, 921.0, work);
        assert!((x - (1512.0 - PANEL_WIDTH)).abs() < 1e-9);
        assert!((y - (921.0 - PANEL_TOP_GAP - PANEL_HEIGHT)).abs() < 1e-9);
        // An item near the left edge left-aligns it to the work area's edge.
        let (x_left, _) = panel_origin(100.0, 921.0, work);
        assert!((x_left - 0.0).abs() < 1e-9);
        // An item in the middle centers the panel directly under it.
        let (x_mid, _) = panel_origin(756.0, 921.0, work);
        assert!((x_mid - (756.0 - PANEL_WIDTH / 2.0)).abs() < 1e-9);
        // A fullscreen space with an auto-hidden menu bar can report a visible
        // frame covering the whole display; anchor below the revealed status
        // item instead of overlapping the menu bar.
        let (_, y_fullscreen) = panel_origin(1400.0, 921.0, (0.0, 0.0, 1512.0, 945.0));
        assert!((y_fullscreen - (921.0 - PANEL_TOP_GAP - PANEL_HEIGHT)).abs() < 1e-9);
        // If the reported status item bottom is not above the work area origin,
        // fall back to the work area's top edge.
        let (_, y_fallback) = panel_origin(756.0, 0.0, work);
        assert!((y_fallback - (921.0 - PANEL_TOP_GAP - PANEL_HEIGHT)).abs() < 1e-9);
        // A work area shorter than the panel anchors its bottom to the work
        // area's bottom instead of pushing it off-screen.
        let (_, y_short) = panel_origin(756.0, 300.0, (0.0, 0.0, 1512.0, 300.0));
        assert!((y_short - 0.0).abs() < 1e-9);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tray_panel_class_matches_nspanel_layout() {
        use objc2::ClassType;
        assert_eq!(
            NSPanel::class().instance_size(),
            NSWindow::class().instance_size()
        );
        assert_eq!(
            MimiTrayPanel::class().instance_size(),
            NSPanel::class().instance_size()
        );
    }
}
