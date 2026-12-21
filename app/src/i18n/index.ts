/**
 * List of defined languages for the app and their full native name.
 * 
 * Here we don't import the full list of all lang messages, since this may grow a lot 
 * and we anynchronously load them in i18n boot file.
 */

import type { Locale } from "date-fns"
import type { QuasarLanguage } from "quasar"

export interface LocaleDefinition {
  label: string,
  fallbackLocale?: string,
  loadMessages?: () => Promise<never>,
  loadAdminMessages?: () => Promise<never>,
  loadQuasar: () => Promise<QuasarLanguage>,
  loadDateFNS: () => Promise<Locale>,
  loadCountries: () => Promise<never>
  features?: Record<string, () => Promise<never>>
}

const langs = {
  "ca": {
    label: "Català",
    loadMessages: async () => (await import("@/i18n/ca/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/ca/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/ca.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/ca")).ca,
    loadCountries: async () => (await import("i18n-iso-countries/langs/ca.json")).default
  } as LocaleDefinition,
  "en-us": {
    label: "English (US)",
    loadMessages: async () => (await import("@/i18n/en-us/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/en-us/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/en-US.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/en-US")).enUS,
    loadCountries: async () => (await import("i18n-iso-countries/langs/en.json")).default
  } as LocaleDefinition,
  "en-gb": {
    label: "English (UK)",
    fallbackLocale: "en-us",
    loadQuasar: async () => (await import("quasar/lang/en-GB.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/en-GB")).enGB,
    loadCountries: async () => (await import("i18n-iso-countries/langs/en.json")).default
  } as LocaleDefinition,
  "es": {
    label: "Español",
    loadMessages: async () => (await import("@/i18n/es/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/es/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/es.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/es")).es,
    loadCountries: async () => (await import("i18n-iso-countries/langs/es.json")).default
  } as LocaleDefinition,
  "fr": {
    label: "Français",
    loadMessages: async () => (await import("@/i18n/fr/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/fr/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/fr.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/fr")).fr,
    loadCountries: async () => (await import("i18n-iso-countries/langs/fr.json")).default
  } as LocaleDefinition,
  "it": {
    label: "Italiano",
    loadMessages: async () => (await import("@/i18n/it/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/it/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/it.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/it")).it,
    loadCountries: async () => (await import("i18n-iso-countries/langs/it.json")).default
  } as LocaleDefinition,
  "ja": {
    label: "日本語",
    loadMessages: async () => (await import("@/i18n/ja/index.json")).default,
    loadAdminMessages: async () => (await import("@/i18n/ja/admin.json")).default,
    loadQuasar: async () => (await import("quasar/lang/ja.js")).default,
    loadDateFNS: async () => (await import("date-fns/locale/ja")).ja,
    loadCountries: async () => (await import("i18n-iso-countries/langs/ja.json")).default
  } as LocaleDefinition,
}

if (import.meta.env.FEAT_TOPUP === 'true') {
  langs["en-us"].features = {
    topup: async () => (await import("@/i18n/en-us/topup.json")).default as never
  }
  langs["ca"].features = {
    topup: async () => (await import("@/i18n/ca/topup.json")).default as never
  }
  langs["es"].features = {
    topup: async () => (await import("@/i18n/es/topup.json")).default as never
  }
  langs["fr"].features = {
    topup: async () => (await import("@/i18n/fr/topup.json")).default as never
  }
  langs["ja"].features = {
    topup: async () => (await import("@/i18n/ja/topup.json")).default as never
  }
}

export type LangName = keyof typeof langs
export default langs as Record<LangName, LocaleDefinition>
/**
 * Default to english language.
 */
export const DEFAULT_LANG = "en-us";

/**
 * Return a normalized locale (e.g "en-us") from a given locale string (e.g "en_US").
 * If the given locale is not supported, return the default locale ("en-us").
 */
export function normalizeLocale(locale: string): LangName {
  const normalized = locale.toLowerCase().replace("_", "-");
  if (normalized in langs) {
    return normalized as LangName;
  }
  // try just the language part (e.g "en" from "en-GB")
  const languagePart = normalized.split("-")[0];
  if (languagePart in langs) {
    return languagePart as LangName;
  }
  // try a defined regional locale from the same language (e.g "en-us" for "en-GB")
  const regionalLocale = Object.keys(langs).find(l => l.startsWith(languagePart + "-"));
  if (regionalLocale) {
    return regionalLocale as LangName;
  }
  // Fallback to default language.
  return DEFAULT_LANG;
}

export function getLocaleDefinition(locale: string): LocaleDefinition {
  return langs[normalizeLocale(locale)];
}



