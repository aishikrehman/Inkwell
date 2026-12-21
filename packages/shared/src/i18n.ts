export interface Language { code: string; native: string; dir: 'ltr' | 'rtl' }

export const LANGUAGES: Record<string, Language> = {
  en: { code: 'en', native: 'English', dir: 'ltr' },
  bn: { code: 'bn', native: 'বাংলা', dir: 'ltr' },
};
export const DEFAULT_LANGUAGE = 'en';
export type Dictionary = Record<string, string>;

export function pickLanguage(asked: string | undefined | null): string {
  if (!asked) return DEFAULT_LANGUAGE;
  for (const part of asked.split(',')) {
    const code = part.split(';')[0].trim().toLowerCase().split('-')[0];
    if (LANGUAGES[code]) return code;
  }
  return DEFAULT_LANGUAGE;
}

export function translator(code: string, dict: Dictionary) {
  let number: Intl.NumberFormat;
  try {
    number = new Intl.NumberFormat(code === 'bn' ? 'bn-BD' : code === 'en' ? 'en-GB' : code);
  } catch {
    number = new Intl.NumberFormat('en-GB');
  }
  return (text: string, values?: Record<string, string | number> | null): string => {
    let out = Object.prototype.hasOwnProperty.call(dict, text) ? dict[text] : text;
    if (values) {
      out = out.replace(/\{(\w+)\}/g, (m, key: string) => {
        if (!(key in values)) return m;
        const v = values[key];
        return typeof v === 'number' ? number.format(v) : String(v);
      });
    }
    return out;
  };
}
