export function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStore(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function lines(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line && !seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out;
}

export function removeLine(text: string, line: string): string {
  return text.split('\n').filter((l) => l.trim() !== line.trim()).join('\n');
}

export const SETTINGS_KEY = {
  fixer: 'wi-settings:fixer',
  importer: 'wi-settings:importer',
  kitcat: 'wi-settings:kitcat',
} as const;

export const PRESETS_KEY = {
  fixer: 'wi-presets:fixer',
  importer: 'wi-presets:importer',
  kitcat: 'wi-presets:kitcat',
} as const;

export const WIKI_KEY = { target: 'wi-target', source: 'wi-source', extraWrappers: (wiki: string) => `wi-extra:${wiki}` } as const;
export const LIST_KEY = 'wi-list';

export type ToolName = keyof typeof SETTINGS_KEY;
