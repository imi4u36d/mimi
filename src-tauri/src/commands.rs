// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::BTreeMap;
use std::path::{Component, Path};
use std::sync::Arc;

use base64::Engine as _;
use serde::Serialize;
use serde_json::json;
use tauri::{Manager, State};

use crate::chat::{ChatMessage, ChatSnapshot, SendReceipt, StreamRequest, UserAttachment};
use crate::downloads::DownloadTask;
use crate::engine::manifest::Tuning;
use crate::engine::runtime::EngineRuntimeView;
use crate::engine::store::EngineConfig;
use crate::logs::LogLine;
use crate::models::{Hardware, ModelRow, SystemMemoryUsage};
use crate::settings::Settings;
use crate::state::{AppSnapshot, AppState, EngineView};
use crate::workspaces::Workspace;

type Shared<'a> = State<'a, Arc<AppState>>;

#[tauri::command]
pub fn log_js(state: Shared<'_>, message: String) {
    state.log_line("app", "warning", &format!("webview: {message}"));
}

#[tauri::command]
pub fn bootstrap(state: Shared<'_>) -> AppSnapshot {
    state.snapshot()
}

#[tauri::command]
pub fn refresh(state: Shared<'_>) -> AppSnapshot {
    state.refresh_packs();
    state.snapshot()
}

#[tauri::command]
pub fn app_info(state: Shared<'_>) -> serde_json::Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "supportDir": state.paths.support.display().to_string(),
        "logsDir": state.paths.logs.display().to_string(),
        "startedAt": state.started_at,
    })
}

#[tauri::command]
pub fn hardware_info() -> Hardware {
    crate::models::hardware()
}

#[tauri::command]
pub fn system_memory_usage() -> SystemMemoryUsage {
    crate::models::system_memory_usage()
}

#[tauri::command]
pub async fn system_metrics() -> crate::sysmon::SystemMetrics {
    // IOKit / AppleSMC 都是同步阻塞调用，落到 blocking 线程池执行，
    // 不占用 Tauri 的异步工作线程。
    tauri::async_runtime::spawn_blocking(crate::sysmon::snapshot)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub fn update_settings(state: Shared<'_>, settings: Settings) -> Result<Settings, String> {
    let mut store = state.settings.write();
    let saved = store.update(settings)?;
    drop(store);
    state.emit("settings://changed", saved.clone());
    Ok(saved)
}

#[tauri::command]
pub async fn hub_search(
    state: Shared<'_>,
    query: String,
    sort: String,
    format: String,
    page: u32,
    source: String,
) -> Result<crate::hub::HubPage, String> {
    let state = state.inner().clone();
    Ok(crate::hub::search(&state, &query, &sort, &format, page, &source).await)
}

#[tauri::command]
pub async fn hub_repo(
    state: Shared<'_>,
    repo: String,
    source: Option<String>,
) -> Result<crate::hub::HubRepo, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| state.settings.read().value.hub_source.clone());
    Ok(crate::hub::repo(&state, &repo, &source).await)
}

#[tauri::command]
pub async fn pack_index(
    state: Shared<'_>,
    force: Option<bool>,
) -> Result<crate::packs::PackIndexView, String> {
    let state = state.inner().clone();
    Ok(crate::packs::PackInstaller::index(&state, force.unwrap_or(false)).await)
}

#[tauri::command]
pub fn pack_tasks(state: Shared<'_>) -> Vec<crate::packs::PackTaskView> {
    state.packs_installer.tasks()
}

#[tauri::command]
pub async fn install_pack(
    state: Shared<'_>,
    engine: String,
    version: String,
) -> Result<crate::packs::PackTaskView, String> {
    let state = state.inner().clone();
    state.packs_installer.start(&state, &engine, &version).await
}

#[tauri::command]
pub fn cancel_pack_install(state: Shared<'_>, id: String) {
    state.packs_installer.cancel(&id);
}

#[tauri::command]
pub async fn remove_pack(state: Shared<'_>, engine: String, version: String) -> Result<(), String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::packs::remove_pack(&app, &engine, &version))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn engines(state: Shared<'_>) -> Vec<EngineView> {
    state.engine_views()
}

#[tauri::command]
pub fn refresh_packs(state: Shared<'_>) -> Vec<EngineView> {
    state.refresh_packs();
    state.engine_views()
}

#[tauri::command]
pub async fn start_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.log_line("app", "info", &format!("请求启动引擎 {engine}"));
    state.runtime.start(&state, &engine, model).await
}

#[tauri::command]
pub async fn stop_engine(state: Shared<'_>, engine: String) -> Result<(), String> {
    let state = state.inner().clone();
    state.runtime.stop(&state, &engine).await
}

#[tauri::command]
pub async fn restart_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.runtime.restart(&state, &engine, model).await
}

#[tauri::command]
pub async fn activate_engine(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    state.runtime.activate(&state, &engine, model).await
}

#[tauri::command]
pub async fn switch_model(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> Result<EngineRuntimeView, String> {
    let state = state.inner().clone();
    let view = state.runtime.prepare_model(&state, &engine, &model).await?;
    state.emit(
        "models://changed",
        json!({"engine": engine, "model": model}),
    );
    Ok(view)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_engine_config(
    state: Shared<'_>,
    engine: String,
    enabled: Option<bool>,
    auto_start: Option<bool>,
    port: Option<u16>,
    last_model: Option<String>,
    tuning: Option<Tuning>,
    make_default: Option<bool>,
) -> Result<EngineView, String> {
    if auto_start == Some(true) || make_default == Some(true) {
        crate::engine::descriptor::ensure_chat_capable(&engine)?;
    }
    state.update_engine_config(&engine, |entry| {
        if let Some(enabled) = enabled {
            entry.enabled = enabled;
        }
        if let Some(auto_start) = auto_start {
            entry.auto_start = auto_start;
        }
        if let Some(port) = port {
            entry.port = Some(port);
        }
        if let Some(model) = last_model.clone() {
            entry.last_model = Some(model);
        }
        if let Some(tuning) = tuning.clone() {
            entry.tuning = Some(tuning);
        }
    })?;
    if make_default == Some(true) {
        state.config.write().set_default(&engine)?;
    }
    state
        .engine_views()
        .into_iter()
        .find(|view| view.id == engine)
        .ok_or_else(|| "引擎不存在".into())
}

/// Record which installed image model the `generate_images` tool should use by
/// default. This is only a preference for the drawing capability; it never
/// becomes the chat model and never starts the helper runtime.
#[tauri::command]
pub fn set_image_model(state: Shared<'_>, engine: String, model: String) -> Result<(), String> {
    if crate::images::image_engine(&state).as_deref() != Some(engine.as_str()) {
        return Err("这个引擎不提供画图能力".into());
    }
    if !crate::images::image_models(&state)
        .iter()
        .any(|row| row.id == model)
    {
        return Err(format!("没有这个图像模型：{model}"));
    }
    let slot = crate::engine::runtime::auxiliary_slot(&engine);
    state.update_engine_config(&slot, |entry| {
        entry.last_model = Some(model.clone());
    })?;
    state.emit("models://changed", json!({"engine": engine}));
    Ok(())
}

/// On-demand synthesis for the speaker button on an assistant message. The
/// voice tool uses the same helper/default model, but this path does not need
/// a chat turn or a persisted attachment.
#[tauri::command]
pub async fn synthesize_speech(
    state: Shared<'_>,
    text: String,
    instructions: Option<String>,
    voice: Option<String>,
    seed: Option<u64>,
) -> Result<String, String> {
    let state = state.inner().clone();
    crate::tts::synthesize_now(
        &state,
        &text,
        instructions.as_deref(),
        voice.as_deref(),
        seed,
    )
    .await
}

/// Play a generated WAV through the native player. The webview cannot start
/// audible media without a gesture, and a finished voice reply has to speak on
/// its own.
#[tauri::command]
pub fn play_speech(state: Shared<'_>, path: String) -> Result<(), String> {
    state.tts_player.play(state.inner(), &path)
}

#[tauri::command]
pub fn stop_speech(state: Shared<'_>) -> bool {
    state.tts_player.stop(state.inner())
}

#[tauri::command]
pub fn set_default_engine(state: Shared<'_>, engine: String) -> Result<(), String> {
    crate::engine::descriptor::ensure_chat_capable(&engine)?;
    state.config.write().set_default(&engine)
}

#[tauri::command]
pub fn models(state: Shared<'_>, engine: String) -> Vec<ModelRow> {
    let layout = crate::models::pack_layout(&state.paths, &engine);
    crate::models::installed_models(&state.paths, &engine, layout)
}

#[tauri::command]
pub fn all_models(state: Shared<'_>) -> Vec<ModelRow> {
    let mut rows = Vec::new();
    for view in state.engine_views() {
        rows.extend(view.models);
    }
    rows
}

#[tauri::command]
pub async fn delete_model(state: Shared<'_>, engine: String, model: String) -> Result<(), String> {
    let paths = state.paths.clone();
    let engine_for_delete = engine.clone();
    let model_for_delete = model.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::models::remove_model(&paths, &engine_for_delete, &model_for_delete)
    })
    .await
    .map_err(|error| error.to_string())??;
    state.log_line("app", "info", &format!("删除模型 {engine}/{model}"));
    state.emit("models://changed", json!({"engine": engine}));
    Ok(())
}

#[tauri::command]
pub fn draft_options(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> crate::models::DraftOptionsView {
    let config = state.config.read().config(&engine);
    let tuning = state.config.read().tuning(&engine);
    crate::models::draft_options(
        &state.paths,
        &engine,
        &model,
        config.draft_assignments.as_ref(),
        tuning.draft_model.as_deref(),
    )
}

#[tauri::command]
pub fn set_draft_assignment(
    state: Shared<'_>,
    engine: String,
    model: String,
    choice: String,
) -> Result<crate::state::EngineView, String> {
    if engine != "splash" {
        return Err("DFlash2 草稿头目前只用于 Splash".into());
    }
    let config = state.config.read().config(&engine);
    let tuning = state.config.read().tuning(&engine);
    let options = crate::models::draft_options(
        &state.paths,
        &engine,
        &model,
        config.draft_assignments.as_ref(),
        tuning.draft_model.as_deref(),
    );
    if !options.editable {
        return Err(options
            .note
            .clone()
            .unwrap_or_else(|| "这个模型不能单独绑定草稿头".into()));
    }
    let choice = match choice.as_str() {
        "auto" => crate::models::DraftChoice::Auto,
        "off" => crate::models::DraftChoice::Off,
        path => {
            let option = options
                .options
                .iter()
                .find(|option| option.path == path)
                .ok_or_else(|| "草稿头不在本机可选列表里".to_string())?;
            crate::models::DraftChoice::Custom(option.path.clone())
        }
    };
    state.update_engine_config(&engine, |entry| {
        crate::models::apply_draft_choice(&mut entry.draft_assignments, &model, &choice);
    })?;
    state.log_line(
        "app",
        "info",
        &format!(
            "Splash 草稿绑定：{model} → {}",
            match &choice {
                crate::models::DraftChoice::Auto => "自动",
                crate::models::DraftChoice::Off => "关闭",
                crate::models::DraftChoice::Custom(path) => path,
            }
        ),
    );
    state.emit(
        "models://changed",
        json!({"engine": engine, "model": model}),
    );
    state
        .engine_views()
        .into_iter()
        .find(|view| view.id == engine)
        .ok_or_else(|| "引擎不存在".into())
}

#[tauri::command]
pub fn download_model(
    state: Shared<'_>,
    engine: String,
    repo: String,
    variant: Option<String>,
    companion: Option<String>,
    source: Option<String>,
    update: Option<bool>,
) -> Result<DownloadTask, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| {
        crate::hub::default_download_source(&state.settings.read().value.hub_source).to_string()
    });
    let task = state.downloads.start_with_source(
        &state,
        &engine,
        &repo,
        variant,
        companion,
        &source,
        update.unwrap_or(false),
    )?;
    state.emit("download://progress", task.clone());
    Ok(task)
}

#[tauri::command]
pub fn download_draft(
    state: Shared<'_>,
    repo: String,
    variant: Option<String>,
    source: Option<String>,
    update: Option<bool>,
) -> Result<DownloadTask, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| {
        crate::hub::default_download_source(&state.settings.read().value.hub_source).to_string()
    });
    let task = state.downloads.start_draft_with_source(
        &state,
        &repo,
        variant,
        &source,
        update.unwrap_or(false),
    )?;
    state.emit("download://progress", task.clone());
    Ok(task)
}

#[tauri::command]
pub fn download_shared_model(
    state: Shared<'_>,
    engines: Vec<String>,
    repo: String,
    variant: Option<String>,
    companion: Option<String>,
    source: Option<String>,
    update: Option<bool>,
) -> Result<DownloadTask, String> {
    let state = state.inner().clone();
    let source = source.unwrap_or_else(|| {
        crate::hub::default_download_source(&state.settings.read().value.hub_source).to_string()
    });
    let task = state.downloads.start_shared_with_source(
        &state,
        &engines,
        &repo,
        variant,
        companion,
        &source,
        update.unwrap_or(false),
    )?;
    state.emit("download://progress", task.clone());
    Ok(task)
}

#[tauri::command]
pub fn repo_installs(state: Shared<'_>, repo: String) -> Vec<crate::downloads::RepoInstall> {
    crate::downloads::installs_for(&state.paths, &repo)
}

#[tauri::command]
pub async fn delete_shared_model(state: Shared<'_>, repo: String) -> Result<(), String> {
    let app = state.inner().clone();
    let repo_for_delete = repo.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::sharing::delete_shared(&app, &repo_for_delete)
    })
    .await
    .map_err(|error| error.to_string())??;
    state.log_line("app", "info", &format!("删除共享模型 {repo}"));
    state.emit("models://changed", json!({}));
    Ok(())
}

#[tauri::command]
pub fn shared_models(state: Shared<'_>) -> Vec<serde_json::Value> {
    crate::sharing::shared_summaries(&state.paths)
        .into_iter()
        .map(|(repo, engines, bytes)| {
            json!({
                "repo": repo,
                "engines": engines.into_iter().collect::<Vec<_>>(),
                "bytes": bytes,
            })
        })
        .collect()
}

#[tauri::command]
pub fn download_tasks(state: Shared<'_>) -> Vec<DownloadTask> {
    state.downloads.list()
}

#[tauri::command]
pub async fn pause_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.pause(&id);
    state.log_line("app", "info", &format!("暂停下载 {id}"));
    state.downloads.emit_task(&state, &id);
    Ok(())
}

#[tauri::command]
pub async fn resume_download(state: Shared<'_>, id: String) -> Result<DownloadTask, String> {
    let task = state
        .downloads
        .list()
        .into_iter()
        .find(|task| task.id == id)
        .ok_or_else(|| "没有这个下载任务".to_string())?;
    let started = match crate::downloads::resume_target(&task) {
        crate::downloads::ResumeTarget::Draft => state.downloads.start_draft_with_source(
            &state,
            &task.repo,
            task.variant.clone(),
            task.source.as_deref().unwrap_or("huggingFace"),
            task.updating,
        )?,
        crate::downloads::ResumeTarget::Shared(engines) => {
            state.downloads.start_shared_with_source(
                &state,
                &engines,
                &task.repo,
                task.variant.clone(),
                task.companion.clone(),
                task.source.as_deref().unwrap_or("huggingFace"),
                task.updating,
            )?
        }
        crate::downloads::ResumeTarget::Engine(engine) => state.downloads.start_with_source(
            &state,
            &engine,
            &task.repo,
            task.variant.clone(),
            task.companion.clone(),
            task.source.as_deref().unwrap_or("huggingFace"),
            task.updating,
        )?,
    };
    state.log_line("app", "info", &format!("继续下载 {id}"));
    state.emit("download://progress", started.clone());
    Ok(started)
}

#[tauri::command]
pub async fn cancel_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.cancel(&id);
    state.log_line("app", "info", &format!("取消下载 {id}"));
    state.downloads.emit_task(&state, &id);
    Ok(())
}

#[tauri::command]
pub async fn remove_download(state: Shared<'_>, id: String) -> Result<(), String> {
    state.downloads.remove(&id).await?;
    state.downloads.emit_all(&state);
    Ok(())
}

#[tauri::command]
pub fn metrics(state: Shared<'_>) -> crate::metrics::MetricsSnapshot {
    state.meter.snapshot()
}

/// The engine's instant-by-instant reading, for a page that repaints faster
/// than the poller's own second. Returns nothing when the engine is stopped,
/// does not answer, or reports no live work — a caller falls back to the
/// snapshot it already has rather than treating silence as zero.
#[tauri::command]
pub async fn engine_throughput(
    state: Shared<'_>,
    engine: String,
) -> Result<Option<crate::engine::runtime::EngineThroughput>, String> {
    Ok(state.runtime.live_throughput(&state, &engine).await)
}

#[tauri::command]
pub fn chat_snapshot(state: Shared<'_>) -> ChatSnapshot {
    state.chat.snapshot()
}

#[tauri::command]
pub fn new_chat(state: Shared<'_>, workspace_id: Option<String>) -> ChatSnapshot {
    state.chat.new_thread(workspace_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn open_chat(state: Shared<'_>, thread_id: String) -> Result<ChatSnapshot, String> {
    state
        .chat
        .open_thread(&thread_id)
        .ok_or_else(|| "会话不存在".to_string())?;
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn delete_chat(state: Shared<'_>, thread_id: String) -> ChatSnapshot {
    state.chat.delete_thread(&thread_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

/// A gallery delete path must be absolute, free of `..`, and live under the
/// support dir's `images/` or `videos/` folder. This command deletes real
/// files, so anything else — attachments, audio, a path outside the support
/// dir — is rejected before a single file is touched.
fn media_delete_target(support: &Path, value: &str) -> Result<(), String> {
    let path = Path::new(value);
    if !path.is_absolute() {
        return Err(format!("媒体路径不是绝对路径：{value}"));
    }
    for component in path.components() {
        if !matches!(component, Component::RootDir | Component::Normal(_)) {
            return Err(format!("媒体路径不合法：{value}"));
        }
    }
    let tail = path
        .strip_prefix(support)
        .map_err(|_| format!("媒体路径不在应用目录内：{value}"))?;
    let folder = tail
        .components()
        .next()
        .and_then(|component| component.as_os_str().to_str())
        .unwrap_or("");
    if folder != "images" && folder != "videos" {
        return Err(format!("只能删除画廊中的图片或视频：{value}"));
    }
    Ok(())
}

/// Delete generated gallery media: remove the files, then strip their
/// references from chat history so neither the gallery nor the transcript
/// keeps pointing at files that are gone. All-or-nothing: an invalid path
/// fails the whole batch before anything is deleted. A file that is already
/// gone still gets its history reference cleaned up.
#[tauri::command]
pub fn delete_media(state: Shared<'_>, paths: Vec<String>) -> Result<ChatSnapshot, String> {
    let support = state.paths.support.clone();
    let mut unique: Vec<String> = Vec::with_capacity(paths.len());
    for value in &paths {
        media_delete_target(&support, value)?;
        if !unique.iter().any(|seen| seen == value) {
            unique.push(value.clone());
        }
    }
    for value in &unique {
        match std::fs::remove_file(value) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("删除失败 {}：{error}", Path::new(value).display())),
        }
    }
    state.chat.remove_media(&unique);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn rename_chat(state: Shared<'_>, thread_id: String, title: String) -> ChatSnapshot {
    state.chat.rename_thread(&thread_id, &title);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn pin_chat(state: Shared<'_>, thread_id: String, pinned: bool) -> ChatSnapshot {
    state.chat.pin_thread(&thread_id, pinned);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn move_chat(
    state: Shared<'_>,
    thread_id: String,
    workspace_id: Option<String>,
) -> ChatSnapshot {
    state.chat.set_workspace(&thread_id, workspace_id);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_chat_voice(state: Shared<'_>, thread_id: String, enabled: bool) -> ChatSnapshot {
    state.chat.set_voice_replies(&thread_id, enabled);
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
pub fn clear_chat(state: Shared<'_>) -> ChatSnapshot {
    state.chat.clear_conversation();
    let snapshot = state.chat.snapshot();
    state.emit("chat://threads", &snapshot);
    snapshot
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn send_message(
    state: Shared<'_>,
    engine: String,
    model: String,
    text: String,
    images: Option<Vec<String>>,
    files: Option<Vec<UserAttachment>>,
    workspace_id: Option<String>,
    voice_replies: Option<bool>,
) -> Result<SendReceipt, String> {
    let state = state.inner().clone();
    send_chat_impl(
        state,
        engine,
        model,
        text,
        images,
        files,
        workspace_id,
        voice_replies,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn send_chat_impl(
    state: Arc<AppState>,
    engine: String,
    model: String,
    text: String,
    images: Option<Vec<String>>,
    files: Option<Vec<UserAttachment>>,
    workspace_id: Option<String>,
    voice_replies: Option<bool>,
) -> Result<SendReceipt, String> {
    if model.trim().is_empty() {
        return Err("先选择一个模型".into());
    }
    // Media checkpoints are capabilities, not chat weights. The pickers hide
    // them, but a persisted selection (or the control API) can still name one;
    // reject it here instead of sending a doomed chat request.
    let layout = crate::models::pack_layout(&state.paths, &engine);
    let model_path = crate::engine::store::model_path(&state.paths, &engine, layout, &model);
    if model_path.exists() {
        let name = model.rsplit('/').next().unwrap_or(&model);
        let capabilities = crate::models::model_capabilities(&model_path, name);
        if !capabilities.is_empty() && !capabilities.iter().any(|item| item == "chat") {
            return Err(format!("{model} 没有聊天能力，不能作为聊天模型"));
        }
    }
    if text.trim().is_empty()
        && images.as_ref().map(|rows| rows.is_empty()).unwrap_or(true)
        && files.as_ref().map(|rows| rows.is_empty()).unwrap_or(true)
    {
        return Err("消息是空的".into());
    }
    let mut thread = state.chat.ensure_thread(workspace_id);
    let first_turn = thread.messages.is_empty();
    // Voice replies are per conversation. Persist the value alongside the
    // first message too, so a brand-new thread keeps the choice.
    if let Some(enabled) = voice_replies {
        if thread.voice_replies != enabled {
            state.chat.set_voice_replies(&thread.id, enabled);
            thread.voice_replies = enabled;
        }
    }
    let voice_replies = thread.voice_replies;
    let user = ChatMessage::user(
        text,
        Some(model.clone()),
        images.unwrap_or_default(),
        files.unwrap_or_default(),
    );
    let title_user = user.content.clone();
    let title_has_images = !user.user_image_paths.is_empty();
    let assistant = ChatMessage::assistant(model.clone());
    state.chat.append(&thread.id, user.clone());
    state.chat.append(&thread.id, assistant.clone());
    // The first user message sets the sidebar title inside `append`; carry it
    // on the start event so the list does not wait for a full snapshot.
    let title = state
        .chat
        .thread_title(&thread.id)
        .unwrap_or_else(|| thread.title.clone());
    let turn_id = assistant.id.clone();
    let cancel = state.chat.register_cancel(&turn_id);
    state.emit(
        "chat://start",
        json!({
            "threadId": thread.id,
            "turnId": turn_id,
            "workspaceId": thread.workspace_id,
            "voiceReplies": voice_replies,
            "title": title,
            "user": user,
            "assistant": assistant,
            "engine": engine,
            "model": model,
            "kind": "chat",
        }),
    );

    let task_state = state.clone();
    let thread_id = thread.id.clone();
    let engine_for_task = engine.clone();
    let model_for_task = model.clone();
    let assistant_for_task = assistant.clone();
    let turn_for_task = turn_id.clone();
    let voice_cancel = cancel.clone();
    tauri::async_runtime::spawn(async move {
        let started = crate::logs::now_seconds();
        let outcome = crate::chat::run_turn(StreamRequest {
            state: &task_state,
            engine: &engine_for_task,
            model: &model_for_task,
            thread_id: &thread_id,
            turn_id: &turn_for_task,
            cancel,
            voice_replies,
        })
        .await;
        let mut message = assistant_for_task;
        let mut title_reply = String::new();
        match outcome {
            Ok(outcome) => {
                message.content = outcome.content;
                message.reasoning = if outcome.reasoning.is_empty() {
                    None
                } else {
                    Some(outcome.reasoning)
                };
                message.tool_calls = outcome.tool_calls;
                message.tool_results = outcome.tool_results;
                if !outcome.image_paths.is_empty() {
                    message.image_paths = outcome.image_paths.clone();
                    message.image_path = outcome.image_paths.first().cloned();
                    message.image_note = outcome
                        .image_note
                        .clone()
                        .or_else(|| Some("generate_images 工具生成".into()));
                    message.image_seed = outcome.image_seed;
                    message.image_model = outcome.image_model.clone();
                }
                if !outcome.model3d_paths.is_empty() {
                    message.model3d_paths = outcome.model3d_paths.clone();
                    message.model3d_note = outcome
                        .model3d_note
                        .clone()
                        .or_else(|| Some("generate_3d 工具生成".into()));
                }
                if !outcome.speech_paths.is_empty() {
                    message.speech_paths = outcome.speech_paths.clone();
                    message.speech_path = outcome.speech_paths.first().cloned();
                    message.speech_note = outcome
                        .speech_note
                        .clone()
                        .or_else(|| Some("generate_speech 工具生成".into()));
                    // A voice-only answer still needs a transcript in the
                    // bubble and in the next request's context.
                    if message.content.trim().is_empty() {
                        if let Some(text) = outcome.speech_text.clone() {
                            message.content = text;
                        }
                    }
                }
                message.prompt_tokens = Some(outcome.prompt_tokens);
                message.completion_tokens = Some(outcome.completion_tokens);
                message.cached_tokens = Some(outcome.cached_tokens);
                message.reasoning_tokens = outcome.reasoning_tokens;
                message.finish_reason = outcome.finish_reason;
                message.first_token_seconds = outcome.first_token_seconds;
                message.thinking_seconds = outcome.first_token_seconds;
                message.seconds = Some(outcome.seconds.max(0.0));
                message.interrupted = outcome.interrupted;
                message.streaming = false;
                let decode =
                    (outcome.seconds - outcome.first_token_seconds.unwrap_or(0.0)).max(0.05);
                let completion = if outcome.completion_tokens > 0 {
                    outcome.completion_tokens
                } else {
                    estimate_tokens(&message.content)
                        + estimate_tokens(message.reasoning.as_deref().unwrap_or(""))
                };
                message.tokens_per_second = if completion > 0 {
                    Some(completion as f64 / decode)
                } else {
                    None
                };
                // Per-conversation voice switch: speak the final answer on the
                // dedicated helper. A tool-generated voice already attached to
                // this turn wins over a second synthesis.
                if voice_replies
                    && !outcome.interrupted
                    && message.speech_paths.is_empty()
                    && !message.content.trim().is_empty()
                {
                    task_state.emit(
                        "chat://phase",
                        json!({
                            "threadId": thread_id,
                            "turnId": turn_for_task,
                            "phase": "正在生成语音",
                        }),
                    );
                    match crate::tts::synthesize_reply(&task_state, &message.content, &voice_cancel)
                        .await
                    {
                        Ok(speech) => {
                            message.speech_paths = speech.paths;
                            message.speech_path = message.speech_paths.first().cloned();
                            message.speech_note = Some(speech.note);
                        }
                        Err(error) => {
                            if !voice_cancel.is_cancelled() {
                                task_state.log_line(
                                    "tts",
                                    "warning",
                                    &format!("语音回复失败：{error}"),
                                );
                            }
                        }
                    }
                    task_state.emit(
                        "chat://phase",
                        json!({
                            "threadId": thread_id,
                            "turnId": turn_for_task,
                            "phase": "",
                        }),
                    );
                }
                title_reply = message.content.clone();
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://done",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_for_task,
                        "message": message,
                        "interrupted": outcome.interrupted,
                        "duration": crate::logs::now_seconds() - started,
                    }),
                );
                // A finished voice reply speaks on its own. Playback is native
                // because WKWebView refuses audible media without a gesture.
                // A streamed reply already queued its sentences on the player,
                // so only fall back to the whole WAV when nothing was spoken.
                if !outcome.interrupted && !outcome.speech_played {
                    if let Some(path) = message.speech_paths.first() {
                        if let Err(error) = task_state.tts_player.play(&task_state, path) {
                            task_state.log_line(
                                "tts",
                                "warning",
                                &format!("语音自动播放失败：{error}"),
                            );
                        }
                    }
                }
            }
            Err(error) => {
                message.content = String::new();
                message.streaming = false;
                message.interrupted = true;
                message.error = Some(error.clone());
                message.seconds = Some((crate::logs::now_seconds() - started).max(0.0));
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://error",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_for_task,
                        "message": error,
                        "assistant": message,
                    }),
                );
            }
        }
        // Keep the token registered through speech synthesis so 停止 can abort
        // a long voice render as well as the text stream.
        task_state.chat.forget_cancel(&turn_for_task);
        // First turn only: summarize the exchanged messages into a short title
        // after the reply finishes, so the summarizer never competes with the
        // streaming answer for the local model.
        if first_turn {
            let title_state = task_state.clone();
            let title_engine = engine_for_task.clone();
            let title_model = model_for_task.clone();
            let title_thread = thread_id.clone();
            tauri::async_runtime::spawn(async move {
                let generated = crate::chat::generate_thread_title(
                    &title_state,
                    &title_engine,
                    &title_model,
                    &title_user,
                    &title_reply,
                )
                .await;
                let title = generated.unwrap_or_else(|| {
                    if title_user.trim().is_empty() && title_has_images {
                        "图片对话".into()
                    } else {
                        crate::chat::fallback_title(&title_user)
                    }
                });
                if let Some(stored) = title_state.chat.set_generated_title(&title_thread, &title) {
                    title_state.emit(
                        "chat://thread-title",
                        json!({"threadId": title_thread, "title": stored}),
                    );
                }
            });
        }
        // No full snapshot here: `chat://start` and `chat://done` already carry
        // every field this turn changed (title, message, thread order), and the
        // whole history is megabytes once conversations pile up.
    });

    Ok(SendReceipt {
        thread_id: thread.id,
        turn_id,
        workspace_id: thread.workspace_id,
        user,
        assistant,
    })
}

#[tauri::command]
pub async fn generate_video(
    state: Shared<'_>,
    engine: String,
    model: String,
    prompt: String,
    images: Option<Vec<String>>,
    workspace_id: Option<String>,
) -> Result<SendReceipt, String> {
    let state = state.inner().clone();
    if prompt.trim().is_empty() && images.as_ref().map(|rows| rows.is_empty()).unwrap_or(true) {
        return Err("描述是空的".into());
    }
    let thread = state.chat.ensure_thread(workspace_id);
    let first_turn = thread.messages.is_empty();
    let user = ChatMessage::user(
        prompt.clone(),
        Some(model.clone()),
        images.unwrap_or_default(),
        Vec::new(),
    );
    let mut assistant = ChatMessage::assistant(model.clone());
    assistant.streaming = true;
    state.chat.append(&thread.id, user.clone());
    state.chat.append(&thread.id, assistant.clone());
    if first_turn {
        let title = crate::chat::fallback_title(&user.content);
        if let Some(stored) = state.chat.set_generated_title(&thread.id, &title) {
            state.emit(
                "chat://thread-title",
                json!({"threadId": thread.id, "title": stored}),
            );
        }
    }
    let title = state
        .chat
        .thread_title(&thread.id)
        .unwrap_or_else(|| thread.title.clone());
    let turn_id = assistant.id.clone();
    let cancel = state.chat.register_cancel(&turn_id);
    state.emit(
        "chat://start",
        json!({
            "threadId": thread.id,
            "turnId": turn_id,
            "workspaceId": thread.workspace_id,
            "title": title,
            "user": user,
            "assistant": assistant,
            "engine": engine,
            "model": model,
            "kind": "video",
        }),
    );
    let task_state = state.clone();
    let thread_id = thread.id.clone();
    let engine_task = engine.clone();
    let model_task = model.clone();
    let prompt_task = prompt.clone();
    let assistant_task = assistant.clone();
    let turn_task = turn_id.clone();
    tauri::async_runtime::spawn(async move {
        let started = crate::logs::now_seconds();
        let result = crate::videos::generate(
            &task_state,
            &engine_task,
            &model_task,
            &prompt_task,
            &thread_id,
            &turn_task,
            &cancel,
        )
        .await;
        task_state.chat.forget_cancel(&turn_task);
        let mut message = assistant_task;
        message.streaming = false;
        message.seconds = Some((crate::logs::now_seconds() - started).max(0.0));
        match result {
            Ok(video) => {
                message.video_path = Some(video.path);
                message.video_note = Some(video.note);
                message.prompt_tokens = Some(0);
                message.completion_tokens = Some(0);
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://done",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": message,
                        "interrupted": false,
                        "duration": crate::logs::now_seconds() - started,
                    }),
                );
            }
            Err(error) => {
                message.interrupted = true;
                message.error = Some(error.clone());
                task_state.chat.replace(&thread_id, message.clone());
                task_state.emit(
                    "chat://error",
                    json!({
                        "threadId": thread_id,
                        "turnId": turn_task,
                        "message": error,
                        "assistant": message,
                    }),
                );
            }
        }
        // Same as a chat turn: the start/done events are authoritative, so a
        // full history snapshot would only re-serialize megabytes.
    });
    Ok(SendReceipt {
        thread_id: thread.id,
        turn_id,
        workspace_id: thread.workspace_id,
        user,
        assistant,
    })
}

#[tauri::command]
pub fn stop_message(state: Shared<'_>, turn_id: String) -> bool {
    // 停止生成同时掐掉正在说的语音；队列里还没播的分句也一并清掉。
    state.tts_player.stop(state.inner());
    state.chat.cancel(&turn_id)
}

/// 终止一条在途请求：概览/面板的活跃会话行用米器 id 调这里。请求拥有者
/// 收到取消令牌后结束流并结算米器，行随之消失。
#[tauri::command]
pub fn cancel_request(state: Shared<'_>, id: String) -> bool {
    state.meter.cancel(&id)
}

#[tauri::command]
pub fn logs(state: Shared<'_>, limit: Option<usize>) -> Vec<LogLine> {
    let logs = state.logs.read();
    let limit = limit.unwrap_or(400);
    logs.lines
        .iter()
        .rev()
        .take(limit)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}

#[tauri::command]
pub fn clear_logs(state: Shared<'_>, source: Option<String>) {
    state.logs.write().clear(source.as_deref());
    state.emit("logs://cleared", json!({"source": source}));
}

#[tauri::command]
pub fn workspaces(state: Shared<'_>) -> Vec<Workspace> {
    state.workspaces.list()
}

#[tauri::command]
pub fn add_workspace(state: Shared<'_>, path: String) -> Result<Vec<Workspace>, String> {
    state.workspaces.add(&path)?;
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    Ok(list)
}

#[tauri::command]
pub async fn choose_workspace(state: Shared<'_>) -> Result<Option<Vec<Workspace>>, String> {
    let Some(folder) = rfd::AsyncFileDialog::new()
        .set_title("选择工作目录")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    state.workspaces.add(&folder.path().display().to_string())?;
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    Ok(Some(list))
}

#[tauri::command]
pub fn remove_workspace(state: Shared<'_>, id: String) -> Vec<Workspace> {
    state.workspaces.remove(&id);
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    list
}

#[tauri::command]
pub fn pin_workspace(state: Shared<'_>, id: String, pinned: bool) -> Vec<Workspace> {
    state.workspaces.set_pinned(&id, pinned);
    let list = state.workspaces.list();
    state.emit("workspaces://changed", &list);
    list
}

#[tauri::command]
pub fn gateway_info(state: Shared<'_>) -> crate::gateway::GatewayView {
    state.gateway.read().clone()
}

#[tauri::command]
pub fn restart_gateway(
    state: Shared<'_>,
    port: Option<u16>,
) -> Result<crate::gateway::GatewayView, String> {
    let port = port.unwrap_or_else(|| state.settings.read().value.gateway_port);
    {
        let mut settings = state.settings.write();
        let mut next = settings.value.clone();
        next.gateway_port = port;
        settings.update(next)?;
    }
    state.downloads.emit_all(&state);
    crate::gateway::spawn(state.inner().clone(), port);
    Ok(state.gateway.read().clone())
}

/// 附件胶囊与发送路径共用的选择结果：路径 + 扩展名分类 + 显示名。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPick {
    pub path: String,
    pub kind: crate::attachments::AttachmentKind,
    pub name: String,
}

#[tauri::command]
pub async fn pick_attachments() -> Vec<AttachmentPick> {
    let Some(files) = rfd::AsyncFileDialog::new()
        .set_title("选择附件")
        .add_filter("图片", crate::attachments::IMAGE_EXTS)
        .add_filter("文本", crate::attachments::FILE_EXTS)
        .add_filter("代码", crate::attachments::CODE_EXTS)
        .pick_files()
        .await
    else {
        return Vec::new();
    };
    files
        .into_iter()
        .filter_map(|file| {
            let path = file.path();
            Some(AttachmentPick {
                name: path
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_default(),
                path: path.display().to_string(),
                kind: crate::attachments::kind(path)?,
            })
        })
        .collect()
}

/// 支持目录之外的附件没有 asset 协议权限，只能回落到 data URL。
/// 读文件 + base64 必须离开主线程：同步命令会卡住页面切换和输入。
#[tauri::command]
pub async fn image_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // 与聊天附件同为 24 MB 上限：pick_images 可选中任意文件，read_capped 先查
        // metadata 再带上限读取，数 GB 的文件不会进内存。
        let data = crate::paths::read_capped(std::path::Path::new(&path), 24 * 1024 * 1024)
            .map_err(|error| error.to_string())?;
        let mime = match path
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            _ => "image/png",
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(data);
        Ok(format!("data:{mime};base64,{encoded}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 粘贴板里的截图：webview 只拿得到 data URL，落盘到支持目录后再走附件路径。
/// 放在支持目录而不是系统 temp，发送前不会因为系统清理而丢。
#[tauri::command]
pub fn save_pasted_image(state: Shared<'_>, data_url: String) -> Result<String, String> {
    let path = write_pasted_image(&state.paths.pasted_images_dir(), &data_url)?;
    Ok(path.display().to_string())
}

/// 拖入输入框的文本/代码文件：webview 只拿得到 File，正文落盘到支持目录后
/// 与「选择附件」走同一条发送路径。超过 `attachments::MAX_TEXT_BYTES` 按字符
/// 边界截断而不是报错：截断点落在多字节字符中间时也不会写出坏字节。
pub fn write_pasted_text(
    directory: &std::path::Path,
    text: &str,
    extension: &str,
) -> Result<std::path::PathBuf, String> {
    if text.is_empty() {
        return Err("粘贴的文件是空的".into());
    }
    let mut end = crate::attachments::MAX_TEXT_BYTES as usize;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!(
        "paste-{}.{}",
        uuid::Uuid::new_v4().simple(),
        clean_extension(extension)
    ));
    std::fs::write(&path, &text.as_bytes()[..end]).map_err(|error| error.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn save_pasted_text(
    state: Shared<'_>,
    text: String,
    extension: String,
) -> Result<String, String> {
    let path = write_pasted_text(&state.paths.pasted_files_dir(), &text, &extension)?;
    Ok(path.display().to_string())
}

fn clean_extension(extension: &str) -> String {
    let cleaned: String = extension
        .to_ascii_lowercase()
        .chars()
        .filter(|char| char.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if cleaned.is_empty() {
        "txt".to_string()
    } else {
        cleaned
    }
}

/// WebKit 只按纯文本校验 ⌘V：剪贴板里只有位图时不会派发 paste 事件（微信 /
/// QQ 截图正是这种形态）。前端在按键后短等，如果没有 paste 事件就直接读系统
/// 剪贴板，把位图落成一张 PNG 再走同一条附件路径。
#[tauri::command]
pub fn paste_image_from_clipboard(state: Shared<'_>) -> Result<Option<String>, String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|error| format!("打开剪贴板失败：{error}"))?;
    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(arboard::Error::ContentNotAvailable) => return Ok(None),
        Err(error) => return Err(format!("读取剪贴板图片失败：{error}")),
    };
    if image.width == 0 || image.height == 0 {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, image.width as u32, image.height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|error| format!("编码剪贴板图片失败：{error}"))?;
        writer
            .write_image_data(&image.bytes)
            .map_err(|error| format!("编码剪贴板图片失败：{error}"))?;
    }
    let path = write_pasted_bytes(&state.paths.pasted_images_dir(), &bytes, "png")?;
    Ok(Some(path.display().to_string()))
}

/// 右键菜单「另存为…」：WebKit 自带的图片菜单（下载 / 新窗口打开）在 Tauri
/// webview 里点击无人应答，对话框与落盘走原生命令。用户取消时返回 None。
#[tauri::command]
pub async fn save_image_as(path: String) -> Result<Option<String>, String> {
    let source = std::path::PathBuf::from(&path);
    if !source.exists() {
        return Err("路径不存在".into());
    }
    let file_name = source
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "image.png".into());
    let Some(save) = rfd::AsyncFileDialog::new()
        .set_title("保存图片")
        .set_file_name(file_name)
        .add_filter("图片", &["png", "jpg", "jpeg", "webp", "gif"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    // 保存面板选回原附件路径并确认替换时，fs::copy 对同一文件会先截断目标再拷贝，
    // 原图会变成 0 字节。同文件视为「已存到该路径」，直接返回不拷贝。
    if same_file(source.canonicalize(), save.path().canonicalize()) {
        return Ok(Some(save.path().display().to_string()));
    }
    tokio::fs::copy(&source, save.path())
        .await
        .map_err(|error| format!("保存图片失败：{error}"))?;
    Ok(Some(save.path().display().to_string()))
}

/// 纯判断：源与目标都能解析到现存路径且相等 ⇒ 同一文件。任一侧解析失败
/// （目标还是不存在的新文件）按不同处理，走拷贝流程。
fn same_file(
    source: std::io::Result<std::path::PathBuf>,
    target: std::io::Result<std::path::PathBuf>,
) -> bool {
    match (source, target) {
        (Ok(source), Ok(target)) => source == target,
        _ => false,
    }
}

fn write_pasted_image(
    directory: &std::path::Path,
    data_url: &str,
) -> Result<std::path::PathBuf, String> {
    let (header, encoded) = data_url
        .split_once(',')
        .ok_or_else(|| "粘贴数据不是 data URL".to_string())?;
    let mime = header
        .strip_prefix("data:")
        .and_then(|value| value.split(';').next())
        .unwrap_or("image/png")
        .to_ascii_lowercase();
    let extension = match mime.as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/heic" | "image/heif" => "heic",
        _ => "png",
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| format!("粘贴图片解码失败：{error}"))?;
    write_pasted_bytes(directory, &bytes, extension)
}

fn write_pasted_bytes(
    directory: &std::path::Path,
    bytes: &[u8],
    extension: &str,
) -> Result<std::path::PathBuf, String> {
    if bytes.is_empty() {
        return Err("粘贴的图片是空的".into());
    }
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("粘贴的图片超过 32 MB".into());
    }
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!(
        "paste-{}.{}",
        uuid::Uuid::new_v4().simple(),
        extension
    ));
    std::fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path)
}

/// Show or hide the menu bar icon and keep the Dock icon in step with it.
/// `"dock"` keeps only the Dock icon, `"dock+menubar"` shows both, and
/// `"menubar"` drops the Dock icon. The icon stays registered either way, so
/// this takes effect without restarting the app.
#[tauri::command]
pub fn set_tray_icon(state: Shared<'_>, mode: String) -> Result<(), String> {
    crate::tray::apply_mode(&state, &mode)
}

/// What the menu bar item carries: icon only, icon plus the engine's speed,
/// or speed only. Applies immediately; the caller records the setting.
#[tauri::command]
pub fn set_tray_content(state: Shared<'_>, content: String) -> Result<(), String> {
    crate::tray::apply_content(&state, &content)
}

#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "找不到 HOME".to_string())?;
    let path = home.join("Library/LaunchAgents/com.zhuo.mimi.plist");
    if !enabled {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut app = exe;
    for _ in 0..3 {
        app.pop();
    }
    if !app.extension().map(|value| value == "app").unwrap_or(false) {
        return Err("当前不是从 .app 启动，无法写入登录项".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.zhuo.mimi</string><key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-a</string><string>{}</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
        xml_escape(&app.display().to_string())
    );
    std::fs::write(&path, xml).map_err(|error| error.to_string())?;
    // launchd silently ignores a malformed plist, so a path with XML special
    // characters would otherwise report success while login startup never runs.
    let lint = std::process::Command::new("plutil")
        .arg("-lint")
        .arg(&path)
        .output()
        .map_err(|error| error.to_string())?;
    if !lint.status.success() {
        let _ = std::fs::remove_file(&path);
        let detail = String::from_utf8_lossy(&lint.stderr).trim().to_string();
        return Err(format!("登录项 plist 校验失败：{detail}"));
    }
    Ok(())
}

fn xml_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    let target = if path.starts_with("http://") || path.starts_with("https://") {
        path
    } else {
        let path = std::path::PathBuf::from(&path);
        if !path.exists() {
            return Err("路径不存在".into());
        }
        path.display().to_string()
    };
    std::process::Command::new("open")
        .arg(&target)
        .status()
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Open a legal document bundled with the app (LICENSE / THIRD_PARTY_NOTICES.md).
/// The source-tree fallback keeps `npm run tauri dev` working; in a built .app
/// the files live in Contents/Resources via `tauri.conf.json`.
#[tauri::command]
pub fn open_legal_doc(app: tauri::AppHandle, document: String) -> Result<(), String> {
    let filename = legal_doc_filename(&document).ok_or("未知的许可文档")?;
    let bundled = app
        .path()
        .resource_dir()
        .ok()
        .map(|directory| directory.join(filename))
        .filter(|path| path.is_file());
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(filename);
    let path = bundled
        .or_else(|| source.is_file().then_some(source))
        .ok_or_else(|| format!("找不到许可文件：{filename}"))?;
    open_path(path.display().to_string())
}

fn legal_doc_filename(document: &str) -> Option<&'static str> {
    match document {
        "license" => Some("LICENSE"),
        "notices" => Some("THIRD_PARTY_NOTICES.md"),
        _ => None,
    }
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let target = std::path::PathBuf::from(&path);
    if !target.exists() {
        return Err("路径不存在".into());
    }
    std::process::Command::new("open")
        .arg("-R")
        .arg(&target)
        .status()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn set_engine_tuning(
    state: Shared<'_>,
    engine: String,
    tuning: Tuning,
) -> Result<EngineConfig, String> {
    state.update_engine_config(&engine, |entry| {
        entry.tuning = Some(tuning.clone());
    })?;
    Ok(state.config.read().config(&engine))
}

/// The port an engine is actually serving on. A running process wins over the
/// configured port, because the app shifts to the next free one when the
/// configured port is taken.
fn serving_port(state: &Arc<AppState>, engine: &str) -> Result<u16, String> {
    if let Some(port) = state
        .runtime
        .view(engine)
        .and_then(|view| view.port)
        .filter(|port| *port > 0)
    {
        return Ok(port);
    }
    let packs = state.packs.read();
    let pack = packs
        .latest(engine)
        .ok_or_else(|| format!("{engine} 还没有安装运行时"))?;
    Ok(state.config.read().port(engine, &pack.descriptor()))
}

/// oMLX keeps per-model settings in its own store; MIMI reads and writes
/// that store rather than keeping a second copy. See
/// `docs/model-settings.md`.
#[tauri::command]
pub async fn omlx_model_settings(
    state: Shared<'_>,
    engine: String,
) -> Result<Vec<crate::engine::omlx_admin::OmlxModelSettings>, String> {
    let state = state.inner().clone();
    if engine != "omlx" {
        return Err("模型设置目前只支持 oMLX".into());
    }
    let port = serving_port(&state, &engine)?;
    crate::engine::omlx_admin::models(&state, port).await
}

#[tauri::command]
pub async fn update_omlx_model_settings(
    state: Shared<'_>,
    engine: String,
    model: String,
    patch: serde_json::Value,
) -> Result<crate::engine::omlx_admin::OmlxSettingsResult, String> {
    let state = state.inner().clone();
    if engine != "omlx" {
        return Err("模型设置目前只支持 oMLX".into());
    }
    let port = serving_port(&state, &engine)?;
    let result = crate::engine::omlx_admin::update(&state, port, &model, &patch).await?;
    state.log_line(&engine, "info", &format!("{model}：{}", result.summary()));
    Ok(result)
}

#[tauri::command]
pub async fn reset_omlx_model_settings(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> Result<crate::engine::omlx_admin::OmlxSettingsResult, String> {
    let state = state.inner().clone();
    if engine != "omlx" {
        return Err("模型设置目前只支持 oMLX".into());
    }
    let port = serving_port(&state, &engine)?;
    let result = crate::engine::omlx_admin::reset(&state, port, &model).await?;
    state.log_line(&engine, "info", &format!("{model}：已恢复默认设置"));
    Ok(result)
}

/// The single preset entry point: oMLX applies the best omlx.ai benchmark
/// snapshot for a model; the engines without such an API restore the curated
/// process-level values in `engine/preset.rs`.
#[tauri::command]
pub async fn apply_optimal_preset(
    state: Shared<'_>,
    engine: String,
    model: Option<String>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    if engine == "omlx" {
        let port = serving_port(&state, &engine)?;
        let model = model
            .map(|model| model.trim().to_string())
            .filter(|model| !model.is_empty())
            .or_else(|| state.config.read().config(&engine).last_model)
            .ok_or_else(|| "先启动或选择一个模型：oMLX 的预设按模型应用".to_string())?;
        let candidates =
            crate::engine::omlx_admin::optimal_candidates(&state, port, &model).await?;
        if !candidates.found {
            return Err(match candidates.search_url {
                Some(url) => format!("找不到该模型与本机的基准最优设置：{url}"),
                None => "找不到该模型与本机的基准最优设置".to_string(),
            });
        }
        let benchmark_id = crate::engine::omlx_admin::pick_benchmark(&candidates)
            .ok_or_else(|| "基准候选里没有可用的设置快照".to_string())?;
        let result =
            crate::engine::omlx_admin::apply_optimal(&state, port, &model, &benchmark_id).await?;
        state.log_line(
            &engine,
            "info",
            &format!(
                "{model}：已应用最优预设（基准 {benchmark_id}）：{}",
                result.summary()
            ),
        );
        return Ok(json!({
            "kind": "omlx",
            "model": model,
            "benchmarkId": benchmark_id,
            "summary": result.summary(),
        }));
    }
    let fields = crate::engine::preset::apply_curated(&state, &engine)?;
    Ok(json!({
        "kind": "curated",
        "restartRequired": crate::engine::preset::restarts(&engine),
        "summary": crate::engine::preset::summary(&fields),
    }))
}

/// The settings the model page offers for one engine, each with the flag it
/// becomes or the reason it is unavailable. oMLX is served by its own API and
/// is not in this table.
#[tauri::command]
pub fn model_settings_fields(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> Result<Vec<crate::engine::model_settings::ModelSettingView>, String> {
    let stored = state
        .config
        .read()
        .config(&engine)
        .model_settings
        .as_ref()
        .map(|map| crate::engine::model_settings::read(map, &model))
        .unwrap_or_else(|| serde_json::json!({}));
    Ok(crate::engine::model_settings::views(&engine, &stored))
}

/// Save one model's settings on an engine that stores them in `engines.json`.
/// Splash and MTPLX apply them the next time the engine starts, because they
/// restart to change models; MLX-Serve picks them up when the model loads.
#[tauri::command]
pub fn update_model_settings(
    state: Shared<'_>,
    engine: String,
    model: String,
    patch: serde_json::Value,
) -> Result<Vec<crate::engine::model_settings::ModelSettingView>, String> {
    if model.trim().is_empty() {
        return Err("没有指定模型".into());
    }
    state.update_engine_config(&engine, |entry| {
        let mut map = entry.model_settings.take().unwrap_or_default();
        let stored = map
            .get(&model)
            .cloned()
            .unwrap_or_else(|| serde_json::json!({}));
        let mut merged = stored;
        crate::engine::model_settings::apply(&mut merged, &patch);
        if merged.is_object() && merged.as_object().is_some_and(|map| map.is_empty()) {
            map.remove(&model);
        } else {
            map.insert(model.clone(), merged);
        }
        entry.model_settings = if map.is_empty() { None } else { Some(map) };
    })?;
    let stored = state
        .config
        .read()
        .config(&engine)
        .model_settings
        .as_ref()
        .map(|map| crate::engine::model_settings::read(map, &model))
        .unwrap_or_else(|| serde_json::json!({}));
    Ok(crate::engine::model_settings::views(&engine, &stored))
}

/// app_control 档 2 动作确认窗的前端「允许/拒绝」。确认已过期（轮次取消
/// 或窗已被处理）时报错，前端把窗关掉即可。
#[tauri::command]
pub fn resolve_app_control_confirm(id: String, approved: bool) -> Result<(), String> {
    crate::app_skill::resolve_confirm(&id, approved)
}

/// Clear one model's settings so it follows the model's own defaults again.
#[tauri::command]
pub fn reset_model_settings(
    state: Shared<'_>,
    engine: String,
    model: String,
) -> Result<Vec<crate::engine::model_settings::ModelSettingView>, String> {
    state.update_engine_config(&engine, |entry| {
        if let Some(map) = entry.model_settings.as_mut() {
            map.remove(&model);
            if map.is_empty() {
                entry.model_settings = None;
            }
        }
    })?;
    Ok(crate::engine::model_settings::views(
        &engine,
        &serde_json::json!({}),
    ))
}

/// Every model's gateway alias at once. The Settings interface lists models by
/// engine and needs each alias without one round trip per row.
#[tauri::command]
pub fn model_aliases(state: Shared<'_>) -> BTreeMap<String, String> {
    state.inner().config.read().model_aliases()
}

/// The gateway alias one model answers to, if the user set one. An alias is a
/// MIMI-level short name: agents may send it instead of the full model id on
/// every gateway endpoint. It is not an engine setting and never becomes a
/// launch argument. See `docs/model-settings.md`.
#[tauri::command]
pub fn model_alias(state: Shared<'_>, model: String) -> Result<Option<String>, String> {
    let model = model.trim();
    if model.is_empty() {
        return Err("没有指定模型".into());
    }
    Ok(state
        .inner()
        .config
        .read()
        .model_aliases()
        .get(model)
        .cloned())
}

/// Set or clear one model's gateway alias; `None` or blank clears it. The
/// gateway reads aliases on every request, so a change takes effect at once —
/// nothing restarts.
///
/// Two guards before the write. An alias that names another installed model —
/// by id, folder-name form, or the `--` form, the matcher the gateway itself
/// uses — would silently never resolve, because exact names win; refuse and
/// say which model holds the name. And an alias whose current holder is gone
/// from the catalog (the model was deleted, by any route) can never resolve
/// again: taking the alias over drops the dead entry instead of refusing with
/// a model id the user cannot open any more.
#[tauri::command]
pub fn set_model_alias(
    state: Shared<'_>,
    model: String,
    alias: Option<String>,
) -> Result<(), String> {
    let model = model.trim();
    if model.is_empty() {
        return Err("没有指定模型".into());
    }
    let Some(alias) = alias
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return state.inner().config.write().set_model_alias(model, None);
    };
    let catalog = crate::gateway::model_catalog(state.inner());
    let no_aliases: BTreeMap<String, String> = BTreeMap::new();
    if let Some(row) = crate::gateway::find_catalog_model(&catalog, alias, &no_aliases) {
        if row.id != model {
            return Err(format!(
                "别名 {alias} 与模型 {} 的名称冲突：网关按模型名解析，这个别名永远不会生效",
                row.id
            ));
        }
    }
    let mut config = state.inner().config.write();
    let ghosts: Vec<String> = config
        .model_aliases()
        .into_iter()
        .filter(|(holder, used)| {
            holder != model
                && used.eq_ignore_ascii_case(alias)
                && crate::gateway::find_catalog_model(&catalog, holder, &no_aliases).is_none()
        })
        .map(|(holder, _)| holder)
        .collect();
    for holder in ghosts {
        config.set_model_alias(&holder, None)?;
    }
    config.set_model_alias(model, Some(alias))
}

/// 系统原生全屏（绿灯、⌃⌘F）不经过应用命令，前端靠这个查询回查状态；
/// 突破刘海全屏已移除，这里只剩原生全屏两种取值。
#[tauri::command]
pub fn fullscreen_mode(app: tauri::AppHandle) -> String {
    app.get_webview_window("main")
        .map(|window| {
            if window.is_fullscreen().unwrap_or(false) {
                "native".to_string()
            } else {
                "none".to_string()
            }
        })
        .unwrap_or_else(|| "none".into())
}

/// 面板里的“打开主窗口”按钮：显示并聚焦主窗口。
#[tauri::command]
pub fn show_main_window(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 面板里的“退出”按钮：先停止所有引擎，再退出应用。
#[tauri::command]
pub fn quit_app(state: Shared<'_>, app: tauri::AppHandle) {
    state.runtime.kill_all_now(state.inner().as_ref());
    app.exit(0);
}

fn estimate_tokens(text: &str) -> u64 {
    (text.chars().count() as u64).div_ceil(3).max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("mimi-paste-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn gallery_media_paths_are_confined_to_the_media_folders() {
        let support = Path::new("/tmp/support-dir");
        assert!(media_delete_target(support, "/tmp/support-dir/images/a.png").is_ok());
        assert!(media_delete_target(support, "/tmp/support-dir/videos/a.mp4").is_ok());
        assert!(media_delete_target(support, "/tmp/support-dir/pasted-images/a.png").is_err());
        assert!(media_delete_target(support, "/tmp/support-dir/audio/a.wav").is_err());
        assert!(media_delete_target(support, "/tmp/elsewhere/images/a.png").is_err());
        assert!(media_delete_target(support, "/tmp/support-dir/images/../videos/a.mp4").is_err());
        assert!(media_delete_target(support, "images/a.png").is_err());
    }

    #[test]
    fn pasted_text_truncates_on_a_char_boundary() {
        let directory = temp_dir();
        std::fs::create_dir_all(&directory).unwrap();
        // 600 KB 的汉字文本：截断点几乎必然落在汉字中间。
        let path = write_pasted_text(&directory, &"汉".repeat(200_000), "txt").unwrap();
        // 汉字 3 字节：截断点回退到字符边界，长度落在上限内且差不到一个字符。
        let stored = std::fs::read_to_string(&path).unwrap();
        assert!(stored.len() <= crate::attachments::MAX_TEXT_BYTES as usize);
        assert!(stored.len() >= crate::attachments::MAX_TEXT_BYTES as usize - 3);
        assert!(stored.chars().all(|character| character == '汉'));
        assert!(write_pasted_text(&directory, "", "txt").is_err());
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn pasted_text_extensions_are_sanitized_and_unique() {
        let directory = temp_dir();
        std::fs::create_dir_all(&directory).unwrap();
        assert_eq!(clean_extension("../exe"), "exe");
        assert_eq!(clean_extension("MD"), "md");
        assert_eq!(clean_extension(""), "txt");
        let first = write_pasted_text(&directory, "a", "txt").unwrap();
        let second = write_pasted_text(&directory, "a", "txt").unwrap();
        assert_ne!(first, second);
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn pasted_images_land_in_the_support_directory() {
        let directory = temp_dir();
        let path = write_pasted_image(&directory, "data:image/png;base64,iVBORw0KGgo=").unwrap();
        assert!(path.starts_with(&directory));
        assert_eq!(
            path.extension().and_then(|value| value.to_str()),
            Some("png")
        );
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn pasted_images_reject_non_data_urls_and_empty_payloads() {
        let directory = temp_dir();
        assert!(write_pasted_image(&directory, "not-a-data-url").is_err());
        assert!(write_pasted_image(&directory, "data:image/png;base64,").is_err());
    }

    #[test]
    fn save_as_same_file_decision() {
        let directory = temp_dir();
        std::fs::create_dir_all(&directory).unwrap();
        let source = directory.join("image.png");
        std::fs::write(&source, b"original").unwrap();
        let canon = source.canonicalize().unwrap();
        let not_found = || std::io::Error::new(std::io::ErrorKind::NotFound, "missing");

        assert!(same_file(Ok(canon.clone()), Ok(canon.clone())));
        assert!(same_file(
            Ok(canon.clone()),
            Ok(directory
                .join(".")
                .join("image.png")
                .canonicalize()
                .unwrap()),
        ));
        let other = directory.join("other.png");
        std::fs::write(&other, b"other").unwrap();
        assert!(!same_file(
            Ok(canon.clone()),
            Ok(other.canonicalize().unwrap()),
        ));
        // 目标还是不存在的新文件、或任一侧解析失败，都走拷贝流程。
        assert!(!same_file(Ok(canon.clone()), Err(not_found())));
        assert!(!same_file(Err(not_found()), Ok(canon.clone())));
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn login_item_paths_are_escaped_for_xml() {
        assert_eq!(
            xml_escape("/Applications/A&B <x> \"q\" 's'.app"),
            "/Applications/A&amp;B &lt;x&gt; &quot;q&quot; &apos;s&apos;.app"
        );
    }

    #[test]
    fn legal_doc_names_are_allowlisted() {
        assert_eq!(legal_doc_filename("license"), Some("LICENSE"));
        assert_eq!(
            legal_doc_filename("notices"),
            Some("THIRD_PARTY_NOTICES.md")
        );
        assert_eq!(legal_doc_filename("../LICENSE"), None);
    }

    #[test]
    fn legal_docs_exist_and_are_bundled_as_resources() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        assert!(root.join("LICENSE").is_file());
        assert!(root.join("THIRD_PARTY_NOTICES.md").is_file());
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let resources = &config["bundle"]["resources"];
        assert_eq!(resources["../LICENSE"], "LICENSE");
        assert_eq!(
            resources["../THIRD_PARTY_NOTICES.md"],
            "THIRD_PARTY_NOTICES.md"
        );
    }
}
