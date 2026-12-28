// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! 内置「应用技能」：让应用内模型知道自己在哪个应用里运行，并通过
//! `app_control` 工具诊断和调节 MIMI 自身。
//!
//! 设计复刻 `images` / `tts` 的模式：给 `tool-use` 引擎一份 JSON Schema，
//! 给文本协议引擎一份目录块，分发器复用应用已经在采集的状态（runtime
//! 视图、LogStore、引擎配置、请求计量）。写入分两档：档 1 采样参数直接
//! 生效；档 2 contextWindow、切换模型等结构性修改经前端确认窗，用户允许
//! 后才执行；模型删改仍留在 UI，工具面不开放。

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

use crate::engine::descriptor::EngineDescriptor;
use crate::logs::{now_seconds, LogLine};
use crate::metrics::RequestRecord;
use crate::models::ModelRow;
use crate::state::AppState;

pub const TOOL_NAME: &str = "app_control";

const APP_DISPLAY_NAME: &str = "MIMI（咪咪）";

/// 一次 `engine_logs` 结果的字符上限：引擎日志很吵，不能整段灌进上下文；
/// 超限时保留最新的片段。
const MAX_LOG_OUTPUT_CHARS: usize = 8000;

/// `metrics` 展示的近期请求条数。
const RECENT_REQUESTS_SHOWN: usize = 10;

/// 内存趋势判定的涨跌阈值（字节）。低于它视为平稳——空闲时的正常抖动
/// 不应该被报成泄漏。
const PROBE_TREND_THRESHOLD_BYTES: i64 = 50_000_000;

// ---------------------------------------------------------------- 身份感知

/// 系统提示块：宿主应用的身份。没有它，本地模型对「我运行在什么应用
/// 里」零知识，用户问起来只能凭空编。
pub fn identity_context(descriptor: &EngineDescriptor, model: &str) -> String {
    let os = match std::env::consts::OS {
        "macos" => "macOS",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        other => other,
    };
    format!(
        "【运行环境】你运行在本地 AI 桌面应用「{APP_DISPLAY_NAME}」v{}（{os} {arch}）里，是用户电脑上的本机应用，不是网页也不是云端服务。本次对话使用引擎「{}」（{}），模型「{model}」。用户问「你是什么应用」「你在哪里运行」时依据这段信息回答；你也可以用 app_control 工具查看应用自身的状态、日志与配置。",
        env!("CARGO_PKG_VERSION"),
        descriptor.display_name,
        descriptor.id,
    )
}

// ---------------------------------------------------------------- 工具定义

/// 给 `tool-use` 引擎的函数 Schema。应用控制不依赖任何已安装模型，所以
/// 无条件对所有引擎开放。
pub fn tool_definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": TOOL_NAME,
            "description": "诊断和调节你正在运行的 MIMI 应用本身：查看引擎内存、上下文、日志、请求指标，观察内存趋势，调整采样参数。用户询问应用自身状态、报错、内存、配置，或请你排查、调节应用设置时调用；普通聊天、写作、代码不要调用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["engine_status", "engine_logs", "engine_info", "metrics", "memory_probe", "list_models", "set_param", "set_model_setting", "use_model", "reload_engine", "set_system_prompt", "set_auto_start"],
                        "description": "只读：engine_status（引擎运行状态）、engine_logs（日志，可按关键字过滤）、engine_info（引擎版本、能力、调优项、模型设置与启动参数）、metrics（近期请求与用量）、memory_probe（内存采样趋势）、list_models（当前引擎已安装的模型清单与准确 ID——use_model 前先查它）。档 1：set_param（全局采样参数与输入框旁的思考等级/模式，立即生效）。档 2（会弹确认窗请用户决定，用户允许后才执行）：set_model_setting（contextWindow 等模型级设置，重启引擎后生效）、use_model（切换当前引擎的模型）、reload_engine（重启引擎）、set_system_prompt（全局系统提示）、set_auto_start（登录时自动启动引擎）。"
                    },
                    "lines": {"type": "integer", "description": "engine_logs：读取的行数，默认 200，最大 1000。"},
                    "grep": {"type": "string", "description": "engine_logs：大小写不敏感的子串过滤。"},
                    "source": {"type": "string", "description": "engine_logs：日志来源，默认当前引擎；也可选 app、gateway、control。"},
                    "model": {"type": "string", "description": "engine_info/use_model/set_model_setting：目标模型；engine_info 与 set_model_setting 默认当前对话模型，use_model 必须显式指定且须已安装在当前引擎。"},
                    "samples": {"type": "integer", "description": "memory_probe：采样次数，2~6，默认 5。"},
                    "intervalSeconds": {"type": "number", "description": "memory_probe：采样间隔秒数，1~5，默认 3。"},
                    "temperature": {"type": "number", "description": "set_param：采样温度，0~2。"},
                    "topP": {"type": "number", "description": "set_param：Top P，0.01~1。"},
                    "topK": {"type": "integer", "description": "set_param：Top K，0~1000。"},
                    "minP": {"type": "number", "description": "set_param：Min P，0~1。"},
                    "presencePenalty": {"type": "number", "description": "set_param：存在惩罚，-2~2。"},
                    "repetitionPenalty": {"type": "number", "description": "set_param：重复惩罚，0.1~2。"},
                    "maxTokens": {"type": "integer", "description": "set_param：最大生成 token 数，0 表示不限制；set_model_setting：模型级最大输出，0~1048576，可传 null 清除。"},
                    "thinkingMode": {"type": "string", "enum": ["on", "off"], "description": "set_param：思考模式，即输入框旁的思考模式开关（全局设置）。"},
                    "reasoningEffort": {"type": "string", "enum": ["low", "medium", "high", "xhigh"], "description": "set_param：全局思考等级，即输入框旁的思考等级选择器（界面跟随，从下一次请求生效）；set_model_setting：模型级默认推理强度（请求未指定强度时才用；MTPLX 另接受 auto），可传 null 清除。"},
                    "contextWindow": {"type": "integer", "description": "set_model_setting：上下文窗口，1024~2000000；传 null 清除并跟随模型默认。"},
                    "thinkingBudget": {"type": "integer", "description": "set_model_setting：思考预算（思考 token 上限），0~1048576；传 null 清除。"},
                    "value": {"type": "string", "description": "set_system_prompt：新的系统提示内容；空字符串表示清除。"},
                    "enabled": {"type": "boolean", "description": "set_auto_start：登录时是否自动启动引擎。"}
                },
                "required": ["action"]
            }
        }
    })
}

/// 系统提示块：给所有引擎的能力目录。原生引擎另有上面的 Schema，但目录
/// 行才是「这个能力存在」的告知；没有 `tool-use` 的引擎还依赖它写出
/// tool 调用的文本块。
pub fn guidance(native: bool) -> String {
    let mut lines = vec![
        "你拥有 app_control 工具，可以诊断和调节你正在运行的 MIMI 应用本身。用户询问应用状态、报错、内存、配置，或请你排查、调节应用设置时调用它；普通聊天、写作、代码不要调用。".to_string(),
        "排查类问题（如「内存为什么一直上涨」）先取数再下结论：engine_status 看当前内存与驻留模型 → engine_logs 带 grep 过滤关键词（如 memory、load、unload、error）→ engine_info 看上下文长度、调优项与启动参数 → memory_probe 观察几十秒内的内存趋势。结论必须引用读到的具体数字与日志行，不要凭空推测。".to_string(),
        "动作：engine_status（引擎运行状态）；engine_logs（读日志，参数 lines 默认 200、grep 关键字、source 默认当前引擎，可选 app/gateway/control）；engine_info（引擎版本、能力、调优项、模型设置与实际启动参数，参数 model 可看别的模型）；metrics（近期请求历史与用量）；memory_probe（多次采样引擎内存，默认 5 次、间隔 3 秒，约需 15 秒）；list_models（当前引擎已安装的模型清单：准确 ID、量化、大小、能力、是否驻留——use_model 前先查它拿准确 ID，不要按命名规律猜）；set_param（直接修改采样参数 temperature/topP/topK/minP/presencePenalty/repetitionPenalty/maxTokens/thinkingMode/reasoningEffort，立即生效，越界值会被拒绝）。其中 reasoningEffort/thinkingMode 就是输入框旁的思考等级与思考模式选择器（全局设置，界面会跟着变，从下一次请求生效），不是模型级设置。".to_string(),
        "档 2 动作会先弹出确认窗请用户决定：set_model_setting（模型级设置：contextWindow、maxTokens、thinkingBudget、模型级默认推理强度 reasoningEffort——注意它与 set_param 的全局思考等级不是一回事）、use_model（切换当前引擎的模型，必须已安装在当前引擎）、reload_engine（重启引擎）、set_system_prompt（全局系统提示）、set_auto_start（登录时自动启动引擎）。用户点「允许」后才执行；被拒绝时工具会返回「用户拒绝」，不要重试同一变更，向用户说明情况即可。set_model_setting 重启引擎后生效；use_model 与 reload_engine 可能打断当前对话的下一个请求，确认窗里会有提示。".to_string(),
        "删除模型、移除引擎 pack、退出应用仍然不在工具范围内——请引导用户在应用界面里操作。".to_string(),
    ];
    if !native {
        lines.push(
            "调用格式：```tool\n{\"name\":\"app_control\",\"arguments\":{\"action\":\"engine_status\"}}\n```"
                .to_string(),
        );
    }
    lines.join("\n")
}

// ---------------------------------------------------------------- 分发

#[allow(clippy::too_many_arguments)]
pub async fn run_tool(
    state: &Arc<AppState>,
    engine: &str,
    model: &str,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    match action {
        "engine_status" => Ok(engine_status(state, engine)),
        "engine_logs" => engine_logs(state, engine, args),
        "engine_info" => Ok(engine_info(state, engine, model, args)),
        "metrics" => Ok(metrics_text(state)),
        "memory_probe" => memory_probe(state, engine, args, cancel).await,
        "list_models" => Ok(list_models(state, engine)),
        "set_param" => set_param(state, voice_replies, args),
        "set_model_setting" => {
            set_model_setting(state, engine, model, thread_id, turn_id, voice_replies, args, cancel)
                .await
        }
        "use_model" => {
            use_model(state, engine, thread_id, turn_id, voice_replies, args, cancel).await
        }
        "reload_engine" => reload_engine(state, engine, thread_id, turn_id, voice_replies, cancel).await,
        "set_system_prompt" => {
            set_system_prompt(state, thread_id, turn_id, voice_replies, args, cancel).await
        }
        "set_auto_start" => {
            set_auto_start(state, thread_id, turn_id, voice_replies, args, cancel).await
        }
        other => Err(format!(
            "未知动作：{other}。可用：engine_status、engine_logs、engine_info、metrics、memory_probe、list_models、set_param、set_model_setting、use_model、reload_engine、set_system_prompt、set_auto_start。"
        )),
    }
}

// ---------------------------------------------------------------- 只读动作

/// 引擎运行状态：内存、上下文、驻留模型、请求数，外加图像/语音两个后台
/// 助手工（它们各自占一份独立内存，是「内存上涨」最常见的嫌疑）与系统
/// 内存总览。数据全部来自 runtime 已有的视图，不新采集。
fn engine_status(state: &AppState, engine: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    let view = state.runtime.view(engine);
    match view.as_ref().filter(|view| view.is_running()) {
        Some(view) => {
            let mut parts = vec![format!("状态 {}", view.state)];
            if let Some(phase) = view.phase.as_deref() {
                parts.push(format!("阶段 {phase}"));
            }
            if let Some(pid) = view.pid {
                parts.push(format!("pid {pid}"));
            }
            if let Some(port) = view.port {
                parts.push(format!("端口 {port}"));
            }
            if let Some(started) = view.started_at {
                parts.push(format!(
                    "已运行 {:.0} 秒",
                    (now_seconds() - started).max(0.0)
                ));
            }
            parts.push(if view.loaded_models.is_empty() {
                "未加载模型".to_string()
            } else {
                format!("驻留模型 {}", view.loaded_models.join("、"))
            });
            if let Some(tps) = view.avg_decode_tps {
                parts.push(format!("decode {tps:.1} tok/s"));
            }
            if let Some(active) = view.active_requests {
                parts.push(format!("{active} 个请求进行中"));
            }
            if let Some(waiting) = view.waiting_requests {
                parts.push(format!("{waiting} 个等待"));
            }
            lines.push(format!("引擎 {engine}：{}", parts.join("，")));
            match view.memory_bytes {
                Some(memory) => {
                    let mut line = format!("引擎内存：{}", human_bytes(memory));
                    if let Some(peak) = view.peak_memory_bytes {
                        line.push_str(&format!("（峰值 {}）", human_bytes(peak)));
                    }
                    if let Some(unified) = view.unified_memory_bytes {
                        line.push_str(&format!("；设备统一内存 {}", human_bytes(unified)));
                    }
                    lines.push(line);
                }
                None => lines.push("引擎没有上报内存数值。".to_string()),
            }
            let mut context: Vec<String> = Vec::new();
            if let Some(window) = view.context_window {
                context.push(format!("窗口 {window}"));
            }
            if let Some(tokens) = view.context_tokens {
                context.push(format!("当前占用 {tokens} tokens"));
            }
            if !context.is_empty() {
                lines.push(format!("上下文：{}", context.join("，")));
            }
            if let Some(hit) = view.cache_hit_rate {
                lines.push(format!("缓存命中率：{:.0}%", hit * 100.0));
            }
        }
        None => {
            let mut line = format!(
                "引擎 {engine} 没有在运行（状态：{}）",
                view.as_ref()
                    .map(|view| view.state.as_str())
                    .unwrap_or("未启动")
            );
            if let Some(error) = view.as_ref().and_then(|view| view.error.as_deref()) {
                line.push_str(&format!("，错误：{error}"));
            }
            lines.push(line);
        }
    }
    for (label, slot) in [
        ("图像助手", crate::engine::runtime::auxiliary_slot(engine)),
        ("语音助手", crate::engine::runtime::tts_slot(engine)),
    ] {
        if let Some(aux) = state.runtime.view(&slot).filter(|view| view.is_running()) {
            lines.push(format!(
                "{label}：内存 {}，驻留模型 {}",
                aux.memory_bytes
                    .map(human_bytes)
                    .unwrap_or_else(|| "未上报".to_string()),
                if aux.loaded_models.is_empty() {
                    "无".to_string()
                } else {
                    aux.loaded_models.join("、")
                }
            ));
        }
    }
    let system = crate::models::system_memory_usage();
    lines.push(format!(
        "系统内存：已用 {} / 共 {}",
        human_bytes(system.used_bytes),
        human_bytes(system.total_bytes)
    ));
    lines.join("\n")
}

/// 日志来源白名单：当前引擎加 LogStore 会落盘的三个应用级来源。
/// `set_param` 的审计记录走 `app`，模型靠这里读回。
fn resolve_log_source(requested: Option<&str>, engine: &str) -> Result<String, String> {
    match requested {
        Some(source) if source == engine || matches!(source, "app" | "gateway" | "control") => {
            Ok(source.to_string())
        }
        Some(source) => Err(format!(
            "未知的日志来源：{source}。可用：{engine}（当前引擎）、app、gateway、control。"
        )),
        None => Ok(engine.to_string()),
    }
}

/// 读日志：默认当前引擎，按关键字过滤，只保留最新片段。数据来自
/// LogStore 的内存环形队列（与日志页、`/v1/logs` 同源）。
fn engine_logs(state: &AppState, engine: &str, args: &Value) -> Result<String, String> {
    let requested = args
        .get("source")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|source| !source.is_empty());
    let source = resolve_log_source(requested, engine)?;
    let limit = args
        .get("lines")
        .and_then(Value::as_u64)
        .map(|lines| (lines as usize).clamp(1, 1000))
        .unwrap_or(200);
    let grep = args
        .get("grep")
        .and_then(Value::as_str)
        .map(str::to_lowercase)
        .filter(|grep| !grep.is_empty());
    let store = state.logs.read();
    let matched = store
        .lines
        .iter()
        .rev()
        .filter(|line| line.source == source)
        .filter(|line| {
            grep.as_deref()
                .is_none_or(|needle| line.text.to_lowercase().contains(needle))
        })
        .take(limit);
    let (text, truncated) = render_logs(matched, MAX_LOG_OUTPUT_CHARS);
    if text.is_empty() {
        return Ok(match grep {
            Some(grep) => format!("没有匹配「{grep}」的 {source} 日志。"),
            None => format!("没有 {source} 日志。"),
        });
    }
    if truncated {
        Ok(format!("（日志较长，只保留最新部分）\n{text}"))
    } else {
        Ok(text)
    }
}

/// 引擎档案：描述符、已装版本、调优项、某个模型的设置与实际启动参数。
/// 排查「上下文太长导致内存大」这类问题靠它把配置读出来。
fn engine_info(state: &AppState, engine: &str, model: &str, args: &Value) -> String {
    let target = target_model(args, model);
    let descriptor = crate::engine::descriptor::descriptor(engine);
    let mut lines = vec![
        format!("引擎：{}（{}）", descriptor.display_name, descriptor.id),
        format!(
            "适配器：{:?}，默认端口 {}，切换模式 {:?}",
            descriptor.adapter, descriptor.default_port, descriptor.switch_mode
        ),
        format!("能力：{}", descriptor.capabilities.join("、")),
    ];
    {
        let packs = state.packs.read();
        let installed = packs.latest(engine).map(|pack| pack.version.clone());
        let versions: Vec<String> = packs
            .by_engine
            .get(engine)
            .map(|packs| packs.iter().map(|pack| pack.version.clone()).collect())
            .unwrap_or_default();
        lines.push(format!(
            "已装版本：{}（全部：{}）",
            installed.unwrap_or_else(|| "未安装".to_string()),
            if versions.is_empty() {
                "无".to_string()
            } else {
                versions.join("、")
            }
        ));
    }
    let entry = state.config.read().config(engine);
    lines.push(format!(
        "最近模型：{}，自动启动：{}",
        entry.last_model.unwrap_or_else(|| "无".to_string()),
        if entry.auto_start { "是" } else { "否" }
    ));
    let tuning = state.config.read().tuning(engine);
    if let Ok(value) = serde_json::to_value(&tuning) {
        let entries: Vec<String> = value
            .as_object()
            .map(|object| {
                object
                    .iter()
                    .filter(|(_, value)| !value.is_null())
                    .map(|(key, value)| format!("{key}: {value}"))
                    .collect()
            })
            .unwrap_or_default();
        if !entries.is_empty() {
            lines.push(format!("调优项：{}", entries.join("，")));
        }
    }
    if engine == "omlx" {
        lines.push(
            "oMLX 的模型设置由 oMLX 自己的 API 管理，不在 engines.json 里；下表不一定反映 oMLX 的实际设置。"
                .to_string(),
        );
    }
    let stored = entry
        .model_settings
        .as_ref()
        .map(|map| crate::engine::model_settings::read(map, &target))
        .unwrap_or_else(|| json!({}));
    for view in crate::engine::model_settings::views(engine, &stored) {
        let value = match &view.value {
            Value::Null => "跟随模型默认".to_string(),
            value => value.to_string(),
        };
        lines.push(format!(
            "模型设置 {} = {}（{}）",
            view.key,
            value,
            view.flag.unwrap_or("无对应启动参数")
        ));
    }
    let arguments = crate::engine::model_settings::arguments(engine, &stored);
    if !arguments.is_empty() {
        lines.push(format!("实际启动参数：{}", arguments.join(" ")));
    }
    lines.join("\n")
}

/// 请求计量：近期请求、进行中请求与用量汇总。全部来自 Meter 已有快照。
fn metrics_text(state: &AppState) -> String {
    let snapshot = state.meter.snapshot();
    let mut lines: Vec<String> = Vec::new();
    if snapshot.recent.is_empty() {
        lines.push("没有近期请求记录。".to_string());
    } else {
        lines.push("近期请求：".to_string());
        lines.push(format_recent_requests(
            &snapshot.recent,
            RECENT_REQUESTS_SHOWN,
        ));
    }
    if !snapshot.active.is_empty() {
        lines.push("进行中：".to_string());
        for active in &snapshot.active {
            lines.push(format!(
                "  {} · {} tokens · {:.0}s · {}",
                active.model,
                active.tokens,
                active.elapsed,
                active.engine_phase.as_deref().unwrap_or("decoding")
            ));
        }
    }
    if let Some((day, usage)) = snapshot.usage.days.iter().next_back() {
        lines.push(format!(
            "{day} 用量：{} 次请求，{} 提示 tokens，{} 生成 tokens",
            usage.requests, usage.prompt_tokens, usage.completion_tokens
        ));
    }
    lines.join("\n")
}

/// 近期请求行。`Meter` 是 push_front（`recent[0]` 最新），所以取最新
/// `limit` 条再反序成时间顺序展示。
fn format_recent_requests(recent: &[RequestRecord], limit: usize) -> String {
    let mut lines: Vec<String> = Vec::new();
    for record in recent.iter().take(limit).rev() {
        let outcome = match record.error.as_deref() {
            Some(error) => format!("失败：{error}"),
            None => format!("完成（{}）", record.finish_reason.as_deref().unwrap_or("?")),
        };
        lines.push(format!(
            "  {} · {} · {}：提示 {} / 生成 {} tokens · {:.1}s · {}",
            local_time(record.at),
            record.engine,
            record.model,
            record.prompt_tokens,
            record.completion_tokens,
            record.duration_ms / 1000.0,
            outcome
        ));
    }
    lines.join("\n")
}

/// 已安装模型清单的显示上限：清单是文本行，几十个模型足够一次对话用。
const LIST_MODELS_LIMIT: usize = 50;

/// 已安装模型清单。use_model 需要准确的模型 ID——按当前模型的命名规律猜
/// 容易错（真实会话里模型猜 IQ3_S 版本的 ID 猜错，被告知「未安装」，而
/// 模型其实就在机器上）。标注是否驻留，让模型分清「已加载」与「装了没
/// 加载」；能力标注让模型知道哪些是图像/语音模型、不能当对话模型切。
fn list_models(state: &AppState, engine: &str) -> String {
    let layout = crate::models::pack_layout(&state.paths, engine);
    let installed = crate::models::installed_models(&state.paths, engine, layout);
    let resident: Vec<String> = state
        .runtime
        .view(engine)
        .map(|view| view.loaded_models)
        .unwrap_or_default();
    let mut lines = vec![format!("引擎 {engine} 已安装 {} 个模型：", installed.len())];
    for row in installed.iter().take(LIST_MODELS_LIMIT) {
        lines.push(format_model_line(
            row,
            resident.iter().any(|model| model == &row.id),
        ));
    }
    if installed.len() > LIST_MODELS_LIMIT {
        lines.push(format!(
            "……共 {} 个，只显示前 {} 个",
            installed.len(),
            LIST_MODELS_LIMIT
        ));
    }
    lines.push(
        "use_model 只能切换到本引擎的对话模型；能力含 image/speech/audio 的是图像/语音模型，不能作为对话模型切换。"
            .to_string(),
    );
    lines.join("\n")
}

/// 清单一行：ID、量化、大小、能力、是否驻留。
fn format_model_line(row: &ModelRow, resident: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(quantization) = row.quantization.as_deref().filter(|q| !q.is_empty()) {
        parts.push(quantization.to_string());
    }
    parts.push(human_bytes(row.bytes));
    if !row.capabilities.is_empty() {
        parts.push(format!("能力：{}", row.capabilities.join("、")));
    }
    if resident {
        parts.push("已驻留".to_string());
    }
    format!("  {}（{}）", row.id, parts.join("，"))
}

/// 内存探针：按间隔多次读取引擎内存，给出涨跌趋势。这是唯一需要现算的
/// 数据——runtime 视图只有当前值与峰值，没有历史。采样期间尊重取消。
async fn memory_probe(
    state: &Arc<AppState>,
    engine: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    let samples = args
        .get("samples")
        .and_then(Value::as_u64)
        .map(|samples| (samples as usize).clamp(2, 6))
        .unwrap_or(5);
    let interval = args
        .get("intervalSeconds")
        .and_then(Value::as_f64)
        .map(|interval| interval.clamp(1.0, 5.0))
        .unwrap_or(3.0);
    let started = now_seconds();
    let mut series: Vec<(f64, Option<u64>)> = Vec::with_capacity(samples);
    for index in 0..samples {
        if index > 0 {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs_f64(interval)) => {}
                _ = cancel.cancelled() => return Err("采样已取消".to_string()),
            }
        }
        let memory = state
            .runtime
            .view(engine)
            .and_then(|view| view.memory_bytes);
        series.push((now_seconds() - started, memory));
    }
    Ok(format_probe(&series))
}

fn format_probe(series: &[(f64, Option<u64>)]) -> String {
    let readings: Vec<(f64, u64)> = series
        .iter()
        .filter_map(|(at, memory)| memory.map(|memory| (*at, memory)))
        .collect();
    if readings.is_empty() {
        return "引擎没有上报内存数值，无法观察趋势。请先用 engine_status 确认引擎在运行。"
            .to_string();
    }
    let mut lines = vec!["内存采样：".to_string()];
    for (at, memory) in &readings {
        lines.push(format!("  t+{at:.0}s：{}", human_bytes(*memory)));
    }
    let first = readings.first().map(|(_, memory)| *memory).unwrap_or(0);
    let last = readings.last().map(|(_, memory)| *memory).unwrap_or(0);
    let peak = readings
        .iter()
        .map(|(_, memory)| *memory)
        .max()
        .unwrap_or(last);
    let delta = last as i64 - first as i64;
    let trend = if delta > PROBE_TREND_THRESHOLD_BYTES {
        "上涨"
    } else if delta < -PROBE_TREND_THRESHOLD_BYTES {
        "下降"
    } else {
        "基本平稳"
    };
    let sign = if delta >= 0 { "+" } else { "-" };
    lines.push(format!(
        "{} → {}（{trend}，变化 {sign}{}），峰值 {}。若仍在上涨，请结合 engine_logs 与 engine_info 检查是否有新模型被加载、上下文是否增长、或助手进程常驻。",
        human_bytes(first),
        human_bytes(last),
        human_bytes(delta.unsigned_abs()),
        human_bytes(peak),
    ));
    lines.join("\n")
}

// ---------------------------------------------------------------- 档 1 写入

#[derive(Debug, Default, PartialEq)]
struct ParamPatch {
    temperature: Option<f64>,
    top_p: Option<f64>,
    top_k: Option<i64>,
    min_p: Option<f64>,
    presence_penalty: Option<f64>,
    repetition_penalty: Option<f64>,
    max_tokens: Option<i64>,
    thinking_mode: Option<String>,
    reasoning_effort: Option<String>,
}

/// 解析并校验 set_param 参数。越界在这里拒绝并把原因还给模型，而不是
/// 静默钳制——模型需要知道它越界了。值域以 `Settings::clamp` 为准
/// （maxTokens 另加 1048576 的工具侧上限）。
///
/// 显式 null 视为「未提供」：native schema 会列出全部可选参数，部分模型
/// 对不改的项发 null。字段存在但类型不对是硬错误——静默忽略会让模型
/// 以为改动生效了。
fn parse_set_param(args: &Value) -> Result<ParamPatch, String> {
    let Some(object) = args.as_object() else {
        return Err("set_param 的参数必须是对象".to_string());
    };
    let patch = ParamPatch {
        temperature: optional_number(object, "temperature", 0.0, 2.0)?,
        top_p: optional_number(object, "topP", 0.01, 1.0)?,
        top_k: optional_integer(object, "topK", 0, 1000)?,
        min_p: optional_number(object, "minP", 0.0, 1.0)?,
        presence_penalty: optional_number(object, "presencePenalty", -2.0, 2.0)?,
        repetition_penalty: optional_number(object, "repetitionPenalty", 0.1, 2.0)?,
        max_tokens: optional_integer(object, "maxTokens", 0, 1_048_576)?,
        thinking_mode: optional_choice(object, "thinkingMode", &["on", "off"], "on 或 off")?,
        reasoning_effort: optional_choice(
            object,
            "reasoningEffort",
            &["low", "medium", "high", "xhigh"],
            "low / medium / high / xhigh",
        )?,
    };
    if patch == ParamPatch::default() {
        return Err(
            "set_param 至少要带一个参数：temperature、topP、topK、minP、presencePenalty、repetitionPenalty、maxTokens、thinkingMode、reasoningEffort。"
                .to_string(),
        );
    }
    Ok(patch)
}

fn optional_number(
    object: &Map<String, Value>,
    key: &str,
    min: f64,
    max: f64,
) -> Result<Option<f64>, String> {
    match object.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => {
            let parsed = value
                .as_f64()
                .ok_or_else(|| format!("{key} 必须是数字，实际是 {}", json_type(value)))?;
            if parsed < min || parsed > max {
                return Err(format!("{key} 超出范围（{min}~{max}）"));
            }
            Ok(Some(parsed))
        }
    }
}

fn optional_integer(
    object: &Map<String, Value>,
    key: &str,
    min: i64,
    max: i64,
) -> Result<Option<i64>, String> {
    match object.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => {
            let parsed = value
                .as_i64()
                .ok_or_else(|| format!("{key} 必须是整数，实际是 {}", json_type(value)))?;
            if parsed < min || parsed > max {
                return Err(format!("{key} 超出范围（{min}~{max}）"));
            }
            Ok(Some(parsed))
        }
    }
}

fn optional_choice(
    object: &Map<String, Value>,
    key: &str,
    allowed: &[&str],
    display: &str,
) -> Result<Option<String>, String> {
    match object.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) if allowed.contains(&value.as_str()) => Ok(Some(value.clone())),
        Some(Value::String(_)) => Err(format!("{key} 只能是 {display}")),
        Some(value) => Err(format!("{key} 必须是字符串，实际是 {}", json_type(value))),
    }
}

fn json_type(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

/// 档 1 写入：采样参数直接生效（`run_turn` 每轮重读设置，同轮下一轮即
/// 生效）。写入走与 `/v1/config` 相同的 `SettingsStore::update`，并记一条
/// 审计日志。语音回复模式拒绝——最终回复要合成语音，不允许顺手改配置。
fn set_param(state: &Arc<AppState>, voice_replies: bool, args: &Value) -> Result<String, String> {
    if voice_replies {
        return Err("本对话已开启语音回复，不能修改设置。请把建议写进最终回答。".to_string());
    }
    let patch = parse_set_param(args)?;
    let mut store = state.settings.write();
    let mut next = store.value.clone();
    let mut changes: Vec<String> = Vec::new();
    if let Some(value) = patch.temperature {
        changes.push(format!("temperature {} → {}", next.temperature, value));
        next.temperature = value;
    }
    if let Some(value) = patch.top_p {
        changes.push(format!("topP {} → {}", next.top_p, value));
        next.top_p = value;
    }
    if let Some(value) = patch.top_k {
        changes.push(format!("topK {} → {}", next.top_k, value));
        next.top_k = value;
    }
    if let Some(value) = patch.min_p {
        changes.push(format!("minP {} → {}", next.min_p, value));
        next.min_p = value;
    }
    if let Some(value) = patch.presence_penalty {
        changes.push(format!(
            "presencePenalty {} → {}",
            next.presence_penalty, value
        ));
        next.presence_penalty = value;
    }
    if let Some(value) = patch.repetition_penalty {
        changes.push(format!(
            "repetitionPenalty {} → {}",
            next.repetition_penalty, value
        ));
        next.repetition_penalty = value;
    }
    if let Some(value) = patch.max_tokens {
        changes.push(format!("maxTokens {} → {}", next.max_tokens, value));
        next.max_tokens = value;
    }
    if let Some(value) = patch.thinking_mode {
        changes.push(format!("thinkingMode {} → {}", next.thinking_mode, value));
        next.thinking_mode = value;
    }
    if let Some(value) = patch.reasoning_effort {
        changes.push(format!(
            "reasoningEffort {} → {}",
            next.reasoning_effort, value
        ));
        next.reasoning_effort = value;
    }
    let saved = store.update(next)?;
    drop(store);
    // 前端订阅 settings://changed 刷新界面（思考等级选择器读的就是这份设置）；
    // 不发事件，工具改了设置而界面仍显示旧值，用户和模型都会以为没生效。
    state.emit("settings://changed", saved);
    // 审计走既有的 `app` 来源：会落盘 desktop.log，`engine_logs source=app`
    // 能读回（LogStore 的落盘表没有 `app_skill`，新来源只会留在内存环里）。
    state.log_line(
        "app",
        "info",
        &format!("app_control set_param：{}", changes.join("、")),
    );
    Ok(format!(
        "已修改：{}。采样参数从下一次请求开始生效。",
        changes.join("、")
    ))
}

// ---------------------------------------------------------------- 档 2 写入（确认门）

/// 等待前端「允许/拒绝」决定的确认窗注册表。每个窗持一个 oneshot 通道，
/// 前端经 `resolve_app_control_confirm` 命令回话；轮次取消或通道被丢弃时
/// 接收端得到 Err，一律按拒绝处理。
static PENDING_CONFIRMS: std::sync::LazyLock<
    std::sync::Mutex<HashMap<String, oneshot::Sender<bool>>>,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));

/// 前端对确认窗的「允许/拒绝」。id 不存在（轮次已取消或窗已被处理）时报错，
/// 前端据此把窗关掉即可。
pub fn resolve_confirm(id: &str, approved: bool) -> Result<(), String> {
    let sender = PENDING_CONFIRMS
        .lock()
        .expect("确认注册表锁中毒")
        .remove(id)
        .ok_or_else(|| "确认已过期或不存在".to_string())?;
    let _ = sender.send(approved);
    Ok(())
}

/// 模型提议的变更。前端把它渲染成确认窗，由用户决定是否放行。
struct ConfirmRequest {
    action: &'static str,
    title: String,
    summary: String,
    details: Vec<String>,
    /// 需要重启引擎或重载模型、可能打断当前对话的下一个请求；
    /// 确认窗据此显示警示。
    restart_required: bool,
}

fn confirm_event(id: &str, thread_id: &str, turn_id: &str, req: &ConfirmRequest) -> Value {
    json!({
        "confirmId": id,
        "threadId": thread_id,
        "turnId": turn_id,
        "action": req.action,
        "title": req.title,
        "summary": req.summary,
        "details": req.details,
        "restartRequired": req.restart_required,
    })
}

/// 发出确认窗并等待用户决定。轮次取消或前端消失（通道被丢弃）按拒绝处理。
async fn await_confirm(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    req: ConfirmRequest,
    cancel: &CancellationToken,
) -> Result<bool, String> {
    let id = uuid::Uuid::new_v4().simple().to_string();
    let (sender, receiver) = oneshot::channel();
    PENDING_CONFIRMS
        .lock()
        .expect("确认注册表锁中毒")
        .insert(id.clone(), sender);
    state.emit(
        "chat://tool_confirm",
        confirm_event(&id, thread_id, turn_id, &req),
    );
    let approved = tokio::select! {
        received = receiver => received.unwrap_or(false),
        _ = cancel.cancelled() => false,
    };
    PENDING_CONFIRMS
        .lock()
        .expect("确认注册表锁中毒")
        .remove(&id);
    Ok(approved)
}

/// 语音回复模式一律拒绝档 2 写入：最终回复要合成语音，不允许顺手改配置。
fn tier2_guard(voice_replies: bool) -> Result<(), String> {
    if voice_replies {
        return Err("本对话已开启语音回复，不能修改应用设置。请把建议写进最终回答。".to_string());
    }
    Ok(())
}

fn target_model(args: &Value, fallback: &str) -> String {
    args.get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .unwrap_or(fallback)
        .to_string()
}

fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let head: String = text.chars().take(max_chars).collect();
    format!("{head}…")
}

fn yes_no(value: bool) -> &'static str {
    if value {
        "是"
    } else {
        "否"
    }
}

/// 模型级设置键 → 中文标题，确认窗与审计日志共用。
const SETTING_TITLES: [(&str, &str); 4] = [
    ("contextWindow", "上下文窗口"),
    ("maxTokens", "最大输出"),
    ("reasoningEffort", "默认推理强度"),
    ("thinkingBudget", "思考预算"),
];

/// 解析并校验模型级设置补丁的通用部分：值域与类型（null = 清除该项，跟随
/// 模型默认）。引擎相关的收敛在 `validate_engine_support` 与
/// `build_omlx_patch` 里做——同一概念各引擎的 flag 与可用值不同。
fn parse_model_setting_patch(args: &Value) -> Result<Value, String> {
    let Some(object) = args.as_object() else {
        return Err("set_model_setting 的参数必须是对象".to_string());
    };
    let mut patch = Map::new();
    if let Some(value) = object.get("contextWindow") {
        patch.insert(
            "contextWindow".to_string(),
            match value {
                Value::Null => Value::Null,
                value => json!(integer_value("contextWindow", value, 1024, 2_000_000)?),
            },
        );
    }
    if let Some(value) = object.get("maxTokens") {
        patch.insert(
            "maxTokens".to_string(),
            match value {
                Value::Null => Value::Null,
                value => json!(integer_value("maxTokens", value, 0, 1_048_576)?),
            },
        );
    }
    if let Some(value) = object.get("thinkingBudget") {
        patch.insert(
            "thinkingBudget".to_string(),
            match value {
                Value::Null => Value::Null,
                value => json!(integer_value("thinkingBudget", value, 0, 1_048_576)?),
            },
        );
    }
    if let Some(value) = object.get("reasoningEffort") {
        patch.insert(
            "reasoningEffort".to_string(),
            match value {
                Value::Null => Value::Null,
                Value::String(value)
                    if matches!(value.as_str(), "auto" | "low" | "medium" | "high" | "xhigh") =>
                {
                    json!(value)
                }
                Value::String(_) => {
                    return Err(
                        "reasoningEffort 只能是 auto、low、medium、high 或 xhigh（各引擎可用值不同，以引擎为准）"
                            .to_string()
                    )
                }
                value => {
                    return Err(format!(
                        "reasoningEffort 必须是字符串，实际是 {}",
                        json_type(value)
                    ))
                }
            },
        );
    }
    if patch.is_empty() {
        return Err(
            "set_model_setting 至少要带一项：contextWindow、maxTokens、thinkingBudget、reasoningEffort（传 null 表示清除该项，跟随模型默认）。"
                .to_string(),
        );
    }
    Ok(Value::Object(patch))
}

fn integer_value(key: &str, value: &Value, min: i64, max: i64) -> Result<i64, String> {
    let parsed = value
        .as_i64()
        .ok_or_else(|| format!("{key} 必须是整数，实际是 {}", json_type(value)))?;
    if parsed < min || parsed > max {
        return Err(format!("{key} 超出范围（{min}~{max}）"));
    }
    Ok(parsed)
}

/// 引擎支持与值域校验，在确认窗之前做：别让用户确认一个注定失败的变更。
/// `flag_for` 为 None 表示引擎没有这个参数——写进去会被 `arguments()` 静默
/// 丢弃，与模型页把它灰掉是同一回事，必须报错而不是让模型以为写成功了。
/// reasoningEffort 另按引擎 parser 收敛：MTPLX 认 auto，其余只给模型页的
/// 四档；"none" 不在任何下拉或 parser 里，存进去会让引擎下次启动卡在
/// argparse。oMLX 的模型级推理设置是 enable_thinking 开关，不吃强度字符串。
fn validate_engine_support(engine: &str, patch: &Value) -> Result<(), String> {
    let Some(object) = patch.as_object() else {
        return Ok(());
    };
    for (key, value) in object {
        if key == "reasoningEffort" && engine == "omlx" {
            return Err(
                "oMLX 的模型级推理设置是 enable_thinking 开关（在模型页操作），不支持强度字符串。"
                    .to_string(),
            );
        }
        if engine != "omlx" && crate::engine::model_settings::flag_for(engine, key).is_none() {
            return Err(format!(
                "引擎 {engine} 不支持模型设置 {key}（模型页会显示为不可用），请换键或在模型页操作。"
            ));
        }
        if key == "reasoningEffort" {
            if let Value::String(effort) = value {
                let allowed: &[&str] = match engine {
                    "mtplx" => &["auto", "low", "medium", "high", "xhigh"],
                    _ => &["low", "medium", "high", "xhigh"],
                };
                if !allowed.contains(&effort.as_str()) {
                    return Err(format!(
                        "引擎 {engine} 的 reasoningEffort 只支持 {}。",
                        allowed.join("、")
                    ));
                }
            }
        }
    }
    Ok(())
}

/// 通用键 → oMLX 字段映射。oMLX 的设置 API 只认它自己的 snake_case 字段名
/// （见 docs/model-settings.md 的对照表），未知键会被它忽略——直接写通用键
/// 会静默无效，响应里还报成功。oMLX 只有 thinking_budget_enabled 打开时才
/// 读 thinking_budget_tokens，只写数字同样是静默无效，所以成对写。
fn build_omlx_patch(patch: &Value) -> Result<Value, String> {
    let Some(object) = patch.as_object() else {
        return Err("set_model_setting 的参数必须是对象".to_string());
    };
    let mut mapped = Map::new();
    for (key, value) in object {
        match key.as_str() {
            "contextWindow" => {
                mapped.insert("max_context_window".to_string(), value.clone());
            }
            "maxTokens" => {
                mapped.insert("max_tokens".to_string(), value.clone());
            }
            "thinkingBudget" => {
                mapped.insert("thinking_budget_tokens".to_string(), value.clone());
                mapped.insert(
                    "thinking_budget_enabled".to_string(),
                    json!(!value.is_null()),
                );
            }
            other => {
                return Err(format!("oMLX 不支持模型设置 {other}。"));
            }
        }
    }
    Ok(Value::Object(mapped))
}

/// 模型级设置的当前值（确认窗展示旧值用）。oMLX 的设置由它自己管理，
/// 这里读不回来。
fn current_setting_value(state: &Arc<AppState>, engine: &str, target: &str, key: &str) -> String {
    if engine == "omlx" {
        return "读不到（oMLX 自己管理）".to_string();
    }
    let stored = state
        .config
        .read()
        .config(engine)
        .model_settings
        .as_ref()
        .map(|map| crate::engine::model_settings::read(map, target))
        .unwrap_or_else(|| json!({}));
    match stored.get(key) {
        None | Some(Value::Null) => "跟随模型默认".to_string(),
        Some(value) => value.to_string(),
    }
}

fn describe_patch(patch: &Value) -> String {
    patch
        .as_object()
        .map(|object| {
            object
                .iter()
                .map(|(key, value)| {
                    let rendered = match value {
                        Value::Null => "清除".to_string(),
                        value => value.to_string(),
                    };
                    format!("{key}={rendered}")
                })
                .collect::<Vec<_>>()
                .join("、")
        })
        .unwrap_or_default()
}

/// 模型级设置（contextWindow 等）：档 2，确认后执行，重启引擎后生效。
/// oMLX 走它自己的 API；其它引擎写 engines.json。显式 null 表示「清除
/// 该项，跟随模型默认」。
#[allow(clippy::too_many_arguments)]
async fn set_model_setting(
    state: &Arc<AppState>,
    engine: &str,
    model: &str,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    tier2_guard(voice_replies)?;
    let target = target_model(args, model);
    let patch = parse_model_setting_patch(args)?;
    // 引擎支持与值域校验在确认窗之前：别让用户确认一个注定失败的变更。
    validate_engine_support(engine, &patch)?;
    let omlx_patch = if engine == "omlx" {
        Some(build_omlx_patch(&patch)?)
    } else {
        None
    };
    let changes: Vec<String> = patch
        .as_object()
        .map(|object| {
            object
                .iter()
                .map(|(key, value)| {
                    let title = SETTING_TITLES
                        .iter()
                        .find(|(name, _)| key.as_str() == *name)
                        .map(|(_, title)| *title)
                        .unwrap_or(key.as_str());
                    let old = current_setting_value(state, engine, &target, key);
                    let new = match value {
                        Value::Null => "清除（跟随模型默认）".to_string(),
                        value => value.to_string(),
                    };
                    format!("{title} {old} → {new}")
                })
                .collect()
        })
        .unwrap_or_default();
    let req = ConfirmRequest {
        action: "set_model_setting",
        title: "修改模型设置".to_string(),
        summary: format!("{engine}/{target}：{}", changes.join("；")),
        details: vec!["重启引擎后生效（Splash/MTPLX 重启引擎，MLX-Serve 重载模型）".to_string()],
        restart_required: true,
    };
    if !await_confirm(state, thread_id, turn_id, req, cancel).await? {
        state.log_line(
            "app",
            "info",
            &format!(
                "app_control set_model_setting 被拒绝（{engine}/{target}）：{}",
                describe_patch(&patch)
            ),
        );
        return Err("用户拒绝了这次变更。不要重试同一变更，可以向用户说明情况。".to_string());
    }
    if let Some(omlx_patch) = omlx_patch {
        let port = state
            .runtime
            .view(engine)
            .and_then(|view| view.port)
            .or_else(|| state.config.read().config(engine).port)
            .ok_or_else(|| "oMLX 没有在运行，无法更新它的设置。请先启动引擎。".to_string())?;
        let result = crate::engine::omlx_admin::update(state, port, &target, &omlx_patch).await?;
        state.log_line(
            "app",
            "info",
            &format!(
                "app_control set_model_setting（{engine}/{target}）：{}",
                result.summary()
            ),
        );
        return Ok(format!(
            "oMLX 模型设置已更新：{}。重启引擎后生效。",
            result.summary()
        ));
    }
    state.update_engine_config(engine, |entry| {
        let mut map = entry.model_settings.take().unwrap_or_default();
        let stored = map.get(&target).cloned().unwrap_or_else(|| json!({}));
        let mut merged = stored;
        crate::engine::model_settings::apply(&mut merged, &patch);
        if merged.is_object() && merged.as_object().is_some_and(|map| map.is_empty()) {
            map.remove(&target);
        } else {
            map.insert(target.clone(), merged);
        }
        entry.model_settings = if map.is_empty() { None } else { Some(map) };
    })?;
    state.log_line(
        "app",
        "info",
        &format!(
            "app_control set_model_setting（{engine}/{target}）：{}",
            describe_patch(&patch)
        ),
    );
    Ok("模型设置已写入。重启引擎后生效——可以调用 reload_engine 重启（会打断当前对话的下一个请求），或请用户手动重启。".to_string())
}

/// 切换当前引擎的模型：档 2，确认后执行。加载权重可能要几十秒，且可能
/// 打断当前对话的下一个请求；确认窗会警示。
async fn use_model(
    state: &Arc<AppState>,
    engine: &str,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    tier2_guard(voice_replies)?;
    let target = args
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .ok_or_else(|| "use_model 需要显式的 model 参数".to_string())?;
    let current = state
        .runtime
        .view(engine)
        .and_then(|view| view.model)
        .unwrap_or_else(|| "未知".to_string());
    if target == current {
        return Err(format!("{engine} 已经在使用模型 {target}，无需切换。"));
    }
    let layout = crate::models::pack_layout(&state.paths, engine);
    let installed = crate::models::installed_models(&state.paths, engine, layout);
    let row = installed
        .iter()
        .find(|row| row.id == target)
        .ok_or_else(|| {
            format!(
                "模型 {target} 没有安装在引擎 {engine} 上；先用 list_models 查看已安装的准确模型 ID，再切换。"
            )
        })?;
    // 图像/语音模型是辅助能力，不是对话权重：前端也不把它们放进聊天模型
    // 选择器。切过去会把扩散/TTS 权重写成前台槽的 last_model。
    if row
        .capabilities
        .iter()
        .any(|capability| matches!(capability.as_str(), "image" | "speech" | "audio"))
    {
        return Err(format!(
            "模型 {target} 是图像/语音能力模型，不能作为对话模型切换；图像与语音由对应工具自动选用。"
        ));
    }
    let req = ConfirmRequest {
        action: "use_model",
        title: "切换模型".to_string(),
        summary: format!("当前引擎 {engine}：{current} → {target}"),
        details: vec![
            "切换会加载新模型的权重，可能要几十秒".to_string(),
            "当前对话的下一个请求可能被打断".to_string(),
        ],
        restart_required: true,
    };
    if !await_confirm(state, thread_id, turn_id, req, cancel).await? {
        state.log_line(
            "app",
            "info",
            &format!("app_control use_model 被拒绝（{engine}）：{current} → {target}"),
        );
        return Err("用户拒绝了这次变更。不要重试同一变更，可以向用户说明情况。".to_string());
    }
    state.runtime.prepare_model(state, engine, target).await?;
    state.emit(
        "models://changed",
        json!({"engine": engine, "model": target}),
    );
    state.log_line(
        "app",
        "info",
        &format!("app_control use_model（{engine}）：{current} → {target}"),
    );
    Ok(format!(
        "已切换到模型 {target}。新请求会使用它；当前对话若被打断，请重新发送。"
    ))
}

/// 重启引擎：档 2，确认后执行。进行中的模型与请求都会结束。
async fn reload_engine(
    state: &Arc<AppState>,
    engine: &str,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    cancel: &CancellationToken,
) -> Result<String, String> {
    tier2_guard(voice_replies)?;
    let req = ConfirmRequest {
        action: "reload_engine",
        title: "重启引擎".to_string(),
        summary: format!("重启引擎 {engine}"),
        details: vec![
            "重启会结束所有进行中的模型与请求".to_string(),
            "当前对话的下一个请求可能被打断".to_string(),
        ],
        restart_required: true,
    };
    if !await_confirm(state, thread_id, turn_id, req, cancel).await? {
        state.log_line(
            "app",
            "info",
            &format!("app_control reload_engine 被拒绝（{engine}）"),
        );
        return Err("用户拒绝了这次变更。不要重试同一变更，可以向用户说明情况。".to_string());
    }
    state.runtime.restart(state, engine, None).await?;
    state.log_line(
        "app",
        "info",
        &format!("app_control reload_engine：{engine}"),
    );
    Ok(format!("引擎 {engine} 已重启。新设置与模型将生效。"))
}

/// 全局系统提示：档 2，确认后执行。影响之后所有对话；写入走与 set_param
/// 相同的路径并同步前端。
async fn set_system_prompt(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    tier2_guard(voice_replies)?;
    let value = args.get("value").and_then(Value::as_str).ok_or_else(|| {
        "set_system_prompt 需要 value 参数（字符串，空字符串表示清除）".to_string()
    })?;
    let value = value.trim().to_string();
    if value.chars().count() > 100_000 {
        return Err("系统提示过长（上限 100000 字符）".to_string());
    }
    let old = state.settings.read().value.system_prompt.clone();
    let req = ConfirmRequest {
        action: "set_system_prompt",
        title: "修改系统提示".to_string(),
        summary: format!("全局系统提示：{} → {}", clip(&old, 60), clip(&value, 60)),
        details: vec![
            "影响之后所有对话（包括本对话的下一个请求）".to_string(),
            format!(
                "旧长度 {} 字符，新长度 {} 字符",
                old.chars().count(),
                value.chars().count()
            ),
        ],
        restart_required: false,
    };
    if !await_confirm(state, thread_id, turn_id, req, cancel).await? {
        state.log_line("app", "info", "app_control set_system_prompt 被拒绝");
        return Err("用户拒绝了这次变更。不要重试同一变更，可以向用户说明情况。".to_string());
    }
    let mut store = state.settings.write();
    let mut next = store.value.clone();
    next.system_prompt = value.clone();
    let saved = store.update(next)?;
    drop(store);
    state.emit("settings://changed", saved);
    state.log_line(
        "app",
        "info",
        &format!(
            "app_control set_system_prompt：{} → {} 字符",
            old.chars().count(),
            value.chars().count()
        ),
    );
    Ok("系统提示已更新。从下一次请求开始生效；设置页的系统提示会跟着变。".to_string())
}

/// 登录时自动启动引擎：档 2，确认后执行。
async fn set_auto_start(
    state: &Arc<AppState>,
    thread_id: &str,
    turn_id: &str,
    voice_replies: bool,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String, String> {
    tier2_guard(voice_replies)?;
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| "set_auto_start 需要 enabled 参数（true/false）".to_string())?;
    let old = state.settings.read().value.auto_start_engine;
    if old == enabled {
        return Err(format!("自动启动引擎已经是{}，无需修改。", yes_no(enabled)));
    }
    let req = ConfirmRequest {
        action: "set_auto_start",
        title: "修改自动启动设置".to_string(),
        summary: format!("登录时自动启动引擎：{} → {}", yes_no(old), yes_no(enabled)),
        details: vec!["影响之后登录时的引擎行为".to_string()],
        restart_required: false,
    };
    if !await_confirm(state, thread_id, turn_id, req, cancel).await? {
        state.log_line("app", "info", "app_control set_auto_start 被拒绝");
        return Err("用户拒绝了这次变更。不要重试同一变更，可以向用户说明情况。".to_string());
    }
    let mut store = state.settings.write();
    let mut next = store.value.clone();
    next.auto_start_engine = enabled;
    let saved = store.update(next)?;
    drop(store);
    state.emit("settings://changed", saved);
    state.log_line(
        "app",
        "info",
        &format!(
            "app_control set_auto_start：{} → {}",
            yes_no(old),
            yes_no(enabled)
        ),
    );
    Ok(format!(
        "自动启动引擎已设为{}。之后登录时生效。",
        yes_no(enabled)
    ))
}

// ---------------------------------------------------------------- 小工具

fn human_bytes(bytes: u64) -> String {
    let gib = bytes as f64 / 1e9;
    if gib >= 1.0 {
        format!("{gib:.2} GB")
    } else {
        format!("{:.0} MB", bytes as f64 / 1e6)
    }
}

fn local_time(at: f64) -> String {
    chrono::DateTime::from_timestamp(at as i64, 0)
        .map(|time| {
            time.with_timezone(&chrono::Local)
                .format("%H:%M:%S")
                .to_string()
        })
        .unwrap_or_else(|| "?".to_string())
}

fn log_time(at: f64) -> String {
    chrono::DateTime::from_timestamp(at as i64, 0)
        .map(|time| {
            time.with_timezone(&chrono::Local)
                .format("%m-%d %H:%M:%S")
                .to_string()
        })
        .unwrap_or_else(|| "?".to_string())
}

/// 把「最新在前」的日志行渲染成 chronological 文本，总长不超过 `cap`
/// 字符；超限时保留最新的部分并返回 truncated。单行超过上限时截断该行。
fn render_logs<'a>(newest_first: impl Iterator<Item = &'a LogLine>, cap: usize) -> (String, bool) {
    let mut chosen: Vec<&LogLine> = Vec::new();
    let mut chars = 0usize;
    let mut truncated = false;
    for line in newest_first {
        let rendered = format!("[{}] {} {}\n", log_time(line.at), line.level, line.text);
        let size = rendered.chars().count();
        if chars + size > cap {
            truncated = true;
            if chosen.is_empty() {
                let room = cap.saturating_sub(1);
                let head: String = rendered.chars().take(room).collect();
                return (format!("{head}…"), true);
            }
            break;
        }
        chars += size;
        chosen.push(line);
    }
    chosen.reverse();
    let text: String = chosen
        .iter()
        .map(|line| format!("[{}] {} {}\n", log_time(line.at), line.level, line.text))
        .collect();
    (text, truncated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_definition_advertises_every_action() {
        let tool = tool_definition();
        assert_eq!(tool["function"]["name"], TOOL_NAME);
        let actions = tool["function"]["parameters"]["properties"]["action"]["enum"]
            .as_array()
            .expect("动作枚举");
        for action in [
            "engine_status",
            "engine_logs",
            "engine_info",
            "metrics",
            "memory_probe",
            "set_param",
        ] {
            assert!(
                actions.iter().any(|value| value == action),
                "缺少动作 {action}"
            );
        }
    }

    #[test]
    fn identity_context_names_the_app_engine_and_model() {
        let descriptor = crate::engine::descriptor::descriptor("omlx");
        let text = identity_context(&descriptor, "qwen3-32b");
        assert!(text.contains("MIMI"));
        assert!(text.contains(env!("CARGO_PKG_VERSION")));
        assert!(text.contains("omlx"));
        assert!(text.contains("qwen3-32b"));
    }

    #[test]
    fn guidance_lists_actions_and_text_format_only_for_plain_engines() {
        let native = guidance(true);
        assert!(native.contains("app_control"));
        assert!(native.contains("engine_status"));
        assert!(native.contains("memory_probe"));
        assert!(native.contains("输入框旁的思考等级"));
        assert!(native.contains("set_model_setting"));
        assert!(native.contains("确认窗"));
        assert!(!native.contains("```tool"));
        let plain = guidance(false);
        assert!(plain.contains("```tool"));
        assert!(plain.contains("\"app_control\""));
    }

    #[test]
    fn set_param_rejects_out_of_range_and_unknown_values() {
        assert!(parse_set_param(&json!({"temperature": 2.5})).is_err());
        assert!(parse_set_param(&json!({"topP": 0})).is_err());
        assert!(parse_set_param(&json!({"topK": 2000})).is_err());
        assert!(parse_set_param(&json!({"repetitionPenalty": 0})).is_err());
        assert!(parse_set_param(&json!({"thinkingMode": "maybe"})).is_err());
        assert!(parse_set_param(&json!({"reasoningEffort": "ultra"})).is_err());
        assert!(parse_set_param(&json!({})).is_err());
    }

    #[test]
    fn set_param_accepts_a_valid_patch() {
        let patch =
            parse_set_param(&json!({"temperature": 0.7, "maxTokens": 4096, "thinkingMode": "off"}))
                .expect("合法补丁");
        assert_eq!(patch.temperature, Some(0.7));
        assert_eq!(patch.max_tokens, Some(4096));
        assert_eq!(patch.thinking_mode.as_deref(), Some("off"));
    }

    #[test]
    fn human_bytes_scales() {
        assert_eq!(human_bytes(8_240_000_000), "8.24 GB");
        assert_eq!(human_bytes(512_000_000), "512 MB");
    }

    #[test]
    fn probe_reports_rising_falling_flat_and_missing() {
        let rising = format_probe(&[
            (0.0, Some(4_000_000_000)),
            (3.0, Some(4_100_000_000)),
            (6.0, Some(4_200_000_000)),
        ]);
        assert!(rising.contains("上涨"));
        let falling = format_probe(&[(0.0, Some(4_000_000_000)), (3.0, Some(3_900_000_000))]);
        assert!(falling.contains("下降"));
        let flat = format_probe(&[(0.0, Some(4_000_000_000)), (3.0, Some(4_000_000_010))]);
        assert!(flat.contains("基本平稳"));
        let missing = format_probe(&[(0.0, None)]);
        assert!(missing.contains("没有上报"));
    }

    #[test]
    fn render_logs_keeps_the_newest_within_the_cap() {
        let lines: Vec<LogLine> = (0..50)
            .map(|index| LogLine {
                seq: index,
                at: 1_700_000_000.0 + index as f64,
                source: "omlx".to_string(),
                level: "info".to_string(),
                text: format!("line {index}"),
            })
            .collect();
        let (text, truncated) = render_logs(lines.iter().rev(), 4000);
        assert!(!truncated);
        assert!(text.contains("line 49"));
        assert!(text.contains("line 0\n"));
        // 时间顺序：最旧在前、最新在后。
        let older = text.find("line 0\n").expect("包含最旧行");
        let newer = text.find("line 49").expect("包含最新行");
        assert!(older < newer);

        let (text, truncated) = render_logs(lines.iter().rev(), 120);
        assert!(truncated);
        assert!(text.contains("line 49"));
        assert!(!text.contains("line 0\n"));
    }

    #[test]
    fn set_param_treats_null_as_not_provided_and_rejects_wrong_types() {
        let patch = parse_set_param(&json!({"temperature": 0.7, "topP": null}))
            .expect("null 视为未提供，其余参数照常生效");
        assert_eq!(patch.temperature, Some(0.7));
        assert_eq!(patch.top_p, None);
        assert!(parse_set_param(&json!({"thinkingMode": true}))
            .unwrap_err()
            .contains("必须是字符串"));
        assert!(parse_set_param(&json!({"temperature": "hot"}))
            .unwrap_err()
            .contains("必须是数字"));
        assert!(parse_set_param(&json!({"topK": 1.5}))
            .unwrap_err()
            .contains("必须是整数"));
    }

    #[test]
    fn recent_requests_keep_the_newest_and_render_oldest_first() {
        // Meter 是 push_front：recent[0] 最新。
        let records: Vec<RequestRecord> = (0..15)
            .map(|index| RequestRecord {
                id: format!("req{index}"),
                at: 1_700_000_000.0 + (15 - index) as f64,
                model: format!("m{index:02}"),
                engine: "omlx".to_string(),
                protocol: "chat".to_string(),
                client: "desktop".to_string(),
                prompt_tokens: 10,
                completion_tokens: 20,
                cached_tokens: 0,
                first_token_ms: None,
                duration_ms: 1000.0,
                decode_tps: None,
                finish_reason: Some("stop".to_string()),
                error: None,
            })
            .collect();
        let text = format_recent_requests(&records, RECENT_REQUESTS_SHOWN);
        for index in 0..10 {
            assert!(text.contains(&format!("m{index:02}：")), "缺少 m{index:02}");
        }
        for index in 10..15 {
            assert!(
                !text.contains(&format!("m{index:02}：")),
                "不应出现 m{index:02}"
            );
        }
        // 时间顺序：较旧的 m09 在前，最新的 m00 在后。
        let older = text.find("m09：").expect("包含 m09");
        let newest = text.find("m00：").expect("包含 m00");
        assert!(older < newest);
    }

    #[test]
    fn log_source_whitelist_defaults_to_engine_and_rejects_unknown() {
        assert_eq!(resolve_log_source(None, "omlx").unwrap(), "omlx");
        assert_eq!(resolve_log_source(Some("app"), "omlx").unwrap(), "app");
        assert_eq!(resolve_log_source(Some("omlx"), "omlx").unwrap(), "omlx");
        assert!(resolve_log_source(Some("secrets"), "omlx").is_err());
    }

    #[test]
    fn resolve_confirm_delivers_the_decision_and_reports_stale_ids() {
        let (sender, mut receiver) = oneshot::channel();
        PENDING_CONFIRMS
            .lock()
            .expect("锁")
            .insert("test-confirm".to_string(), sender);
        resolve_confirm("test-confirm", true).expect("解析已知 id");
        assert_eq!(receiver.try_recv(), Ok(true));
        // 同一个 id 只能消费一次；未知 id 报错。
        assert!(resolve_confirm("test-confirm", true).is_err());
        assert!(resolve_confirm("never-existed", false).is_err());
    }

    #[test]
    fn confirm_event_carries_the_dialog_payload() {
        let req = ConfirmRequest {
            action: "set_model_setting",
            title: "修改模型设置".to_string(),
            summary: "omlx/qwen：上下文窗口 131072 → 65536".to_string(),
            details: vec!["重启引擎后生效".to_string()],
            restart_required: true,
        };
        let event = confirm_event("id-1", "thread-1", "turn-1", &req);
        assert_eq!(event["confirmId"], "id-1");
        assert_eq!(event["threadId"], "thread-1");
        assert_eq!(event["turnId"], "turn-1");
        assert_eq!(event["action"], "set_model_setting");
        assert_eq!(event["summary"], req.summary);
        assert_eq!(event["details"][0], "重启引擎后生效");
        assert_eq!(event["restartRequired"], true);
    }

    #[test]
    fn model_setting_patch_validates_ranges_types_and_clear_semantics() {
        let patch = parse_model_setting_patch(&json!({"contextWindow": 65536, "maxTokens": null}))
            .expect("合法补丁");
        assert_eq!(patch["contextWindow"], json!(65536));
        assert!(patch["maxTokens"].is_null());
        assert!(patch.get("thinkingBudget").is_none());
        assert!(parse_model_setting_patch(&json!({"reasoningEffort": "high"})).is_ok());
        assert!(parse_model_setting_patch(&json!({})).is_err());
        assert!(parse_model_setting_patch(&json!({"contextWindow": 100})).is_err());
        assert!(parse_model_setting_patch(&json!({"contextWindow": "big"})).is_err());
        assert!(parse_model_setting_patch(&json!({"thinkingBudget": 1.5})).is_err());
        assert!(parse_model_setting_patch(&json!({"reasoningEffort": "ultra"})).is_err());
        assert!(parse_model_setting_patch(&json!({"reasoningEffort": 3})).is_err());
        // "none" 不在任何下拉或 parser 里，存进去会让引擎下次启动卡在 argparse。
        assert!(parse_model_setting_patch(&json!({"reasoningEffort": "none"})).is_err());
        // auto 只有部分引擎（MTPLX）认；通用解析放行，引擎校验再收敛。
        assert!(parse_model_setting_patch(&json!({"reasoningEffort": "auto"})).is_ok());
    }

    #[test]
    fn omlx_patch_maps_generic_keys_to_omlx_fields() {
        let patch = json!({
            "contextWindow": 65536,
            "maxTokens": 4096,
            "thinkingBudget": 2048,
        });
        let mapped = build_omlx_patch(&patch).expect("映射");
        assert_eq!(mapped["max_context_window"], json!(65536));
        assert_eq!(mapped["max_tokens"], json!(4096));
        assert_eq!(mapped["thinking_budget_tokens"], json!(2048));
        // oMLX 只有 enabled 打开时才读预算：只写数字是静默无效。
        assert_eq!(mapped["thinking_budget_enabled"], json!(true));
        let cleared = build_omlx_patch(&json!({"thinkingBudget": null})).expect("清除");
        assert!(cleared["thinking_budget_tokens"].is_null());
        assert_eq!(cleared["thinking_budget_enabled"], json!(false));
    }

    #[test]
    fn model_line_marks_quantization_capabilities_and_residency() {
        let row = ModelRow {
            id: "repo/Qwen4-IQ3_S".to_string(),
            engine: "splash".to_string(),
            name: "Qwen4".to_string(),
            path: "/tmp/models/x".to_string(),
            bytes: 12_300_000_000,
            modified: 0.0,
            quantization: Some("IQ3_S".to_string()),
            family: None,
            capabilities: vec!["chat".to_string()],
            shared: false,
        };
        let line = format_model_line(&row, true);
        assert!(line.contains("repo/Qwen4-IQ3_S"));
        assert!(line.contains("IQ3_S"));
        assert!(line.contains("12.30 GB"));
        assert!(line.contains("能力：chat"));
        assert!(line.contains("已驻留"));
        let idle = format_model_line(&row, false);
        assert!(!idle.contains("已驻留"));
    }

    #[test]
    fn engine_support_check_rejects_unsupported_keys_and_effort_values() {
        // flag_for 为 None：引擎没有这个参数，写进去会被 arguments() 静默丢弃。
        assert!(validate_engine_support("splash", &json!({"maxTokens": 4096})).is_err());
        assert!(validate_engine_support("mtplx", &json!({"thinkingBudget": 2048})).is_err());
        assert!(validate_engine_support("mlx-serve", &json!({"reasoningEffort": "low"})).is_err());
        // 值域按引擎收敛：MTPLX 认 auto，其余只有模型页的四档。
        assert!(validate_engine_support("mtplx", &json!({"reasoningEffort": "auto"})).is_ok());
        assert!(validate_engine_support("splash", &json!({"reasoningEffort": "auto"})).is_err());
        assert!(validate_engine_support("splash", &json!({"reasoningEffort": "xhigh"})).is_ok());
        // oMLX 的模型级推理设置是 enable_thinking 开关，不吃强度字符串。
        assert!(validate_engine_support("omlx", &json!({"reasoningEffort": "high"})).is_err());
        assert!(validate_engine_support("omlx", &json!({"contextWindow": 65536})).is_ok());
    }
}
