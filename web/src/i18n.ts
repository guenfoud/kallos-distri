import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ar from './locales/ar.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import type { Lang } from './types';

export const LANGS: Lang[] = ['fr', 'ar', 'en'];
const LANG_KEY = 'sgdl_lang';

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'fr' || v === 'ar';
}

function initialLanguage(): Lang {
  const stored = localStorage.getItem(LANG_KEY);
  if (isLang(stored)) return stored;
  const nav = (navigator.language || 'fr').slice(0, 2);
  return isLang(nav) ? nav : 'fr';
}

function applyDocument(lang: Lang) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

const lng = initialLanguage();
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, fr: { translation: fr }, ar: { translation: ar } },
  lng,
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React escapes
});
applyDocument(lng);

/** Switches the UI language: text, <html lang>, and direction (Arabic is RTL). */
export function applyLanguage(lang: Lang) {
  localStorage.setItem(LANG_KEY, lang);
  applyDocument(lang);
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
}

export default i18n;
