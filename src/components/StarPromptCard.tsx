// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";

import { Button, Card, IconButton } from "midou-ui";
import { toast } from "../lib/toast";
import { api, errorMessage } from "../lib/api";
import { markStarPromptDone, snoozeStarPrompt } from "../lib/starPrompt";
import { useApp } from "../store";

/// GitHub 仓库地址：「点个 Star」在系统默认浏览器打开它。
const REPO_URL = "https://github.com/imi4u36d/mimi";

/// 右上角「点个 Star」支持卡：用户使用一段时间后弹出（触发条件与本地台账
/// 见 lib/starPrompt.ts），只挂在主窗口（MainApp），面板窗口不显示。
///
/// 位置在顶栏下方的主内容区右上角，不放右下角：对话输入框列居中对齐
/// （max-w clamp(820px, 75%, 1248px)），默认 1320px 窗口下右缘留白只有约
/// 160px，320px 宽的卡片贴底必然盖住输入框右槽的模型选择器与发送/停止按钮；
/// 右上角只可能叠到可滚动的消息/内容区，不压任何固定控件（顶栏控件都在
/// 52px 高的 header 内）。z-40 低于 Modal / Drawer（z-50）、命令面板（z-70）
/// 与 toast（z-80），弹层始终优先于本卡。
///
/// 「点个 Star」打开仓库页并永久标记完成；「以后再说」静默 30 天；右上角
/// × 只关闭本次会话（不写台账、不消耗静默），下次启动若仍满足条件会再出现。
export function StarPromptCard() {
  const { t } = useTranslation();
  const open = useApp((state) => state.starPromptOpen);
  const setStarPromptOpen = useApp((state) => state.setStarPromptOpen);
  const reduceMotion = useApp(
    (state) => state.snapshot?.settings.reduceMotion ?? false,
  );
  const [dismissed, setDismissed] = useState(false);

  const handleStar = () => {
    api
      .openPath(REPO_URL)
      .then(() => {
        markStarPromptDone();
        setStarPromptOpen(false);
      })
      // 打开浏览器失败：保留卡片，让用户重试或改选「以后再说」。
      .catch((error) => toast.error(errorMessage(error)));
  };

  const handleLater = () => {
    snoozeStarPrompt();
    setStarPromptOpen(false);
  };

  return (
    <AnimatePresence>
      {open && !dismissed ? (
        <motion.div
          key="star-prompt"
          initial={reduceMotion ? false : { opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? undefined : { opacity: 0, y: 8 }}
          transition={{ duration: 0.24, ease: "easeOut" }}
          className="fixed right-4 top-[60px] z-40"
        >
          <Card padding="none" className="w-[320px] px-4 py-3.5">
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink">
                {t("app.starPromptText")}
              </p>
              <IconButton
                size="iconXs"
                variant="ghost"
                icon="close"
                label={t("common.close")}
                onClick={() => setDismissed(true)}
                className="-mr-1.5 -mt-1 shrink-0 text-ink3"
              />
            </div>
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={handleLater}>
                {t("app.starPromptLater")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon="sparkles"
                onClick={handleStar}
              >
                {t("app.starPromptStar")}
              </Button>
            </div>
          </Card>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}