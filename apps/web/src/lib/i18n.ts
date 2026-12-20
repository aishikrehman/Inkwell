import { computed, ref } from 'vue';
import { DEFAULT_LANGUAGE, LANGUAGES, translator, type Dictionary } from '@wi/shared';
import { ApiError, post } from './api';

const dicts = import.meta.glob<Dictionary>('@dict/*.json', { eager: true, import: 'default' });

function dictFor(code: string): Dictionary {
  const key = Object.keys(dicts).find((k) => k.endsWith(`/${code}.json`));
  return key ? dicts[key] : {};
}

export const lang = ref(DEFAULT_LANGUAGE);
const tr = computed(() => translator(lang.value, dictFor(lang.value)));

export function t(text: string, values?: Record<string, string | number> | null): string {
  return tr.value(text, values);
}

export function errText(e: unknown): string {
  if (e instanceof ApiError || e instanceof Error) return t(e.message);
  return t('Something went wrong.');
}

export function applyLang(code: string): void {
  const next = LANGUAGES[code] ? code : DEFAULT_LANGUAGE;
  lang.value = next;
  document.documentElement.lang = next;
  document.documentElement.dir = LANGUAGES[next].dir;
}

export async function switchLang(code: string): Promise<void> {
  applyLang(code);
  try {
    await post('/api/lang', { lang: code });
  } catch {}
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang.value === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
