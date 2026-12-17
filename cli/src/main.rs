// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! 咪咪's terminal client.
//!
//! `status` prints the overview page as a one-shot snapshot; `mcp` exposes the
//! same control API to MCP-aware agents. Both read the app's `control.json`,
//! so the desktop app stays the only process that changes engine state.

mod control;
mod format;
mod mcp;
mod status;

use std::process::ExitCode;

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("mimi: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first().map(String::as_str) else {
        print_help();
        return Ok(());
    };
    match command {
        "status" => {
            if args.iter().any(|arg| arg == "--json") {
                let client = control::Client::discover()?;
                let status = client
                    .get("/v1/status")
                    .map_err(|error| error.to_string())?;
                println!(
                    "{}",
                    serde_json::to_string_pretty(&status).unwrap_or_default()
                );
                Ok(())
            } else {
                status::run()
            }
        }
        "mcp" => mcp::serve(),
        "version" | "--version" | "-V" => {
            println!("mimi {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        "help" | "--help" | "-h" => {
            print_help();
            Ok(())
        }
        other => Err(format!("未知命令 {other}（mimi help 查看用法）")),
    }
}

fn print_help() {
    println!(
        "\
mimi — 咪咪 的终端客户端

用法:
  mimi status           概览快照：引擎、上下文、内存、进行中与最近请求
  mimi status --json    /v1/status 原始 JSON
  mimi mcp              以 stdio MCP 服务器运行
  mimi version

接入 MCP 客户端（Claude Code 等）:
  claude mcp add mimi -- mimi mcp

控制接口凭据取自 {control}；
可用 MIMI_CONTROL_URL / MIMI_CONTROL_TOKEN 覆盖。",
        control = control::support_dir().join("control.json").display()
    );
}
