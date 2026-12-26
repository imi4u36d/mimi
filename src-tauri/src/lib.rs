// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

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
mod tray;
mod tts;
mod videos;
mod voices;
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
            // 把托盘面板配置为非激活 NSPanel 并置顶到弹出层、加入所有空间，
            // 否则在别的应用全屏时点击托盘图标会被全屏窗口遮挡。
            if let Some(panel) = app.get_webview_window("panel") {
                tray::configure_panel(&panel);
            }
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
            commands::pick_images,
            commands::image_data_url,
            commands::save_pasted_image,
            commands::save_image_as,
            commands::paste_image_from_clipboard,
            commands::set_launch_at_login,
            commands::set_tray_icon,
            commands::set_tray_content,
            commands::show_main_window,
            commands::quit_app,
            commands::open_path,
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
                // 面板失焦自动隐藏；延迟判定避免点击托盘时先隐藏再被托盘点击
                // 当成“再次显示”而闪烁。期间托盘点击已隐藏面板时直接返回。
                if let tauri::WindowEvent::Focused(false) = event {
                    let window = window.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                        if window.is_visible().unwrap_or(false)
                            && !window.is_focused().unwrap_or(false)
                        {
                            let _ = window.hide();
                        }
                    });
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
