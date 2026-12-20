import { computed, reactive, ref, watch } from 'vue';
import { PRESETS_KEY, SETTINGS_KEY, readStore, writeStore, type ToolName } from './store';

type Plain = Record<string, unknown>;

const isObj = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function merge(into: Plain, from: unknown, shape: Plain): void {
  if (!isObj(from)) return;
  for (const key of Object.keys(shape)) {
    const want = shape[key];
    const got = from[key];
    if (got === undefined) continue;
    if (isObj(want) && isObj(into[key])) merge(into[key] as Plain, got, want);
    else if (typeof got === typeof want) into[key] = got;
  }
}

export function useToolSettings<T extends Plain>(tool: ToolName, defaults: T) {
  const key = SETTINGS_KEY[tool];
  const presetKey = PRESETS_KEY[tool];
  const settings = reactive(clone(defaults)) as T;
  merge(settings, readStore<unknown>(key, null), defaults);
  watch(settings, (v) => writeStore(key, v), { deep: true });

  const presets = ref<Record<string, T>>(readStore<Record<string, T>>(presetKey, {}));
  watch(presets, (v) => writeStore(presetKey, v), { deep: true });
  const presetNames = computed(() => Object.keys(presets.value).sort((a, b) => a.localeCompare(b)));

  const apply = (from: unknown) => merge(settings, from, defaults);
  const reset = () => merge(settings, clone(defaults), defaults);
  function savePreset(name: string) {
    const n = name.trim();
    if (n) presets.value = { ...presets.value, [n]: clone(settings) };
  }
  function loadPreset(name: string) {
    const p = presets.value[name];
    if (p) apply(clone(p));
  }
  function deletePreset(name: string) {
    const next = { ...presets.value };
    delete next[name];
    presets.value = next;
  }
  function exportJson() {
    const data = { tool, version: 1, settings: clone(settings), presets: clone(presets.value) };
    downloadText(`${tool}-settings.json`, JSON.stringify(data, null, 2), 'application/json');
  }
  async function importJson(file: File): Promise<void> {
    const data = JSON.parse(await file.text()) as unknown;
    if (!isObj(data)) throw new Error('This is not a settings file.');
    if (data.tool !== undefined && data.tool !== tool) throw new Error('These settings belong to another tool.');
    apply(data.settings);
    if (isObj(data.presets)) {
      const next = { ...presets.value };
      for (const [n, p] of Object.entries(data.presets)) {
        const one = clone(defaults) as Plain;
        merge(one, p, defaults);
        next[n] = one as T;
      }
      presets.value = next;
    }
  }

  return { settings, presetNames, savePreset, loadPreset, deletePreset, reset, exportJson, importJson };
}

export type ToolSettings = ReturnType<typeof useToolSettings>;

export function downloadText(name: string, text: string, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((c) => {
    const s = c === null || c === undefined ? '' : String(c);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface SettingsControl {
  settings: { throttle?: number; confirmOver?: number; [key: string]: unknown };
  presetNames: { value: string[] };
  savePreset: (name: string) => void;
  loadPreset: (name: string) => void;
  deletePreset: (name: string) => void;
  reset: () => void;
  exportJson: () => void;
  importJson: (file: File) => Promise<void>;
}
