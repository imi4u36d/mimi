// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// 本地图片附件：Tauri asset 协议直读 + data URL 兜底。应用自有逻辑
// （midou-ui 不提供图片组件），从原 components/ui.tsx 拆出单独存放。

import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import { cx, Icon } from "midou-ui";

import { api } from "../lib/api";

// 只有 asset 协议范围外的附件才需要 data URL；缓存这份兜底，别缓存正常加载的图。
const imageCache = new Map<string, string>();

// 图片优先走 asset 协议：WebKit 直接读盘、自己解码和缓存，不经过 IPC。
// 之前每张图都在主线程读文件 + base64（画廊 55 张 ≈ 130 MB 字符串），
// 切页时整段同步 IPC 把主线程堵死。协议拒绝（用户从支持目录外选的附件）
// 或文件读取失败时才回落到异步的 data URL 命令。
export function LocalImage({
  path,
  alt,
  className,
  placeholderClassName,
}: {
  path: string;
  alt?: string;
  className?: string;
  placeholderClassName?: string;
}) {
  const { t } = useTranslation();
  const [fallback, setFallback] = useState<{ path: string; url: string } | null>(() => {
    const cached = imageCache.get(path);
    return cached ? { path, url: cached } : null;
  });
  const [assetFailed, setAssetFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const cached = fallback?.path === path ? fallback.url : null;

  useEffect(() => {
    setFallback((current) => {
      if (current?.path === path) return current;
      const data = imageCache.get(path);
      return data ? { path, url: data } : null;
    });
    setAssetFailed(false);
    setFailed(false);
  }, [path]);

  // asset 协议拒绝（scope 外的用户附件）时才发一次 IPC，别在 onError 里重复发。
  useEffect(() => {
    if (!assetFailed) return;
    let cancelled = false;
    api
      .imageDataUrl(path)
      .then((data) => {
        if (cancelled) return;
        imageCache.set(path, data);
        setFallback({ path, url: data });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [assetFailed, path]);

  // 占位与失败回退不能继承没有内在宽高的 className（单图的 w-auto 会塌成
  // 0×0）：需要占位尺寸的调用方传 placeholderClassName。
  const placeholderClass = placeholderClassName ?? className ?? "h-24 w-24 rounded-lg";

  if (failed) {
    return (
      <div
        className={cx(
          "flex items-center justify-center bg-well text-ink3",
          placeholderClass,
        )}
      >
        <Icon name="image" size={18} />
      </div>
    );
  }
  if (assetFailed && !cached) {
    return <div className={cx("animate-pulse bg-well", placeholderClass)} />;
  }
  return (
    <img
      src={cached ?? convertFileSrc(path)}
      alt={alt ?? t("common.attachment")}
      className={className}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        if (cached) setFailed(true);
        else setAssetFailed(true);
      }}
    />
  );
}