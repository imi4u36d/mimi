// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import appEn from "./locales/en/app";
import commonEn from "./locales/en/common";
import chatEn from "./locales/en/chat";
import enginesEn from "./locales/en/engines";
import galleryEn from "./locales/en/gallery";
import logsEn from "./locales/en/logs";
import modelsEn from "./locales/en/models";
import onboardingEn from "./locales/en/onboarding";
import overviewEn from "./locales/en/overview";
import paletteEn from "./locales/en/palette";
import panelEn from "./locales/en/panel";
import settingsEn from "./locales/en/settings";
import appZh from "./locales/zh/app";
import commonZh from "./locales/zh/common";
import chatZh from "./locales/zh/chat";
import enginesZh from "./locales/zh/engines";
import galleryZh from "./locales/zh/gallery";
import logsZh from "./locales/zh/logs";
import modelsZh from "./locales/zh/models";
import onboardingZh from "./locales/zh/onboarding";
import overviewZh from "./locales/zh/overview";
import paletteZh from "./locales/zh/palette";
import panelZh from "./locales/zh/panel";
import settingsZh from "./locales/zh/settings";

export const LANGUAGES = [
  { id: "zh", label: "中文" },
  { id: "en", label: "English" },
] as const;

export type LanguageId = (typeof LANGUAGES)[number]["id"];

const STORAGE_KEY = "mimi.language";

function storedLanguage(): LanguageId {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "zh" || value === "en") return value;
  } catch {
    // localStorage can throw in restricted contexts; fall back to Chinese.
  }
  return "zh";
}

void i18n.use(initReactI18next).init({
  resources: {
    zh: {
      translation: {
        app: appZh,
        common: commonZh,
        palette: paletteZh,
        chat: chatZh,
        overview: overviewZh,
        panel: panelZh,
        models: modelsZh,
        onboarding: onboardingZh,
        engines: enginesZh,
        settings: settingsZh,
        logs: logsZh,
        gallery: galleryZh,
      },
    },
    en: {
      translation: {
        app: appEn,
        common: commonEn,
        palette: paletteEn,
        chat: chatEn,
        overview: overviewEn,
        panel: panelEn,
        models: modelsEn,
        onboarding: onboardingEn,
        engines: enginesEn,
        settings: settingsEn,
        logs: logsEn,
        gallery: galleryEn,
      },
    },
  },
  lng: storedLanguage(),
  fallbackLng: "zh",
  interpolation: { escapeValue: false },
});

export function currentLanguage(): LanguageId {
  return i18n.language === "en" ? "en" : "zh";
}

export function changeLanguage(lang: LanguageId) {
  void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Persistence is best-effort; the in-memory language still switches.
  }
}

export default i18n;