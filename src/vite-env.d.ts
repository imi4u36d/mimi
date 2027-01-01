// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// <reference types="vite/client" />

/// vite.config.ts 提供的虚拟模块：构建时注入的最新合并提交信息；无 git 记录时为 null。
declare module "virtual:latest-merge" {
  export const latestMerge: { hash: string; subject: string; date: string } | null;
}
