// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useTranslation } from "react-i18next";
import { motion } from "motion/react";

import { Button, Card, toast } from "midou-ui";
import { api, errorMessage } from "../lib/api";
import { markStarPromptDone, snoozeStarPrompt } from "../lib/starPrompt";
import { useApp } from "../store";

/// GitHub 仓库地址：「点个 Star」在系统默认浏览器打开它。
const REPO_URL = "https://github.com/imi4u36d/mimi";

/// 右下角「点个 Star」支持卡：用户使用一段时间后弹出（触发条件与本地台账
/// 见 lib/starPrompt.ts），只挂在主窗口（MainApp），面板窗口不显示。
/// 「点个 Star」打开仓库页并永久标记完成；「以后再说」静默 30 天。可见性
/// 由 store 的 starPromptOpen 控制，只有本组件订阅它，不影响其余页面渲染。
export function StarPromptCard() {
  const { t } = useTranslation();
  const open = useApp((state) => state.starPromptOpen);
  const setStarPromptOpen = useApp((state) => state.setStarPromptOpen);
  const reduceMotion = useApp(
    (state) => state.snapshot?.settings.reduceMotion ?? false,
  );

  if (!open) return null;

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
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
      className="fixed bottom-4 right-4 z-[60]"
    >
      <Card padding="none" className="w-[320px] px-4 py-3.5">
        <p className="text-[13px] leading-relaxed text-ink">
          {t("app.starPromptText")}
        </p>
        <div className="mt-3 flex items-center justify-end gap-2">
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
  );
}