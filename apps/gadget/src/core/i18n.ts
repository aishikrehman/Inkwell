import { MESSAGES } from './messages';
import { SITE_NAME } from './names';

let dict: Record<string, string> = MESSAGES.en;

export function setLanguage(code: string): void {
  const base = String(code || 'en').toLowerCase().split('-')[0];
  dict = { ...MESSAGES.en, ...(MESSAGES[code] || MESSAGES[base] || {}) };
}

export function msg(key: string, ...args: (string | number)[]): string {
  const raw = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
  return raw.split('{site}').join(SITE_NAME).replace(/\$(\d)/g, (m, n: string) => {
    const v = args[Number(n) - 1];
    if (v === undefined) return m;
    return typeof v === 'number' ? v.toLocaleString(dict['@locale'] || 'en') : String(v);
  });
}
