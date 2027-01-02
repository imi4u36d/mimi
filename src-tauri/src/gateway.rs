// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::{BTreeMap, BTreeSet};
use std::convert::Infallible;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use tower_http::cors::{Any, CorsLayer};

use crate::logs::now_seconds;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GatewayView {
    pub running: bool,
    pub port: u16,
    pub base_url: String,
    pub failure: Option<String>,
}

/// Identifies the current gateway task. A restart cancels the previous task,
/// but its graceful shutdown waits for in-flight streams (up to 900s), so the
/// old task must never write the state the new one already published.
static GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn spawn(state: Arc<AppState>, preferred_port: u16) {
    let cancel = CancellationToken::new();
    // Bumped before the task starts so a stale task can tell it was replaced.
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(previous) = state.gateway_cancel.lock().replace(cancel.clone()) {
        previous.cancel();
    }
    tauri::async_runtime::spawn(async move {
        let current = || GENERATION.load(Ordering::SeqCst) == generation;
        let preferred = preferred_port.max(1024);
        let mut port = preferred;
        let mut listener = None;
        for candidate in preferred..preferred.saturating_add(20) {
            match TcpListener::bind(("127.0.0.1", candidate)).await {
                Ok(bound) => {
                    port = candidate;
                    listener = Some(bound);
                    break;
                }
                Err(_) => continue,
            }
        }
        let Some(listener) = listener else {
            if current() {
                let mut view = state.gateway.write();
                view.running = false;
                view.failure = Some(format!("端口 {preferred_port} 附近没有可用端口"));
            }
            state.log_line(
                "gateway",
                "error",
                &format!("网关启动失败：端口 {preferred_port} 被占用"),
            );
            return;
        };
        {
            let mut view = state.gateway.write();
            if current() {
                view.running = true;
                view.port = port;
                view.base_url = format!("http://127.0.0.1:{port}/v1");
                view.failure = None;
            }
        }
        state.log_line("gateway", "info", &format!("网关监听 127.0.0.1:{port}"));
        let app = Router::new()
            .route("/", get(root))
            .route("/health", get(health))
            .route("/v1/models", get(models))
            .route("/v1/models/{id}", get(model))
            .route("/v1/chat/completions", post(openai_chat))
            .route("/v1/audio/speech", post(openai_speech))
            .route("/v1/images/generations", post(openai_images))
            .route("/v1/video/generations", post(openai_video))
            .route("/v1/messages", post(anthropic_messages))
            .route("/v1/messages/count_tokens", post(count_tokens))
            .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
            .layer(
                CorsLayer::new()
                    .allow_origin(Any)
                    .allow_methods(Any)
                    .allow_headers(Any),
            )
            .with_state(state.clone());
        let shutdown = cancel.clone();
        if let Err(error) = axum::serve(listener, app.into_make_service())
            .with_graceful_shutdown(async move { shutdown.cancelled().await })
            .await
        {
            state.log_line("gateway", "error", &format!("网关退出：{error}"));
            // Only the live instance may report itself stopped; a restart's
            // old task keeps draining here after the new one said running.
            if current() {
                let mut view = state.gateway.write();
                view.running = false;
                view.failure = Some(error.to_string());
            }
        } else if current() {
            let mut view = state.gateway.write();
            view.running = false;
        }
    });
}

async fn root() -> Response {
    json_response(
        StatusCode::OK,
        json!({
            "name": "MIMI gateway",
            "version": env!("CARGO_PKG_VERSION"),
            "endpoints": [
                "GET /v1/models",
                "POST /v1/chat/completions",
                "POST /v1/audio/speech",
                "POST /v1/images/generations",
                "POST /v1/video/generations",
                "POST /v1/messages",
                "POST /v1/messages/count_tokens"
            ]
        }),
    )
}

async fn health() -> Response {
    json_response(StatusCode::OK, json!({"ok": true}))
}

fn anthropic(headers: &HeaderMap) -> bool {
    headers.contains_key("x-api-key") || headers.contains_key("anthropic-version")
}

fn client_label(headers: &HeaderMap, fallback: &str) -> String {
    headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(fallback)
        .to_string()
}

async fn models(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let rows = model_rows(&state);
    if anthropic(&headers) {
        let data: Vec<Value> = rows
            .iter()
            .map(|row| {
                json!({
                    "type": "model",
                    "id": row.id,
                    "display_name": row.alias.as_ref().unwrap_or(&row.id),
                    "created_at": "2026-01-01T00:00:00Z"
                })
            })
            .collect();
        let first = data
            .first()
            .and_then(|row| row.get("id"))
            .cloned()
            .unwrap_or(Value::Null);
        let last = data
            .last()
            .and_then(|row| row.get("id"))
            .cloned()
            .unwrap_or(Value::Null);
        return json_response(
            StatusCode::OK,
            json!({
                "data": data,
                "has_more": false,
                "first_id": first,
                "last_id": last
            }),
        );
    }
    let data: Vec<Value> = rows.iter().map(openai_model_entry).collect();
    json_response(StatusCode::OK, json!({"object": "list", "data": data}))
}

/// An OpenAI-dialect list entry. `id` stays the canonical model name:
/// clients key saved picks, routing rules and per-model settings by it, and
/// magpie drops picks whose id left a re-fetched list — so the alias never
/// replaces it. Clients that label models by a display name (magpie reads
/// `display_name`, then `name`) get the short name here.
fn openai_model_entry(row: &ModelEntry) -> Value {
    let mut entry = json!({
        "id": row.id,
        "object": "model",
        "created": 1767225600,
        "owned_by": row.engine,
        "mimi": {
            "engine": row.engine,
            "loaded": row.loaded,
            "active": row.active,
            "alias": row.alias
        },
        "capabilities": row.capabilities
    });
    if let Some(alias) = row.alias.as_deref() {
        entry["display_name"] = json!(alias);
        entry["name"] = json!(alias);
    }
    entry
}

#[derive(Debug, Clone)]
struct ModelEntry {
    id: String,
    engine: String,
    capabilities: Vec<String>,
    loaded: bool,
    active: bool,
    /// The user's gateway alias, when set.
    alias: Option<String>,
}

/// The installed model rows every gateway endpoint resolves against, deduped
/// by id with the active engine first. `pub(crate)` because the alias guards
/// in `commands.rs` must judge names by exactly this catalog.
pub(crate) fn model_catalog(state: &Arc<AppState>) -> Vec<crate::models::ModelRow> {
    let active = state.config.read().active_id();
    let packs = state.packs.read();
    let mut engines: Vec<String> = packs.by_engine.keys().cloned().collect();
    if let Some(active) = active.as_ref() {
        engines.sort_by_key(|engine| if engine == active { 0 } else { 1 });
    }
    let mut rows: Vec<crate::models::ModelRow> = Vec::new();
    for engine in engines {
        let Some(pack) = packs.latest(&engine) else {
            continue;
        };
        let layout = pack.descriptor().model_layout;
        for row in crate::models::installed_models(&state.paths, &engine, layout) {
            if rows.iter().any(|existing| existing.id == row.id) {
                continue;
            }
            rows.push(row);
        }
    }
    rows
}

/// The allowlist the gateway reads on every request. `None` means every
/// installed model is offered, which is what settings files written before the
/// allowlist existed mean.
type ExposureFilter = Option<BTreeSet<String>>;

fn exposure_filter(state: &Arc<AppState>) -> ExposureFilter {
    state
        .settings
        .read()
        .value
        .gateway_exposed_models
        .as_ref()
        .map(|ids| ids.iter().cloned().collect())
}

fn model_exposed(filter: &ExposureFilter, id: &str) -> bool {
    match filter {
        None => true,
        Some(ids) => ids.contains(id),
    }
}

fn filter_exposed(
    rows: &[crate::models::ModelRow],
    filter: &ExposureFilter,
) -> Vec<crate::models::ModelRow> {
    rows.iter()
        .filter(|row| model_exposed(filter, &row.id))
        .cloned()
        .collect()
}

fn model_rows(state: &Arc<AppState>) -> Vec<ModelEntry> {
    let active = state.config.read().active_id();
    let aliases = state.config.read().model_aliases();
    let runtime = state.runtime.snapshot();
    let exposure = exposure_filter(state);
    model_catalog(state)
        .into_iter()
        .filter(|row| model_exposed(&exposure, &row.id))
        .map(|row| {
            let loaded = runtime
                .get(&row.engine)
                .map(|view| view.loaded_models.iter().any(|item| item == &row.id))
                .unwrap_or(false);
            let alias = aliases.get(&row.id).cloned();
            ModelEntry {
                active: active.as_deref() == Some(row.engine.as_str()),
                id: row.id,
                engine: row.engine,
                capabilities: row.capabilities,
                loaded,
                alias,
            }
        })
        .collect()
}

/// Alias (lowercased) → model id, for resolving what agents send as `model`.
/// Built from the `modelAliases` entry of engines.json; keys are lowercased
/// because gateway matching is case-insensitive. Should two models somehow
/// hold the same alias in a hand-edited config, the alphabetically first model
/// id wins so resolution stays deterministic.
fn alias_lookup(state: &Arc<AppState>) -> BTreeMap<String, String> {
    alias_lookup_from(state.config.read().model_aliases())
}

fn alias_lookup_from(aliases: BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut lookup: BTreeMap<String, String> = BTreeMap::new();
    for (model, alias) in aliases {
        let key = alias.trim().to_ascii_lowercase();
        if key.is_empty() {
            continue;
        }
        lookup.entry(key).or_insert(model);
    }
    lookup
}

/// The model id `name` names as an alias, trimmed and matched
/// case-insensitively like ids are. Every alias resolution point goes through
/// here so the rule lives in one place.
fn alias_target<'a>(aliases: &'a BTreeMap<String, String>, name: &str) -> Option<&'a str> {
    let lower = name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }
    aliases.get(&lower).map(String::as_str)
}

/// The catalog row `requested` names: by exact id, by the folder-name form of
/// the id, or by the user's alias. An alias resolves to a model id that must
/// be among `rows`, so an alias for a chat model does not answer on the speech
/// route for instance. Exact ids take precedence over aliases.
///
/// `pub(crate)` because the alias guards in `commands.rs` resolve names with
/// this exact matcher.
pub(crate) fn find_catalog_model<'a>(
    rows: &'a [crate::models::ModelRow],
    requested: &str,
    aliases: &BTreeMap<String, String>,
) -> Option<&'a crate::models::ModelRow> {
    let wanted = requested.trim();
    if wanted.is_empty() {
        return None;
    }
    let lower = wanted.to_ascii_lowercase();
    let normalized_lower = crate::paths::model_folder_name(wanted).to_ascii_lowercase();
    if let Some(row) = rows.iter().find(|row| {
        let row_lower = row.id.to_ascii_lowercase();
        row_lower == lower
            || crate::paths::model_folder_name(&row.id).to_ascii_lowercase() == normalized_lower
            || row_lower.replace("--", "/") == lower
    }) {
        return Some(row);
    }
    alias_target(aliases, wanted).and_then(|model| rows.iter().find(|row| row.id == model))
}

async fn model(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let rows = model_rows(&state);
    let decoded = percent_encoding::percent_decode_str(&id)
        .decode_utf8_lossy()
        .to_string();
    let aliases = alias_lookup(&state);
    let Some(row) = rows.iter().find(|row| row.id == decoded).or_else(|| {
        alias_target(&aliases, &decoded).and_then(|model| rows.iter().find(|row| row.id == model))
    }) else {
        if anthropic(&headers) {
            return anthropic_error(StatusCode::NOT_FOUND, "not_found_error", "没有这个模型");
        }
        return json_response(
            StatusCode::NOT_FOUND,
            json!({"error": {"message": "没有这个模型", "type": "not_found_error"}}),
        );
    };
    if anthropic(&headers) {
        json_response(
            StatusCode::OK,
            json!({
                "type": "model",
                "id": row.id,
                "display_name": row.alias.as_ref().unwrap_or(&row.id),
                "created_at": "2026-01-01T00:00:00Z"
            }),
        )
    } else {
        json_response(StatusCode::OK, openai_model_entry(row))
    }
}

fn json_response(status: StatusCode, value: Value) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, "application/json; charset=utf-8")],
        value.to_string(),
    )
        .into_response()
}

fn openai_error(status: StatusCode, message: &str) -> Response {
    json_response(
        status,
        json!({"error": {"message": message, "type": "upstream_error"}}),
    )
}

fn anthropic_error(status: StatusCode, kind: &str, message: &str) -> Response {
    json_response(
        status,
        json!({"type": "error", "error": {"type": kind, "message": message}}),
    )
}

/// The external client is still connected and receives a JSON error, but the
/// server stopped the request itself; 499 is the conventional code for that.
fn stopped_status() -> StatusCode {
    StatusCode::from_u16(499).unwrap_or(StatusCode::BAD_REQUEST)
}

fn sse_response(
    stream: impl futures_util::Stream<Item = Result<Bytes, Infallible>> + Send + 'static,
) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("X-Accel-Buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

struct Resolved {
    engine: String,
    model: String,
    port: u16,
}

async fn resolve_model(state: &Arc<AppState>, requested: Option<&str>) -> Result<Resolved, String> {
    let catalog = model_catalog(state);
    if catalog.is_empty() {
        return Err("还没有下载任何模型".into());
    }
    let exposure = exposure_filter(state);
    let exposed = filter_exposed(&catalog, &exposure);
    if exposed.is_empty() {
        return Err("还没有对外提供任何模型".into());
    }
    let requested = requested
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let aliases = alias_lookup(state);
    let row = match requested.as_deref() {
        None => exposed
            .into_iter()
            .next()
            .ok_or_else(|| "还没有对外提供任何模型".to_string())?,
        Some(wanted) => match find_catalog_model(&exposed, wanted, &aliases) {
            Some(row) => row.clone(),
            None => {
                if find_catalog_model(&catalog, wanted, &aliases).is_some() {
                    return Err(format!("模型 {wanted} 没有对外提供"));
                }
                return Err(format!("模型 {wanted} 没有安装到任何引擎"));
            }
        },
    };
    let engine = row.engine.clone();
    let model = row.id.clone();
    let view = state
        .runtime
        .prepare_model(state, &engine, &model)
        .await
        .map_err(|error| format!("{engine} 没有就绪：{error}"))?;
    let port = view.port.ok_or_else(|| "引擎没有可用端口".to_string())?;
    Ok(Resolved {
        engine,
        model,
        port,
    })
}

/// Feed the meter what the live prefill bar needs before the engine counts
/// anything: an estimated prompt denominator that skips plumbing keys and
/// base64 image payloads.
fn meter_inputs(state: &Arc<AppState>, meter: &str, body: &Value) {
    let prompt_estimate = crate::metrics::estimate_request_prompt_tokens(body);
    state.meter.set_prompt_tokens(meter, prompt_estimate, false);
}

/// Wait for one upstream step while the request's stop token is live. When
/// the user stops the row first, record the interruption and let the caller
/// return its cancelled response.
async fn wait_cancellable<T>(
    meter_store: &Arc<crate::metrics::Meter>,
    meter: &str,
    cancel: &CancellationToken,
    future: impl Future<Output = T>,
) -> Option<T> {
    tokio::select! {
        _ = cancel.cancelled() => {
            let _ = meter_store.finish(meter, 0, 0, 0, None, Some("interrupted".into()));
            None
        }
        output = future => Some(output),
    }
}

/// 媒体网关一个请求的计量守卫：响应体读取或流式转发结束时才收尾，
/// 客户端中途断开时由 Drop 记为 interrupted，避免活跃记录永久残留。
struct GatewayMeterGuard {
    meter: Arc<crate::metrics::Meter>,
    id: String,
    cancel: CancellationToken,
    finished: bool,
}

impl GatewayMeterGuard {
    fn start(
        meter: &Arc<crate::metrics::Meter>,
        engine: &str,
        model: &str,
        protocol: &str,
        client: &str,
    ) -> Self {
        let id = meter.start(engine, model, protocol, client, None);
        let cancel = CancellationToken::new();
        meter.register_cancel(&id, cancel.clone());
        Self {
            meter: meter.clone(),
            id,
            cancel,
            finished: false,
        }
    }

    fn finish(mut self, error: Option<String>) {
        self.finish_once(error);
    }

    fn finish_once(&mut self, error: Option<String>) {
        if self.finished {
            return;
        }
        self.finished = true;
        let _ = self.meter.finish(&self.id, 0, 0, 0, None, error);
    }
}

impl Drop for GatewayMeterGuard {
    fn drop(&mut self) {
        self.finish_once(Some("interrupted".into()));
    }
}

async fn openai_chat(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(mut body): Json<Value>,
) -> Response {
    let requested = body
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    let resolved = match resolve_model(&state, requested.as_deref()).await {
        Ok(resolved) => resolved,
        Err(error) => return openai_error(StatusCode::NOT_FOUND, &error),
    };
    body["model"] = json!(resolved.model);
    let stream = body.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let client = client_label(&headers, "api");
    proxy_openai_chat(
        &state.http,
        &state.meter,
        &resolved.engine,
        &resolved.model,
        resolved.port,
        &client,
        stream,
        body,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn proxy_openai_chat(
    http: &reqwest::Client,
    meter_store: &Arc<crate::metrics::Meter>,
    engine: &str,
    model: &str,
    port: u16,
    client: &str,
    stream: bool,
    mut body: Value,
) -> Response {
    let meter = meter_store.start(engine, model, "openai", client, None);
    let cancel = CancellationToken::new();
    meter_store.register_cancel(&meter, cancel.clone());
    // Streaming requests get the engine's usage block even when the client did
    // not ask for it: without it the record has no prompt or completion
    // counts, and the overview's context column stays empty for external
    // OpenAI clients. `stream_options` is standard OpenAI behaviour, and the
    // extra usage chunk is one `data` line clients ignore.
    if stream {
        body["stream_options"] = json!({"include_usage": true});
    }
    meter_store.set_prompt_tokens(
        &meter,
        crate::metrics::estimate_request_prompt_tokens(&body),
        false,
    );
    let upstream = match wait_cancellable(
        meter_store,
        &meter,
        &cancel,
        http.post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .json(&body)
            .timeout(Duration::from_secs(900))
            .send(),
    )
    .await
    {
        Some(upstream) => upstream,
        None => return openai_error(stopped_status(), "请求已终止"),
    };
    let response = match upstream {
        Ok(response) => response,
        Err(error) => {
            meter_store.finish(&meter, 0, 0, 0, None, Some(error.to_string()));
            return openai_error(
                StatusCode::SERVICE_UNAVAILABLE,
                &format!("上游不可用：{error}"),
            );
        }
    };
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        if let Some(hint) = crate::engine::omlx_admin::trust_remote_code_hint(engine, model, &text)
        {
            meter_store.finish(&meter, 0, 0, 0, None, Some(text.clone()));
            return openai_error(
                StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
                &hint,
            );
        }
        meter_store.finish(&meter, 0, 0, 0, None, Some(text.clone()));
        return json_response(
            StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
            serde_json::from_str(&text).unwrap_or_else(|_| json!({"error": {"message": text}})),
        );
    }
    if !stream {
        let parsed =
            match wait_cancellable(meter_store, &meter, &cancel, response.json::<Value>()).await {
                Some(parsed) => parsed,
                None => return openai_error(stopped_status(), "请求已终止"),
            };
        let value: Value = match parsed {
            Ok(value) => value,
            Err(error) => {
                meter_store.finish(&meter, 0, 0, 0, None, Some(error.to_string()));
                return openai_error(StatusCode::BAD_GATEWAY, &format!("上游响应无效：{error}"));
            }
        };
        let usage = value.get("usage").cloned().unwrap_or(Value::Null);
        meter_store.finish(
            &meter,
            usage
                .get("prompt_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            usage
                .get("completion_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            usage
                .get("prompt_tokens_details")
                .and_then(|details| details.get("cached_tokens"))
                .and_then(Value::as_u64)
                .unwrap_or(0),
            value
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|rows| rows.first())
                .and_then(|row| row.get("finish_reason"))
                .and_then(Value::as_str)
                .map(str::to_string),
            None,
        );
        return json_response(StatusCode::OK, value);
    }

    let meter_state = MeterWalk {
        meter,
        meter_store: meter_store.clone(),
        first_token: None,
        content_tokens: 0,
        usage: UsageWalk::default(),
        finished: false,
    };
    let stream = tee_stream(response.bytes_stream(), meter_state, false, cancel);
    sse_response(stream)
}

async fn openai_speech(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let input = match body
        .get("input")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(input) => input,
        None => return openai_error(StatusCode::BAD_REQUEST, "input 不能为空"),
    };
    if input.chars().count() > 12_000 {
        return openai_error(StatusCode::BAD_REQUEST, "input 过长（最多 12000 字符）");
    }
    if let Some(format) = body
        .get("response_format")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if !format.eq_ignore_ascii_case("wav") {
            return openai_error(
                StatusCode::BAD_REQUEST,
                "MIMI 语音接口目前仅支持 response_format=wav",
            );
        }
    }
    let installed = crate::tts::speech_models(&state);
    if installed.is_empty() {
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "还没有安装语音模型");
    }
    let exposure = exposure_filter(&state);
    let models = filter_exposed(&installed, &exposure);
    if models.is_empty() {
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "还没有对外提供语音模型");
    }
    let aliases = alias_lookup(&state);
    let requested = body
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let model = match requested {
        Some(wanted) => match find_catalog_model(&models, wanted, &aliases) {
            Some(row) => row.clone(),
            None => {
                if find_catalog_model(&installed, wanted, &aliases).is_some() {
                    return openai_error(
                        StatusCode::NOT_FOUND,
                        &format!("模型 {wanted} 没有对外提供"),
                    );
                }
                return openai_error(
                    StatusCode::NOT_FOUND,
                    &format!("没有这个语音模型：{wanted}"),
                );
            }
        },
        None => match crate::tts::default_speech_model(&state, &models) {
            Some(row) => row,
            None => return openai_error(StatusCode::SERVICE_UNAVAILABLE, "没有可用的语音模型"),
        },
    };
    let voice = body.get("voice").and_then(Value::as_str);
    let instructions = body.get("instructions").and_then(Value::as_str);
    let seed = body
        .get("seed")
        .and_then(|value| {
            value.as_u64().or_else(|| {
                value
                    .as_str()
                    .and_then(|text| text.trim().parse::<u64>().ok())
            })
        })
        .filter(|value| *value > 0);
    let cancel = CancellationToken::new();
    match crate::tts::synthesize_for_gateway(
        &state,
        &model,
        input,
        voice,
        instructions,
        seed,
        &cancel,
    )
    .await
    {
        Ok(bytes) => wav_response(bytes),
        Err(message) => openai_error(StatusCode::BAD_GATEWAY, &message),
    }
}

async fn openai_images(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(mut body): Json<Value>,
) -> Response {
    if body
        .get("prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none()
    {
        return openai_error(StatusCode::BAD_REQUEST, "prompt 不能为空");
    }
    let installed = crate::images::image_models(&state);
    if installed.is_empty() {
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "还没有安装图像模型");
    }
    let exposure = exposure_filter(&state);
    let models = filter_exposed(&installed, &exposure);
    if models.is_empty() {
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "还没有对外提供图像模型");
    }
    let aliases = alias_lookup(&state);
    let requested = body
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let model = match requested {
        Some(wanted) => match find_catalog_model(&models, wanted, &aliases) {
            Some(row) => row.clone(),
            None => {
                if find_catalog_model(&installed, wanted, &aliases).is_some() {
                    return openai_error(
                        StatusCode::NOT_FOUND,
                        &format!("模型 {wanted} 没有对外提供"),
                    );
                }
                return openai_error(
                    StatusCode::NOT_FOUND,
                    &format!("没有这个图像模型：{wanted}"),
                );
            }
        },
        None => match crate::images::default_image_model(&state, &models) {
            Some(row) => row,
            None => return openai_error(StatusCode::SERVICE_UNAVAILABLE, "没有可用的图像模型"),
        },
    };
    let engine = match crate::images::image_engine(&state) {
        Some(engine) => engine,
        None => return openai_error(StatusCode::SERVICE_UNAVAILABLE, "图像引擎还没有安装"),
    };
    let client = client_label(&headers, "gateway");
    let meter = GatewayMeterGuard::start(&state.meter, &engine, &model.id, "image", &client);
    let cancel = meter.cancel.clone();
    body["model"] = json!(model.id);
    if body.get("response_format").is_none() {
        body["response_format"] = json!("b64_json");
    }
    let prepared = tokio::select! {
        _ = cancel.cancelled() => None,
        view = state.runtime.prepare_image_model(&state, &engine, &model.id) => Some(view),
    };
    let view = match prepared {
        Some(view) => view,
        None => {
            meter.finish(Some("interrupted".into()));
            return openai_error(stopped_status(), "请求已终止");
        }
    };
    let view = match view {
        Ok(view) => view,
        Err(error) => {
            let message = format!("准备图像模型失败：{error}");
            meter.finish(Some(message.clone()));
            return openai_error(StatusCode::SERVICE_UNAVAILABLE, &message);
        }
    };
    let Some(port) = view.port else {
        let message = "图像引擎没有可用端口".to_string();
        meter.finish(Some(message.clone()));
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "图像引擎没有可用端口");
    };
    let sent = tokio::select! {
        _ = cancel.cancelled() => None,
        response = state
            .http
            .post(format!("http://127.0.0.1:{port}/v1/images/generations"))
            .json(&body)
            .timeout(Duration::from_secs(900))
            .send() => Some(response),
    };
    let response = match sent {
        Some(response) => response,
        None => {
            meter.finish(Some("interrupted".into()));
            return openai_error(stopped_status(), "请求已终止");
        }
    };
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            let message = format!("请求图像引擎失败：{error}");
            meter.finish(Some(message.clone()));
            return openai_error(StatusCode::SERVICE_UNAVAILABLE, &message);
        }
    };
    let (response, error) = proxy_json_response(response, "图像", &cancel).await;
    meter.finish(error);
    response
}

async fn openai_video(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(mut body): Json<Value>,
) -> Response {
    if body
        .get("prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none()
    {
        return openai_error(StatusCode::BAD_REQUEST, "prompt 不能为空");
    }
    let full_catalog = model_catalog(&state);
    let exposure = exposure_filter(&state);
    let catalog = filter_exposed(&full_catalog, &exposure);
    let video_models: Vec<crate::models::ModelRow> = catalog
        .iter()
        .filter(|row| {
            row.capabilities
                .iter()
                .any(|capability| capability == "video")
        })
        .cloned()
        .collect();
    if video_models.is_empty() {
        let installed = full_catalog.iter().any(|row| {
            row.capabilities
                .iter()
                .any(|capability| capability == "video")
        });
        return openai_error(
            StatusCode::SERVICE_UNAVAILABLE,
            if installed {
                "还没有对外提供视频模型"
            } else {
                "还没有安装视频模型"
            },
        );
    }
    let requested = body
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let aliases = alias_lookup(&state);
    let model = match requested {
        Some(wanted) => match find_catalog_model(&video_models, wanted, &aliases) {
            Some(row) => row.clone(),
            None => {
                if let Some(row) = find_catalog_model(&full_catalog, wanted, &aliases) {
                    if row
                        .capabilities
                        .iter()
                        .any(|capability| capability == "video")
                    {
                        return openai_error(
                            StatusCode::NOT_FOUND,
                            &format!("模型 {wanted} 没有对外提供"),
                        );
                    }
                    return openai_error(
                        StatusCode::BAD_REQUEST,
                        &format!("模型 {wanted} 不支持视频生成"),
                    );
                }
                return openai_error(
                    StatusCode::NOT_FOUND,
                    &format!("没有这个视频模型：{wanted}"),
                );
            }
        },
        None => video_models[0].clone(),
    };
    let client = client_label(&headers, "gateway");
    let meter = GatewayMeterGuard::start(&state.meter, &model.engine, &model.id, "video", &client);
    let cancel = meter.cancel.clone();
    let prepared = tokio::select! {
        _ = cancel.cancelled() => None,
        view = state.runtime.prepare_model(&state, &model.engine, &model.id) => Some(view),
    };
    let view = match prepared {
        Some(view) => view,
        None => {
            meter.finish(Some("interrupted".into()));
            return openai_error(stopped_status(), "请求已终止");
        }
    };
    let view = match view {
        Ok(view) => view,
        Err(error) => {
            let message = format!("准备视频模型失败：{error}");
            meter.finish(Some(message.clone()));
            return openai_error(StatusCode::SERVICE_UNAVAILABLE, &message);
        }
    };
    let Some(port) = view.port else {
        let message = "视频引擎没有可用端口".to_string();
        meter.finish(Some(message.clone()));
        return openai_error(StatusCode::SERVICE_UNAVAILABLE, "视频引擎没有可用端口");
    };
    body["model"] = json!(model.id);
    if body.get("width").is_none() {
        body["width"] = json!(768);
    }
    if body.get("height").is_none() {
        body["height"] = json!(512);
    }
    if body.get("num_frames").is_none() {
        body["num_frames"] = json!(49);
    }
    if body.get("steps").is_none() {
        body["steps"] = json!(20);
    }
    if body.get("stream").is_none() {
        body["stream"] = json!(true);
    }
    let accept = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("text/event-stream");
    let sent = tokio::select! {
        _ = cancel.cancelled() => None,
        response = state
            .http
            .post(format!("http://127.0.0.1:{port}/v1/video/generations"))
            .header("accept", accept)
            .json(&body)
            .timeout(Duration::from_secs(3600))
            .send() => Some(response),
    };
    let response = match sent {
        Some(response) => response,
        None => {
            meter.finish(Some("interrupted".into()));
            return openai_error(stopped_status(), "请求已终止");
        }
    };
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            let message = format!("请求视频引擎失败：{error}");
            meter.finish(Some(message.clone()));
            return openai_error(StatusCode::SERVICE_UNAVAILABLE, &message);
        }
    };
    stream_upstream_response(response, "视频", meter).await
}

fn wav_response(bytes: Vec<u8>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/wav")
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn proxy_json_response(
    response: reqwest::Response,
    context: &str,
    cancel: &CancellationToken,
) -> (Response, Option<String>) {
    let status = response.status();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let bytes = tokio::select! {
        _ = cancel.cancelled() => {
            return (
                openai_error(stopped_status(), "请求已终止"),
                Some("interrupted".into()),
            );
        }
        bytes = response.bytes() => bytes,
    };
    let bytes = match bytes {
        Ok(bytes) => bytes,
        Err(error) => {
            let message = format!("读取{context}响应失败：{error}");
            return (
                openai_error(StatusCode::BAD_GATEWAY, &message),
                Some(message),
            );
        }
    };
    if !status.is_success() {
        let text = String::from_utf8_lossy(&bytes);
        let detail = text.chars().take(600).collect::<String>();
        let value = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| {
            json!({
                "error": {
                    "message": detail.clone(),
                    "type": "upstream_error"
                }
            })
        });
        let code = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        return (
            json_response(code, value),
            Some(format!("{context}引擎返回 {}：{detail}", status.as_u16())),
        );
    }
    match Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(bytes))
    {
        Ok(response) => (response, None),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR.into_response(),
            Some(format!("构建{context}响应失败：{error}")),
        ),
    }
}

async fn stream_upstream_response(
    response: reqwest::Response,
    context: &str,
    meter: GatewayMeterGuard,
) -> Response {
    let status = response.status();
    if !status.is_success() {
        let bytes = response.bytes().await.unwrap_or_default();
        let text = String::from_utf8_lossy(&bytes);
        let message = if text.trim().is_empty() {
            format!("{context}引擎返回 HTTP {}", status.as_u16())
        } else {
            text.chars().take(600).collect::<String>()
        };
        let value = serde_json::from_str::<Value>(&text).unwrap_or_else(
            |_| json!({"error": {"message": message.clone(), "type": "upstream_error"}}),
        );
        let code = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        meter.finish(Some(message));
        return json_response(code, value);
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let cancel = meter.cancel.clone();
    let stream = stream::unfold(
        (Box::pin(response.bytes_stream()), Some(meter), cancel),
        |(mut upstream, mut meter, cancel)| async move {
            let next = tokio::select! {
                _ = cancel.cancelled() => {
                    if let Some(guard) = meter.take() {
                        guard.finish(Some("interrupted".into()));
                    }
                    return None;
                }
                next = upstream.next() => next,
            };
            match next {
                Some(Ok(bytes)) => Some((Ok(bytes), (upstream, meter, cancel))),
                Some(Err(error)) => {
                    if let Some(guard) = meter.take() {
                        guard.finish(Some(error.to_string()));
                    }
                    Some((Err(error), (upstream, meter, cancel)))
                }
                None => {
                    if let Some(guard) = meter.take() {
                        guard.finish(None);
                    }
                    None
                }
            }
        },
    );
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[derive(Default, Clone, Copy)]
struct UsageWalk {
    prompt: u64,
    completion: u64,
    cached: u64,
}

struct MeterWalk {
    meter: String,
    meter_store: Arc<crate::metrics::Meter>,
    first_token: Option<f64>,
    content_tokens: u64,
    usage: UsageWalk,
    finished: bool,
}

impl MeterWalk {
    fn observe(&mut self, value: &Value) {
        if let Some(usage) = value.get("usage").filter(|usage| !usage.is_null()) {
            self.usage = UsageWalk {
                prompt: usage
                    .get("prompt_tokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                completion: usage
                    .get("completion_tokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                cached: usage
                    .get("prompt_tokens_details")
                    .and_then(|details| details.get("cached_tokens"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
            };
            if self.usage.prompt > 0 {
                self.meter_store
                    .set_prompt_tokens(&self.meter, self.usage.prompt, true);
            }
        }
        if let Some(choices) = value.get("choices").and_then(Value::as_array) {
            for choice in choices {
                if let Some(delta) = choice.get("delta") {
                    let piece = delta.get("content").and_then(Value::as_str).unwrap_or("");
                    let reasoning = delta
                        .get("reasoning_content")
                        .or_else(|| delta.get("reasoning"))
                        .or_else(|| delta.get("thinking"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let mut tool_chars = 0usize;
                    let mut tool_fragments: Vec<&str> = Vec::new();
                    if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                        for call in calls {
                            if let Some(function) = call.get("function") {
                                if let Some(name) = function.get("name").and_then(Value::as_str) {
                                    if !name.is_empty() {
                                        tool_chars += name.chars().count();
                                        tool_fragments.push(name);
                                    }
                                }
                                if let Some(args) =
                                    function.get("arguments").and_then(Value::as_str)
                                {
                                    if !args.is_empty() {
                                        tool_chars += args.chars().count();
                                        tool_fragments.push(args);
                                    }
                                }
                            }
                        }
                    }
                    if (!piece.is_empty() || !reasoning.is_empty() || !tool_fragments.is_empty())
                        && self.first_token.is_none()
                    {
                        self.first_token = Some(now_seconds());
                        self.meter_store.first_token(&self.meter);
                    }
                    let char_total = piece.chars().count() + reasoning.chars().count() + tool_chars;
                    let tokens = if char_total == 0 {
                        0
                    } else {
                        (char_total as u64).div_ceil(3).max(1)
                    };
                    self.content_tokens = self.content_tokens.saturating_add(tokens);
                    self.meter_store.add_text(&self.meter, piece);
                    self.meter_store.add_text(&self.meter, reasoning);
                    for fragment in tool_fragments {
                        self.meter_store.add_text(&self.meter, fragment);
                    }
                }
            }
        }
    }

    fn finish(&mut self, reason: Option<String>, error: Option<String>) {
        if self.finished {
            return;
        }
        self.finished = true;
        let completion = if self.usage.completion > 0 {
            self.usage.completion
        } else {
            self.content_tokens
        };
        self.meter_store.finish(
            &self.meter,
            self.usage.prompt,
            completion,
            self.usage.cached,
            reason,
            error,
        );
    }
}

impl Drop for MeterWalk {
    fn drop(&mut self) {
        if !self.finished {
            self.finish(None, Some("disconnected".into()));
        }
    }
}

/// Forward the upstream SSE bytes unchanged while feeding the meter. The
/// Anthropic path uses the same walker but consumes the parsed envelopes.
fn tee_stream(
    upstream: impl futures_util::Stream<Item = reqwest::Result<Bytes>> + Send + 'static,
    walk: MeterWalk,
    anthropic: bool,
    cancel: CancellationToken,
) -> impl futures_util::Stream<Item = Result<Bytes, Infallible>> + Send + 'static {
    let buffer: Vec<u8> = Vec::new();
    let pending_reason: Option<String> = None;
    stream::unfold(
        (
            Box::pin(upstream),
            buffer,
            walk,
            anthropic,
            pending_reason,
            cancel,
        ),
        |(mut upstream, mut buffer, mut walk, anthropic, mut pending_reason, cancel)| async move {
            let next = tokio::select! {
                _ = cancel.cancelled() => {
                    walk.finish(None, Some("interrupted".into()));
                    return None;
                }
                next = upstream.next() => next,
            };
            match next {
                Some(Ok(bytes)) => {
                    // Chunk boundaries are arbitrary: buffer bytes and decode
                    // only whole lines, or a split CJK/emoji character becomes
                    // U+FFFD and its line fails to parse.
                    buffer.extend_from_slice(&bytes);
                    let mut done = false;
                    while let Some(index) = buffer.iter().position(|byte| *byte == b'\n') {
                        let line = String::from_utf8_lossy(&buffer[..index])
                            .trim_end_matches('\r')
                            .to_string();
                        buffer.drain(..=index);
                        let Some(payload) = line.strip_prefix("data:") else {
                            continue;
                        };
                        let payload = payload.trim();
                        if payload == "[DONE]" {
                            done = true;
                            continue;
                        }
                        if payload.is_empty() {
                            continue;
                        }
                        if let Ok(value) = serde_json::from_str::<Value>(payload) {
                            walk.observe(&value);
                            if let Some(found) = value
                                .get("choices")
                                .and_then(Value::as_array)
                                .and_then(|rows| rows.first())
                                .and_then(|row| row.get("finish_reason"))
                                .and_then(Value::as_str)
                            {
                                pending_reason = Some(found.to_string());
                            }
                        }
                    }
                    if done {
                        walk.finish(pending_reason.take(), None);
                    }
                    let _ = anthropic;
                    Some((
                        Ok(bytes),
                        (upstream, buffer, walk, anthropic, pending_reason, cancel),
                    ))
                }
                Some(Err(error)) => {
                    walk.finish(pending_reason.take(), Some(error.to_string()));
                    None
                }
                None => {
                    let tail = String::from_utf8_lossy(&buffer);
                    if let Some(payload) = tail.trim().strip_prefix("data:") {
                        let payload = payload.trim();
                        if !payload.is_empty() && payload != "[DONE]" {
                            if let Ok(value) = serde_json::from_str::<Value>(payload) {
                                walk.observe(&value);
                                if let Some(found) = value
                                    .get("choices")
                                    .and_then(Value::as_array)
                                    .and_then(|rows| rows.first())
                                    .and_then(|row| row.get("finish_reason"))
                                    .and_then(Value::as_str)
                                {
                                    pending_reason = Some(found.to_string());
                                }
                            }
                        }
                    }
                    walk.finish(pending_reason.take(), None);
                    None
                }
            }
        },
    )
}

// MARK: - Anthropic dialect

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct AnthropicRequest {
    model: String,
    max_tokens: u64,
    system: Option<Value>,
    messages: Vec<Value>,
    stream: bool,
    temperature: Option<f64>,
    top_p: Option<f64>,
    stop_sequences: Option<Vec<String>>,
    tools: Option<Vec<Value>>,
    tool_choice: Option<Value>,
    thinking: Option<Value>,
}

async fn anthropic_messages(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(raw): Json<Value>,
) -> Response {
    let request: AnthropicRequest = match serde_json::from_value(raw) {
        Ok(request) => request,
        Err(error) => {
            return anthropic_error(
                StatusCode::BAD_REQUEST,
                "invalid_request_error",
                &format!("请求体无效：{error}"),
            )
        }
    };
    if request.model.trim().is_empty() {
        return anthropic_error(
            StatusCode::BAD_REQUEST,
            "invalid_request_error",
            "model 不能为空",
        );
    }
    let resolved = match resolve_model(&state, Some(&request.model)).await {
        Ok(resolved) => resolved,
        Err(error) => return anthropic_error(StatusCode::NOT_FOUND, "not_found_error", &error),
    };
    let (body, tool_names) = anthropic_to_openai(&request, &resolved.model);
    let client = client_label(&headers, "anthropic-client");
    let meter = state.meter.start(
        &resolved.engine,
        &resolved.model,
        "anthropic",
        &client,
        None,
    );
    let cancel = CancellationToken::new();
    state.meter.register_cancel(&meter, cancel.clone());
    meter_inputs(&state, &meter, &body);
    let upstream = match wait_cancellable(
        &state.meter,
        &meter,
        &cancel,
        state
            .http
            .post(format!(
                "http://127.0.0.1:{}/v1/chat/completions",
                resolved.port
            ))
            .json(&body)
            .timeout(Duration::from_secs(900))
            .send(),
    )
    .await
    {
        Some(upstream) => upstream,
        None => return anthropic_error(stopped_status(), "request_cancelled", "请求已终止"),
    };
    let response = match upstream {
        Ok(response) => response,
        Err(error) => {
            state
                .meter
                .finish(&meter, 0, 0, 0, None, Some(error.to_string()));
            return anthropic_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "overloaded_error",
                &format!("上游不可用：{error}"),
            );
        }
    };
    if !response.status().is_success() {
        let text = response.text().await.unwrap_or_default();
        state
            .meter
            .finish(&meter, 0, 0, 0, None, Some(text.clone()));
        let status = StatusCode::from_u16(502).unwrap_or(StatusCode::BAD_GATEWAY);
        let message = crate::engine::omlx_admin::trust_remote_code_hint(
            &resolved.engine,
            &resolved.model,
            &text,
        )
        .unwrap_or(text);
        return anthropic_error(status, "api_error", &message);
    }
    let message_id = format!("msg_{}", uuid::Uuid::new_v4().simple());
    if !request.stream {
        let parsed = match wait_cancellable(&state.meter, &meter, &cancel, response.json::<Value>())
            .await
        {
            Some(parsed) => parsed,
            None => return anthropic_error(stopped_status(), "request_cancelled", "请求已终止"),
        };
        let value: Value = match parsed {
            Ok(value) => value,
            Err(error) => {
                state
                    .meter
                    .finish(&meter, 0, 0, 0, None, Some(error.to_string()));
                return anthropic_error(
                    StatusCode::BAD_GATEWAY,
                    "api_error",
                    &format!("上游响应无效：{error}"),
                );
            }
        };
        let usage = value.get("usage").cloned().unwrap_or(Value::Null);
        let prompt = usage
            .get("prompt_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let completion = usage
            .get("completion_tokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        state.meter.finish(
            &meter,
            prompt,
            completion,
            usage
                .get("prompt_tokens_details")
                .and_then(|details| details.get("cached_tokens"))
                .and_then(Value::as_u64)
                .unwrap_or(0),
            value
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|rows| rows.first())
                .and_then(|row| row.get("finish_reason"))
                .and_then(Value::as_str)
                .map(str::to_string),
            None,
        );
        let mapped = openai_to_anthropic(&value, &request.model, &message_id, &tool_names);
        return json_response(StatusCode::OK, mapped);
    }

    let walk = MeterWalk {
        meter,
        meter_store: state.meter.clone(),
        first_token: None,
        content_tokens: 0,
        usage: UsageWalk::default(),
        finished: false,
    };
    let converter = AnthropicStream::new(
        message_id,
        request.model.clone(),
        tool_names,
        walk,
        request.thinking.is_some(),
    );
    let stream = stream::unfold(
        (
            Box::pin(response.bytes_stream()),
            Vec::<u8>::new(),
            converter,
            cancel,
        ),
        |(mut upstream, mut buffer, mut converter, cancel)| async move {
            loop {
                let next = tokio::select! {
                    _ = cancel.cancelled() => {
                        converter.fail("interrupted");
                        return None;
                    }
                    next = upstream.next() => next,
                };
                match next {
                    Some(Ok(bytes)) => {
                        // Chunk boundaries are arbitrary: buffer bytes and
                        // decode only whole lines, or a split CJK/emoji
                        // character becomes U+FFFD and its line fails to
                        // parse, leaving a hole in the client-visible stream.
                        buffer.extend_from_slice(&bytes);
                        let mut out: Vec<u8> = Vec::new();
                        while let Some(index) = buffer.iter().position(|byte| *byte == b'\n') {
                            let line = String::from_utf8_lossy(&buffer[..index])
                                .trim_end_matches('\r')
                                .to_string();
                            buffer.drain(..=index);
                            let Some(payload) = line.strip_prefix("data:") else {
                                continue;
                            };
                            let payload = payload.trim();
                            if payload.is_empty() {
                                continue;
                            }
                            if payload == "[DONE]" {
                                continue;
                            }
                            if let Ok(value) = serde_json::from_str::<Value>(payload) {
                                converter.feed(&value, &mut out);
                            }
                        }
                        if out.is_empty() {
                            continue;
                        }
                        return Some((Ok(Bytes::from(out)), (upstream, buffer, converter, cancel)));
                    }
                    Some(Err(error)) => {
                        converter.fail(&error.to_string());
                        return Some((
                            Ok(Bytes::from(converter.finish_bytes())),
                            (upstream, buffer, converter, cancel),
                        ));
                    }
                    None => {
                        let mut out = converter.finish_bytes();
                        if out.is_empty() {
                            return None;
                        }
                        return Some((
                            Ok(Bytes::from(std::mem::take(&mut out))),
                            (upstream, buffer, converter, cancel),
                        ));
                    }
                }
            }
        },
    );
    sse_response(stream)
}

fn anthropic_to_openai(request: &AnthropicRequest, model: &str) -> (Value, Vec<String>) {
    let mut system_text = String::new();
    if let Some(system) = request.system.as_ref() {
        match system {
            Value::String(text) => system_text = text.clone(),
            Value::Array(blocks) => {
                for block in blocks {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        if !system_text.is_empty() {
                            system_text.push_str("\n\n");
                        }
                        system_text.push_str(text);
                    }
                }
            }
            _ => {}
        }
    }
    let mut messages: Vec<Value> = Vec::new();
    if !system_text.is_empty() {
        messages.push(json!({"role": "system", "content": system_text}));
    }
    for message in &request.messages {
        let role = message
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or("user");
        let content = message.get("content").cloned().unwrap_or(Value::Null);
        match content {
            Value::String(text) => messages.push(json!({"role": role, "content": text})),
            Value::Array(blocks) => {
                let mut texts: Vec<String> = Vec::new();
                let mut parts: Vec<Value> = Vec::new();
                let mut tool_calls: Vec<Value> = Vec::new();
                let mut tool_results: Vec<Value> = Vec::new();
                for block in &blocks {
                    match block.get("type").and_then(Value::as_str).unwrap_or("") {
                        "text" => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                texts.push(text.to_string());
                                parts.push(json!({"type": "text", "text": text}));
                            }
                        }
                        "image" => {
                            if let Some(source) = block.get("source") {
                                if source.get("type").and_then(Value::as_str) == Some("base64") {
                                    let media = source
                                        .get("media_type")
                                        .and_then(Value::as_str)
                                        .unwrap_or("image/png");
                                    let data =
                                        source.get("data").and_then(Value::as_str).unwrap_or("");
                                    parts.push(json!({
                                        "type": "image_url",
                                        "image_url": {"url": format!("data:{media};base64,{data}")}
                                    }));
                                }
                            }
                        }
                        "tool_use" => {
                            let id = block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("call")
                                .to_string();
                            let name = block
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            let input = block.get("input").cloned().unwrap_or(json!({}));
                            tool_calls.push(json!({
                                "id": id,
                                "type": "function",
                                "function": {"name": name, "arguments": input.to_string()}
                            }));
                        }
                        "tool_result" => {
                            let id = block
                                .get("tool_use_id")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            let content = block
                                .get("content")
                                .map(|value| match value {
                                    Value::String(text) => text.clone(),
                                    other => other.to_string(),
                                })
                                .unwrap_or_default();
                            tool_results.push(json!({
                                "role": "tool",
                                "tool_call_id": id,
                                "content": content
                            }));
                        }
                        _ => {}
                    }
                }
                if role == "assistant" && !tool_calls.is_empty() {
                    let mut row = json!({"role": "assistant", "tool_calls": tool_calls});
                    if !texts.is_empty() {
                        row["content"] = json!(texts.join("\n"));
                    }
                    messages.push(row);
                } else if !parts.is_empty() {
                    messages.push(json!({"role": role, "content": parts}));
                } else if !texts.is_empty() {
                    messages.push(json!({"role": role, "content": texts.join("\n")}));
                }
                messages.extend(tool_results);
            }
            _ => {}
        }
    }
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": request.stream,
        "temperature": request.temperature.unwrap_or(0.7),
        "top_p": request.top_p.unwrap_or(0.95),
        "max_tokens": request.max_tokens,
    });
    if request.stream {
        body["stream_options"] = json!({"include_usage": true});
    }
    let mut names = Vec::new();
    if let Some(tools) = request.tools.as_ref() {
        let converted: Vec<Value> = tools
            .iter()
            .filter_map(|tool| {
                let name = tool.get("name").and_then(Value::as_str)?;
                names.push(name.to_string());
                Some(json!({
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": tool.get("description").and_then(Value::as_str).unwrap_or(""),
                        "parameters": tool.get("input_schema").cloned().unwrap_or(json!({"type": "object", "properties": {}}))
                    }
                }))
            })
            .collect();
        if !converted.is_empty() {
            body["tools"] = json!(converted);
            body["tool_choice"] = match request
                .tool_choice
                .as_ref()
                .and_then(|choice| choice.get("type"))
                .and_then(Value::as_str)
            {
                Some("any") => json!("required"),
                Some("tool") => {
                    let name = request
                        .tool_choice
                        .as_ref()
                        .and_then(|choice| choice.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    json!({"type": "function", "function": {"name": name}})
                }
                _ => json!("auto"),
            };
        }
    }
    if let Some(stops) = request
        .stop_sequences
        .as_ref()
        .filter(|stops| !stops.is_empty())
    {
        body["stop"] = json!(stops);
    }
    if let Some(thinking) = request.thinking.as_ref() {
        if thinking.get("type").and_then(Value::as_str) == Some("enabled") {
            body["reasoning_effort"] = json!("medium");
        }
    }
    (body, names)
}

fn openai_to_anthropic(value: &Value, model: &str, message_id: &str, tools: &[String]) -> Value {
    let choice = value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
        .cloned()
        .unwrap_or(Value::Null);
    let message = choice.get("message").cloned().unwrap_or(Value::Null);
    let mut content: Vec<Value> = Vec::new();
    if let Some(reasoning) = message
        .get("reasoning_content")
        .or_else(|| message.get("reasoning"))
        .and_then(Value::as_str)
    {
        if !reasoning.is_empty() {
            content.push(json!({"type": "thinking", "thinking": reasoning}));
        }
    }
    if let Some(text) = message.get("content").and_then(Value::as_str) {
        if !text.is_empty() {
            content.push(json!({"type": "text", "text": text}));
        }
    }
    if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
        for call in calls {
            let id = call.get("id").and_then(Value::as_str).unwrap_or("call");
            let function = call.get("function").cloned().unwrap_or(Value::Null);
            let name = function.get("name").and_then(Value::as_str).unwrap_or("");
            let arguments = function
                .get("arguments")
                .and_then(Value::as_str)
                .unwrap_or("{}");
            let input = serde_json::from_str::<Value>(arguments).unwrap_or(json!({}));
            content.push(json!({"type": "tool_use", "id": id, "name": name, "input": input}));
        }
    }
    if content.is_empty() {
        content.push(json!({"type": "text", "text": ""}));
    }
    let usage = value.get("usage").cloned().unwrap_or(Value::Null);
    let stop_reason = match choice.get("finish_reason").and_then(Value::as_str) {
        Some("length") => "max_tokens",
        Some("tool_calls") => "tool_use",
        Some("stop") => "end_turn",
        _ => {
            if content
                .iter()
                .any(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
            {
                "tool_use"
            } else {
                "end_turn"
            }
        }
    };
    let _ = tools;
    json!({
        "id": message_id,
        "type": "message",
        "role": "assistant",
        "model": model,
        "content": content,
        "stop_reason": stop_reason,
        "stop_sequence": null,
        "usage": {
            "input_tokens": usage.get("prompt_tokens").and_then(Value::as_u64).unwrap_or(0),
            "output_tokens": usage.get("completion_tokens").and_then(Value::as_u64).unwrap_or(0)
        }
    })
}

struct AnthropicStream {
    id: String,
    model: String,
    tools: Vec<String>,
    walk: MeterWalk,
    started: bool,
    finished: bool,
    index: i64,
    current: Option<BlockKind>,
    thinking_enabled: bool,
    tool_indices: std::collections::BTreeMap<u64, i64>,
    stop_reason: Option<String>,
    output_tokens: u64,
    input_tokens: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BlockKind {
    Text,
    Thinking,
    Tool,
}

impl AnthropicStream {
    fn new(
        id: String,
        model: String,
        tools: Vec<String>,
        walk: MeterWalk,
        thinking_enabled: bool,
    ) -> Self {
        Self {
            id,
            model,
            tools,
            walk,
            started: false,
            finished: false,
            index: -1,
            current: None,
            thinking_enabled,
            tool_indices: Default::default(),
            stop_reason: None,
            output_tokens: 0,
            input_tokens: 0,
        }
    }

    fn event(out: &mut Vec<u8>, name: &str, data: Value) {
        out.extend_from_slice(format!("event: {name}\ndata: {data}\n\n").as_bytes());
    }

    fn start(&mut self, out: &mut Vec<u8>) {
        if self.started {
            return;
        }
        self.started = true;
        let message = json!({
            "id": self.id,
            "type": "message",
            "role": "assistant",
            "model": self.model,
            "content": [],
            "stop_reason": null,
            "stop_sequence": null,
            "usage": {"input_tokens": 0, "output_tokens": 0}
        });
        Self::event(
            out,
            "message_start",
            json!({"type": "message_start", "message": message}),
        );
    }

    fn ensure_block(&mut self, kind: BlockKind, out: &mut Vec<u8>) {
        if self.current == Some(kind) {
            return;
        }
        if self.current.is_some() {
            Self::event(
                out,
                "content_block_stop",
                json!({"type": "content_block_stop", "index": self.index}),
            );
        }
        self.index += 1;
        self.current = Some(kind);
        let block = match kind {
            BlockKind::Text => json!({"type": "text", "text": ""}),
            BlockKind::Thinking => json!({"type": "thinking", "thinking": ""}),
            BlockKind::Tool => json!({"type": "tool_use", "id": "", "name": "", "input": {}}),
        };
        Self::event(
            out,
            "content_block_start",
            json!({"type": "content_block_start", "index": self.index, "content_block": block}),
        );
    }

    fn feed(&mut self, value: &Value, out: &mut Vec<u8>) {
        self.start(out);
        self.walk.observe(value);
        if let Some(usage) = value.get("usage").filter(|usage| !usage.is_null()) {
            self.input_tokens = usage
                .get("prompt_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(self.input_tokens);
            self.output_tokens = usage
                .get("completion_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(self.output_tokens);
        }
        let Some(choices) = value.get("choices").and_then(Value::as_array) else {
            return;
        };
        let Some(choice) = choices.first() else {
            return;
        };
        if let Some(delta) = choice.get("delta") {
            let reasoning = delta
                .get("reasoning_content")
                .or_else(|| delta.get("reasoning"))
                .or_else(|| delta.get("thinking"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if !reasoning.is_empty() && self.thinking_enabled {
                self.ensure_block(BlockKind::Thinking, out);
                Self::event(
                    out,
                    "content_block_delta",
                    json!({
                        "type": "content_block_delta",
                        "index": self.index,
                        "delta": {"type": "thinking_delta", "thinking": reasoning}
                    }),
                );
            }
            let text = delta.get("content").and_then(Value::as_str).unwrap_or("");
            if !text.is_empty() {
                self.ensure_block(BlockKind::Text, out);
                Self::event(
                    out,
                    "content_block_delta",
                    json!({
                        "type": "content_block_delta",
                        "index": self.index,
                        "delta": {"type": "text_delta", "text": text}
                    }),
                );
            }
            if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                for call in calls {
                    let call_index = call.get("index").and_then(Value::as_u64).unwrap_or(0);
                    let id = call.get("id").and_then(Value::as_str).unwrap_or("");
                    let function = call.get("function").cloned().unwrap_or(Value::Null);
                    let name = function.get("name").and_then(Value::as_str).unwrap_or("");
                    let arguments = function
                        .get("arguments")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if !self.tool_indices.contains_key(&call_index) {
                        if self.current.is_some() {
                            Self::event(
                                out,
                                "content_block_stop",
                                json!({"type": "content_block_stop", "index": self.index}),
                            );
                        }
                        self.index += 1;
                        self.tool_indices.insert(call_index, self.index);
                        Self::event(
                            out,
                            "content_block_start",
                            json!({
                                "type": "content_block_start",
                                "index": self.index,
                                "content_block": {
                                    "type": "tool_use",
                                    "id": if id.is_empty() { format!("toolu_{}", self.index) } else { id.to_string() },
                                    "name": name,
                                    "input": {}
                                }
                            }),
                        );
                        self.current = Some(BlockKind::Tool);
                    }
                    let block_index = *self.tool_indices.get(&call_index).unwrap_or(&self.index);
                    if !arguments.is_empty() {
                        Self::event(
                            out,
                            "content_block_delta",
                            json!({
                                "type": "content_block_delta",
                                "index": block_index,
                                "delta": {"type": "input_json_delta", "partial_json": arguments}
                            }),
                        );
                    }
                }
            }
        }
        if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
            self.stop_reason = Some(
                match reason {
                    "length" => "max_tokens",
                    "tool_calls" => "tool_use",
                    "stop" => "end_turn",
                    other => other,
                }
                .to_string(),
            );
        }
        let _ = &self.tools;
    }

    fn finish_bytes(&mut self) -> Vec<u8> {
        if self.finished {
            return Vec::new();
        }
        self.finished = true;
        let mut out = Vec::new();
        self.start(&mut out);
        if self.current.is_some() {
            Self::event(
                &mut out,
                "content_block_stop",
                json!({"type": "content_block_stop", "index": self.index}),
            );
        }
        let stop_reason = self.stop_reason.clone().unwrap_or_else(|| {
            if self.tool_indices.is_empty() {
                "end_turn".into()
            } else {
                "tool_use".into()
            }
        });
        Self::event(
            &mut out,
            "message_delta",
            json!({
                "type": "message_delta",
                "delta": {"stop_reason": stop_reason, "stop_sequence": null},
                "usage": {"output_tokens": self.output_tokens.max(self.walk.content_tokens)}
            }),
        );
        Self::event(&mut out, "message_stop", json!({"type": "message_stop"}));
        self.walk.finish(Some(stop_reason), None);
        out
    }

    fn fail(&mut self, message: &str) {
        self.walk.finish(None, Some(message.to_string()));
    }
}

async fn count_tokens(Json(body): Json<Value>) -> Response {
    let text = body.to_string();
    let estimate = (text.chars().count() as u64).div_ceil(4).max(1);
    json_response(StatusCode::OK, json!({"input_tokens": estimate}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anthropic_request_becomes_openai_messages() {
        let raw = json!({
            "model": "fake-model",
            "max_tokens": 32,
            "system": "be terse",
            "messages": [
                {"role": "user", "content": [
                    {"type": "text", "text": "look"},
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAA"}}
                ]}
            ],
            "tools": [{"name": "fs.read", "description": "read", "input_schema": {"type": "object"}}]
        });
        let request: AnthropicRequest = serde_json::from_value(raw).unwrap();
        let (body, names) = anthropic_to_openai(&request, "fake-model");
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][0]["content"], "be terse");
        let parts = body["messages"][1]["content"].as_array().unwrap();
        assert_eq!(parts[0]["type"], "text");
        assert_eq!(parts[1]["type"], "image_url");
        assert_eq!(names, vec!["fs.read"]);
        assert_eq!(body["tools"][0]["function"]["name"], "fs.read");
        assert_eq!(body["max_tokens"], 32);
    }

    #[test]
    fn openai_tool_call_becomes_anthropic_tool_use() {
        let openai = json!({
            "choices": [{
                "finish_reason": "tool_calls",
                "message": {
                    "content": null,
                    "tool_calls": [{
                        "id": "call_1",
                        "function": {"name": "fs.read", "arguments": "{\"path\":\"a.txt\"}"}
                    }]
                }
            }],
            "usage": {"prompt_tokens": 5, "completion_tokens": 7}
        });
        let mapped = openai_to_anthropic(&openai, "fake-model", "msg_test", &[]);
        assert_eq!(mapped["stop_reason"], "tool_use");
        let block = &mapped["content"][0];
        assert_eq!(block["type"], "tool_use");
        assert_eq!(block["name"], "fs.read");
        assert_eq!(block["input"]["path"], "a.txt");
        assert_eq!(mapped["usage"]["input_tokens"], 5);
        assert_eq!(mapped["usage"]["output_tokens"], 7);
    }

    #[tokio::test]
    async fn tee_stream_waits_for_trailing_usage_chunk_after_finish_reason() {
        let dir =
            std::env::temp_dir().join(format!("flashcat-gateway-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths = crate::paths::Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        };
        let meter_store = crate::metrics::Meter::new(&paths);
        let meter_id = meter_store.start("splash", "test-model", "openai", "test", None);
        let walk = MeterWalk {
            meter: meter_id.clone(),
            meter_store: meter_store.clone(),
            first_token: None,
            content_tokens: 0,
            usage: UsageWalk::default(),
            finished: false,
        };
        let chunks: Vec<reqwest::Result<Bytes>> = vec![
            Ok(Bytes::from(
                "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n\n",
            )),
            Ok(Bytes::from(
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
            )),
            Ok(Bytes::from(
                "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":321,\"completion_tokens\":45,\"prompt_tokens_details\":{\"cached_tokens\":100}}}\n\n",
            )),
            Ok(Bytes::from("data: [DONE]\n\n")),
        ];
        let mut out = Box::pin(tee_stream(
            stream::iter(chunks),
            walk,
            false,
            CancellationToken::new(),
        ));
        while let Some(item) = out.next().await {
            assert!(item.is_ok());
        }
        let snap = meter_store.snapshot();
        assert!(snap.active.is_empty());
        let record = snap.recent.first().expect("recorded request");
        assert_eq!(record.prompt_tokens, 321);
        assert_eq!(record.completion_tokens, 45);
        assert_eq!(record.cached_tokens, 100);
        assert_eq!(record.finish_reason.as_deref(), Some("stop"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn tee_stream_ends_and_clears_the_meter_when_cancelled() {
        let dir =
            std::env::temp_dir().join(format!("flashcat-gateway-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths = crate::paths::Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        };
        let meter_store = crate::metrics::Meter::new(&paths);
        let meter_id = meter_store.start("splash", "test-model", "openai", "test", None);
        let cancel = CancellationToken::new();
        meter_store.register_cancel(&meter_id, cancel.clone());
        let walk = MeterWalk {
            meter: meter_id.clone(),
            meter_store: meter_store.clone(),
            first_token: None,
            content_tokens: 0,
            usage: UsageWalk::default(),
            finished: false,
        };
        let chunks: Vec<reqwest::Result<Bytes>> = vec![Ok(Bytes::from(
            "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n",
        ))];
        let upstream = stream::iter(chunks).chain(stream::pending());
        let mut out = Box::pin(tee_stream(upstream, walk, false, cancel));

        assert!(out.next().await.is_some());
        assert_eq!(meter_store.snapshot().active.len(), 1);
        assert!(meter_store.cancel(&meter_id));

        assert!(out.next().await.is_none());
        let snapshot = meter_store.snapshot();
        assert!(snapshot.active.is_empty());
        assert_eq!(
            snapshot.recent.first().and_then(|row| row.error.as_deref()),
            Some("interrupted")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn openai_chat_cancel_returns_499_and_settles_the_meter() {
        let dir =
            std::env::temp_dir().join(format!("flashcat-gateway-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths = crate::paths::Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        };
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let upstream = tokio::spawn(async move {
            if let Ok((socket, _)) = listener.accept().await {
                // Hold the connection open without sending response headers so
                // the proxy stays in the waiting-for-upstream phase.
                let _hold = socket;
                std::future::pending::<()>().await;
            }
        });
        let meter_store = crate::metrics::Meter::new(&paths);
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let task_meter = meter_store.clone();
        let task_http = http.clone();
        let request = tokio::spawn(async move {
            proxy_openai_chat(
                &task_http,
                &task_meter,
                "splash",
                "test-model",
                port,
                "test-client",
                true,
                json!({
                    "model": "test-model",
                    "stream": true,
                    "messages": [{"role": "user", "content": "hi"}]
                }),
            )
            .await
        });

        let mut request_id = None;
        for _ in 0..200 {
            if let Some(row) = meter_store.snapshot().active.first() {
                request_id = Some(row.id.clone());
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let request_id = request_id.expect("active request registered");
        assert!(meter_store.snapshot().active[0].cancellable);
        assert!(meter_store.cancel(&request_id));

        let response = tokio::time::timeout(Duration::from_secs(2), request)
            .await
            .expect("cancel wakes the proxy")
            .expect("proxy task");
        assert_eq!(response.status(), stopped_status());
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"]["message"], "请求已终止");

        let snapshot = meter_store.snapshot();
        assert!(snapshot.active.is_empty());
        let record = snapshot.recent.first().expect("interrupted record");
        assert_eq!(record.error.as_deref(), Some("interrupted"));
        assert_eq!(record.protocol, "openai");
        upstream.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn meter_walk_observes_tool_call_deltas_as_first_token_and_tokens() {
        let dir =
            std::env::temp_dir().join(format!("flashcat-gateway-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths = crate::paths::Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        };
        let meter_store = crate::metrics::Meter::new(&paths);
        let meter_id = meter_store.start("splash", "test-model", "openai", "test", None);
        let mut walk = MeterWalk {
            meter: meter_id.clone(),
            meter_store: meter_store.clone(),
            first_token: None,
            content_tokens: 0,
            usage: UsageWalk::default(),
            finished: false,
        };
        walk.observe(&json!({
            "choices": [{
                "delta": {
                    "tool_calls": [{
                        "index": 0,
                        "function": {"name": "read_file", "arguments": "{\"path\":\"src/main.rs\"}"}
                    }]
                }
            }]
        }));
        assert!(walk.first_token.is_some());
        assert!(walk.content_tokens > 0);
        let snap = meter_store.snapshot();
        assert_eq!(snap.active.len(), 1);
        assert!(snap.active[0].first_token_seconds.is_some());
        assert!(snap.active[0].tokens > 0);
        walk.finish(Some("tool_calls".into()), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gateway_media_meter_records_success_failure_and_drop() {
        let dir =
            std::env::temp_dir().join(format!("flashcat-gateway-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths = crate::paths::Paths {
            home: dir.clone(),
            support: dir.join("support"),
            logs: dir.join("logs"),
        };
        let meter = crate::metrics::Meter::new(&paths);

        GatewayMeterGuard::start(&meter, "mlx-serve", "image-model", "image", "api-client")
            .finish(None);
        GatewayMeterGuard::start(&meter, "mlx-serve", "video-model", "video", "api-client")
            .finish(Some("upstream failed".into()));
        {
            let _dropped =
                GatewayMeterGuard::start(&meter, "mlx-serve", "video-model", "video", "api-client");
        }

        let snap = meter.snapshot();
        assert!(snap.active.is_empty());
        assert_eq!(snap.recent.len(), 3);
        assert_eq!(snap.recent[0].protocol, "video");
        assert_eq!(snap.recent[0].error.as_deref(), Some("interrupted"));
        assert_eq!(snap.recent[1].protocol, "video");
        assert_eq!(snap.recent[1].error.as_deref(), Some("upstream failed"));
        assert_eq!(snap.recent[2].protocol, "image");
        assert_eq!(snap.recent[2].client, "api-client");
        assert_eq!(snap.recent[2].model, "image-model");
        assert!(snap.recent[2].error.is_none());
        assert_eq!(
            snap.usage
                .days
                .values()
                .map(|day| day.requests)
                .sum::<u64>(),
            1
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn client_label_prefers_non_empty_user_agent() {
        let mut headers = HeaderMap::new();
        assert_eq!(client_label(&headers, "gateway"), "gateway");
        headers.insert(header::USER_AGENT, "  test-client  ".parse().unwrap());
        assert_eq!(client_label(&headers, "gateway"), "test-client");
    }

    #[test]
    fn openai_entries_show_alias_as_display_name_and_keep_canonical_id() {
        let row = ModelEntry {
            id: "owner/repo--build-q4".into(),
            engine: "splash".into(),
            capabilities: vec!["chat".into()],
            loaded: false,
            active: true,
            alias: Some("short-q4".into()),
        };
        let entry = openai_model_entry(&row);
        assert_eq!(entry["id"], "owner/repo--build-q4");
        assert_eq!(entry["display_name"], "short-q4");
        assert_eq!(entry["name"], "short-q4");
        assert_eq!(entry["mimi"]["alias"], "short-q4");
        let plain = ModelEntry { alias: None, ..row };
        let plain_entry = openai_model_entry(&plain);
        assert_eq!(plain_entry["id"], "owner/repo--build-q4");
        assert!(plain_entry.get("display_name").is_none());
        assert!(plain_entry.get("name").is_none());
    }

    #[test]
    fn catalog_lookup_accepts_namespaced_and_flat_model_ids() {
        let rows = vec![crate::models::ModelRow {
            id: "ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-IQ3_S".into(),
            engine: "splash".into(),
            name: "Qwen4".into(),
            path: String::new(),
            bytes: 0,
            modified: 0.0,
            quantization: None,
            family: None,
            capabilities: vec!["chat".into()],
            shared: false,
        }];
        let no_aliases = BTreeMap::new();
        assert_eq!(
            find_catalog_model(
                &rows,
                "ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-IQ3_S",
                &no_aliases
            )
            .map(|row| row.id.as_str()),
            Some("ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-IQ3_S")
        );
        assert_eq!(
            find_catalog_model(
                &rows,
                "ISTA-DASLab--Qwen4-35B-A3B-GSQ-RCO-IQ3_S",
                &no_aliases
            )
            .map(|row| row.id.as_str()),
            Some("ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-IQ3_S")
        );
        assert!(find_catalog_model(&rows, "missing/model", &no_aliases).is_none());
    }

    #[test]
    fn catalog_lookup_resolves_model_aliases() {
        let row = |id: &str| crate::models::ModelRow {
            id: id.into(),
            engine: "splash".into(),
            name: "Qwen4".into(),
            path: String::new(),
            bytes: 0,
            modified: 0.0,
            quantization: None,
            family: None,
            capabilities: vec!["chat".into()],
            shared: false,
        };
        let rows = vec![row("owner/long-model-name"), row("qwen4")];
        let mut aliases = BTreeMap::new();
        aliases.insert(
            "qwen4-alias".to_string(),
            "owner/long-model-name".to_string(),
        );
        assert_eq!(
            find_catalog_model(&rows, "qwen4-alias", &aliases).map(|row| row.id.as_str()),
            Some("owner/long-model-name")
        );
        // Matching is case-insensitive, like ids.
        assert!(find_catalog_model(&rows, "  Qwen4-Alias ", &aliases).is_some());
        // An alias key that collides with a real model id: the id wins, so the
        // aliased model does not shadow the one actually named.
        aliases.insert("qwen4".to_string(), "owner/long-model-name".to_string());
        assert_eq!(
            find_catalog_model(&rows, "qwen4", &aliases).map(|row| row.id.as_str()),
            Some("qwen4")
        );
        // The aliased model must be served by this endpoint's rows: an alias
        // pointing outside the list does not resolve.
        assert!(find_catalog_model(&rows[1..], "qwen4-alias", &aliases).is_none());
        assert!(find_catalog_model(&rows, "unknown", &aliases).is_none());
    }

    #[test]
    fn alias_lookup_normalizes_and_breaks_ties_deterministically() {
        let mut stored = BTreeMap::new();
        stored.insert("zzz-model".to_string(), "  Alias-One ".to_string());
        stored.insert("aaa-model".to_string(), "ALIAS-ONE".to_string());
        stored.insert("mid-model".to_string(), "   ".to_string());
        let lookup = alias_lookup_from(stored);
        // Trimmed and lowercased; blank aliases dropped.
        assert_eq!(lookup.len(), 1);
        // Two models holding one alias in a hand-edited config: the
        // alphabetically first model id wins, never the map's order.
        assert_eq!(
            lookup.get("alias-one").map(String::as_str),
            Some("aaa-model")
        );
    }

    #[test]
    fn exposure_filter_defaults_to_all_and_keeps_only_allowlisted_rows() {
        let rows: Vec<crate::models::ModelRow> = ["a", "b", "c"]
            .into_iter()
            .map(|id| crate::models::ModelRow {
                id: id.into(),
                engine: "splash".into(),
                name: id.into(),
                path: String::new(),
                bytes: 0,
                modified: 0.0,
                quantization: None,
                family: None,
                capabilities: vec!["chat".into()],
                shared: false,
            })
            .collect();
        let all = filter_exposed(&rows, &None);
        assert_eq!(
            all.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
            vec!["a", "b", "c"]
        );
        let mut only_b = BTreeSet::new();
        only_b.insert("b".to_string());
        let filtered = filter_exposed(&rows, &Some(only_b));
        assert_eq!(
            filtered
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            vec!["b"]
        );
        assert!(filter_exposed(&rows, &Some(BTreeSet::new())).is_empty());
        assert!(model_exposed(&None, "missing"));
        assert!(!model_exposed(&Some(BTreeSet::new()), "a"));
    }

    #[test]
    fn alias_target_matches_case_insensitively_and_trims() {
        let mut aliases = BTreeMap::new();
        aliases.insert("qwen4".to_string(), "owner/long-model".to_string());
        assert_eq!(alias_target(&aliases, "  QWEN4 "), Some("owner/long-model"));
        assert_eq!(alias_target(&aliases, "other"), None);
        assert_eq!(alias_target(&aliases, "   "), None);
    }
}
