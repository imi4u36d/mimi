// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

mod app_skill;
mod attachments;
mod audio;
mod chat;
mod commands;
mod control;
mod downloads;
mod engine;
mod gateway;
mod hashing;
mod hub;
mod images;
mod logs;
mod metrics;
mod models;
mod packs;
mod paths;
mod settings;
mod sharing;
mod state;
mod sysmon;
mod text_tools;
mod threed;
mod tray;
mod tts;
mod updater;
mod videos;
mod voices;
#[cfg(target_os = "macos")]
mod window_zoom;
mod workspaces;

use std::sync::Arc;

use tauri::Manager;

use crate::paths::Paths;
use crate::state::AppState;

/// `kill` from an installer (or a crash) never runs Tauri's exit event, and
/// engines live in their own process group, so they would survive their parent
/// and be adopted as a second copy by the next launch. Route SIGTERM/SIGINT
/// through the same stop path as the tray menu.
fn install_termination_cleanup(state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        use tokio::signal::unix::{signal, SignalKind};
        let (Ok(mut terminate), Ok(mut interrupt)) = (
            signal(SignalKind::terminate()),
            signal(SignalKind::interrupt()),
        ) else {
            return;
        };
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
        state.log_line("app", "info", "收到退出信号，先停止引擎");
        state.runtime.kill_all_now(&state);
        std::process::exit(0);
    });
}

/// 解锁 macOS WKWebView 120Hz ProMotion 渲染上限：WebKit 默认开启内部特性
/// `PreferPageRenderingUpdatesNear60FPSEnabled`，会把 `requestAnimationFrame`
/// 限制在 60Hz。这里在运行时通过选择器检查后防御性关闭该特性；任何选择器
/// 缺失或变更时静默回退，不影响启动。
#[cfg(target_os = "macos")]
fn enable_high_refresh_rate(window: &tauri::WebviewWindow, state: &Arc<AppState>) {
    let state = state.clone();
    let _ = window.with_webview(move |webview| {
        use std::ffi::CStr;
        use std::os::raw::c_char;

        use objc2::msg_send;
        use objc2::runtime::{AnyClass, AnyObject, Bool};
        use objc2::sel;

        // Safety: executes on the main thread via Tauri's `with_webview` and
        // checks `respondsToSelector:` and null pointers before each message.
        unsafe {
            let wk: *mut AnyObject = webview.inner().cast();
            if wk.is_null() {
                return;
            }
            let responds: Bool = msg_send![wk, respondsToSelector: sel!(configuration)];
            if !responds.as_bool() {
                return;
            }
            let config: *mut AnyObject = msg_send![wk, configuration];
            if config.is_null() {
                return;
            }
            let responds: Bool = msg_send![config, respondsToSelector: sel!(preferences)];
            if !responds.as_bool() {
                return;
            }
            let prefs: *mut AnyObject = msg_send![config, preferences];
            if prefs.is_null() {
                return;
            }
            let Some(prefs_cls) = AnyClass::get(c"WKPreferences") else {
                return;
            };
            let responds: Bool = msg_send![prefs_cls, respondsToSelector: sel!(_features)];
            if !responds.as_bool() {
                return;
            }
            let responds: Bool =
                msg_send![prefs, respondsToSelector: sel!(_setEnabled:forFeature:)];
            if !responds.as_bool() {
                return;
            }
            let features: *mut AnyObject = msg_send![prefs_cls, _features];
            if features.is_null() {
                return;
            }
            let count: usize = msg_send![features, count];
            for idx in 0..count {
                let feature: *mut AnyObject = msg_send![features, objectAtIndex: idx];
                if feature.is_null() {
                    continue;
                }
                let has_key: Bool = msg_send![feature, respondsToSelector: sel!(key)];
                if !has_key.as_bool() {
                    continue;
                }
                let key: *mut AnyObject = msg_send![feature, key];
                if key.is_null() {
                    continue;
                }
                let has_utf8: Bool = msg_send![key, respondsToSelector: sel!(UTF8String)];
                if !has_utf8.as_bool() {
                    continue;
                }
                let c_ptr: *const c_char = msg_send![key, UTF8String];
                if c_ptr.is_null() {
                    continue;
                }
                if CStr::from_ptr(c_ptr).to_bytes() == b"PreferPageRenderingUpdatesNear60FPSEnabled"
                {
                    let _: () = msg_send![prefs, _setEnabled: Bool::NO, forFeature: feature];
                    state.log_line("app", "info", "已为 WKWebView 启用 120Hz 高刷渲染");
                    break;
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn enable_high_refresh_rate(window: &tauri::WebviewWindow, state: &Arc<AppState>) {
    let _ = (window, state);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Engine, gateway, and control traffic all targets 127.0.0.1, but reqwest
    // (>= 0.12.24) adopts the macOS system proxy automatically, and its system
    // matcher ignores the system bypass list. With a system proxy running
    // (Clash, FlClash, …), even loopback calls take a proxy hop, and a stopped
    // engine surfaces as an opaque HTTP 502 instead of a connection error.
    // Loopback never needs a proxy: append it to NO_PROXY before any client is
    // built, keeping entries a launcher may already have set. External fetches
    // (pack releases, HuggingFace / ModelScope) keep using the system proxy,
    // which is what makes them reachable at all.
    let bypass = std::env::var("NO_PROXY")
        .or_else(|_| std::env::var("no_proxy"))
        .unwrap_or_default();
    let no_proxy = if bypass.trim().is_empty() {
        "localhost,127.0.0.1,::1".to_string()
    } else {
        format!("{bypass},localhost,127.0.0.1,::1")
    };
    std::env::set_var("NO_PROXY", &no_proxy);
    std::env::set_var("no_proxy", &no_proxy);
    let app = tauri::Builder::default()
        // 应用内更新：检查 GitHub Releases、下载并验签更新包、原地替换 .app；
        // process 提供更新完成后的重启。
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let paths = Paths::discover();
            let _ = paths.ensure();
            let state = AppState::new(app.handle().clone(), paths);
            app.manage(state.clone());

            state.log_line(
                "app",
                "info",
                &format!("MIMI desktop {} 启动", env!("CARGO_PKG_VERSION")),
            );
            // Before the gateway or the UI can ask for an engine: attach to one
            // that outlived the previous app, or stop leftovers, so this launch
            // never stacks a second server on a new port.
            state.runtime.reconcile(&state);
            install_termination_cleanup(state.clone());
            let port = state.settings.read().value.gateway_port;
            gateway::spawn(state.clone(), port);
            control::spawn(state.clone());

            // The icon outlives the window: Settings can hide it later without
            // a restart, so the handle is kept on the state.
            if let Some(tray) = tray::install(app) {
                tray::apply_title_font(&tray);
                *state.tray.lock() = Some(tray);
            }
            // 解锁主窗口 WKWebView 120Hz ProMotion 渲染帧率，配合前端流式平滑器。
            if let Some(main_window) = app.get_webview_window("main") {
                enable_high_refresh_rate(&main_window, &state);
            }
            #[cfg(target_os = "macos")]
            window_zoom::install();
            let mode = state.settings.read().value.tray_icon.clone();
            if let Err(error) = tray::apply_mode(&state, &mode) {
                state.log_line("app", "warning", &format!("菜单栏初始化失败：{error}"));
            }
            let auto = state.engine_launch_candidates();
            if !auto.is_empty() {
                let state = state.clone();
                tauri::async_runtime::spawn(async move {
                    for (engine, model) in auto {
                        if let Err(error) = state.runtime.start(&state, &engine, model).await {
                            state.log_line(
                                "app",
                                "warning",
                                &format!("自动启动 {engine} 失败：{error}"),
                            );
                        }
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::log_js,
            commands::bootstrap,
            commands::refresh,
            commands::app_info,
            updater::check_update,
            commands::hardware_info,
            commands::system_memory_usage,
            commands::system_metrics,
            commands::update_settings,
            commands::hub_search,
            commands::hub_repo,
            commands::pack_index,
            commands::pack_tasks,
            commands::install_pack,
            commands::cancel_pack_install,
            commands::remove_pack,
            commands::engines,
            commands::refresh_packs,
            commands::start_engine,
            commands::stop_engine,
            commands::restart_engine,
            commands::activate_engine,
            commands::switch_model,
            commands::update_engine_config,
            commands::set_engine_tuning,
            commands::omlx_model_settings,
            commands::update_omlx_model_settings,
            commands::reset_omlx_model_settings,
            commands::apply_optimal_preset,
            commands::model_settings_fields,
            commands::update_model_settings,
            commands::reset_model_settings,
            commands::resolve_app_control_confirm,
            commands::model_aliases,
            commands::model_alias,
            commands::set_model_alias,
            commands::set_default_engine,
            commands::set_image_model,
            commands::synthesize_speech,
            commands::play_speech,
            commands::stop_speech,
            commands::models,
            commands::all_models,
            commands::delete_model,
            commands::draft_options,
            commands::set_draft_assignment,
            commands::download_model,
            commands::download_shared_model,
            commands::download_draft,
            commands::repo_installs,
            commands::delete_shared_model,
            commands::shared_models,
            commands::download_tasks,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::remove_download,
            commands::metrics,
            commands::engine_throughput,
            commands::chat_snapshot,
            commands::new_chat,
            commands::open_chat,
            commands::delete_chat,
            commands::delete_media,
            commands::rename_chat,
            commands::pin_chat,
            commands::move_chat,
            commands::set_chat_voice,
            commands::clear_chat,
            commands::send_message,
            commands::generate_video,
            commands::stop_message,
            commands::cancel_request,
            commands::logs,
            commands::clear_logs,
            commands::workspaces,
            commands::add_workspace,
            commands::choose_workspace,
            commands::remove_workspace,
            commands::pin_workspace,
            commands::gateway_info,
            commands::restart_gateway,
            commands::pick_attachments,
            commands::image_data_url,
            commands::save_pasted_image,
            commands::save_pasted_text,
            commands::save_image_as,
            commands::paste_image_from_clipboard,
            commands::set_launch_at_login,
            commands::set_tray_icon,
            commands::set_tray_content,
            commands::show_main_window,
            commands::quit_app,
            commands::open_path,
            commands::open_legal_doc,
            commands::reveal_path,
            commands::fullscreen_mode,
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                // 红色红绿灯只隐藏主窗口收进托盘：应用驻留后台，引擎与网关
                // 继续运行。真正退出只走托盘「退出」、Cmd+Q、SIGTERM/SIGINT
                // 或 CLI quit，那条路径才停引擎。
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            } else if window.label() == "panel" {
                match event {
                    // JS 的 close()（Esc 键）统一走 Rust 的销毁入口：面板窗口
                    // 换过 NSPanel 子类，直接由 Tauri 关闭会在释放时触发 AppKit
                    // 异常。收起即销毁，对应的 WebContent 进程随之退出。
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        tray::dismiss_panel(window.app_handle());
                    }
                    // 面板失焦即收起，点其他位置不再延迟。唯一例外是点菜单栏
                    // 图标本身：托盘按下事件先于失焦事件到达，由托盘松手时的
                    // toggle 收起面板，避免先隐藏再被当成“未显示”而重新打开。
                    tauri::WindowEvent::Focused(false) => {
                        tray::hide_panel_on_focus_loss(window.app_handle());
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building MIMI");

    app.run(|app_handle, event| {
        match event {
            // 点 Dock 图标唤回应用：窗口收进托盘后没有可见窗口，这里重新显示。
            tauri::RunEvent::Reopen { .. } => {
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                    state.tts_player.stop(&state);
                    state.runtime.kill_all_now(&state);
                }
            }
            _ => {}
        }
    });
}
