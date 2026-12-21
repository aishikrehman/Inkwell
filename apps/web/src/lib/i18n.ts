import { SITE_NAME } from '@wi/shared';
import { computed, ref } from 'vue';
import { DEFAULT_LANGUAGE, LANGUAGES, translator, type Dictionary, type Language } from '@wi/shared';
import { ApiError, post } from './api';

const dicts = import.meta.glob<Dictionary>('@dict/*.json', { eager: true, import: 'default' });
const codeOf = (key: string) => key.slice(key.lastIndexOf('/') + 1, -'.json'.length);
const RTL = new Set(['ar', 'arz', 'azb', 'ckb', 'dv', 'fa', 'glk', 'he', 'ks', 'lrc', 'mzn', 'pnb', 'ps', 'sd', 'skr', 'ug', 'ur', 'yi']);

function nativeName(code: string): string {
  if (LANGUAGES[code]) return LANGUAGES[code].native;
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {}
  return code;
}

export const UI_LANGUAGES: Language[] = [...new Set([DEFAULT_LANGUAGE, ...Object.keys(LANGUAGES), ...Object.keys(dicts).map(codeOf)])]
  .filter((code) => /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(code))
  .map((code) => LANGUAGES[code] || { code, native: nativeName(code), dir: RTL.has(code.split('-')[0]) ? 'rtl' : 'ltr' });

const known = (code: string) => UI_LANGUAGES.find((l) => l.code === code);

function dictFor(code: string): Dictionary {
  const key = Object.keys(dicts).find((k) => codeOf(k) === code);
  return key ? dicts[key] : {};
}

export const lang = ref(DEFAULT_LANGUAGE);
const tr = computed(() => translator(lang.value, dictFor(lang.value)));

export function t(text: string, values?: Record<string, string | number> | null): string {
  return tr.value(text, { site: SITE_NAME, ...values });
}

export function errText(e: unknown): string {
  if (e instanceof ApiError || e instanceof Error) return t(e.message.split(SITE_NAME).join('{site}'));
  return t('Something went wrong.');
}

export function applyLang(code: string): void {
  const next = known(code) ? code : DEFAULT_LANGUAGE;
  lang.value = next;
  document.documentElement.lang = next;
  document.documentElement.dir = known(next)!.dir;
}

export async function switchLang(code: string): Promise<void> {
  applyLang(code);
  try {
    await post('/api/lang', { lang: code });
  } catch {}
}

export function locale(code = lang.value): string {
  return code === 'bn' ? 'bn-BD' : code === 'en' ? 'en-GB' : code;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  }
}
