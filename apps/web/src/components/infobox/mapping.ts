import { readStore, writeStore } from '@/lib/store';

export type Format = 'auto' | 'plain' | 'date' | 'item' | 'quantity' | 'image' | 'coord';
export type DateStyle = 'long' | 'iso' | 'year';
export interface Field { property: string; format: Format; max?: number; link?: boolean; unit?: boolean; style?: DateStyle; template?: string }
export type Mapping = Record<string, Record<string, Field>>;

export interface Suggestion { property: string; format: Format; label: string; from: 'maps' | 'search' }
export interface ParamInfo { name: string; label: string; description: string; type: string; aliases: string[]; suggestion: Suggestion | null }
export interface TemplateInfo { title: string; missing: boolean; source: 'templatedata' | 'wikitext' | 'none'; params: ParamInfo[] }

export const FORMATS: { value: Format; label: string; icon: string }[] = [
  { value: 'auto', label: 'Automatic', icon: 'wand' },
  { value: 'plain', label: 'Plain text', icon: 'letter-case' },
  { value: 'date', label: 'Date', icon: 'calendar' },
  { value: 'item', label: 'Item label', icon: 'tag' },
  { value: 'quantity', label: 'Number with unit', icon: 'ruler-measure' },
  { value: 'image', label: 'Image file', icon: 'photo' },
  { value: 'coord', label: 'Coordinates', icon: 'map-pin' },
];

export const PROP_RE = /^P[1-9]\d*$/;

const key = (wiki: string) => `wi-infobox-map:${wiki}`;
const sourceKey = (wiki: string) => `wi-infobox-src:${wiki}`;

export function readMapping(wiki: string): Mapping {
  return wiki ? readStore<Mapping>(key(wiki), {}) : {};
}

export function writeMapping(wiki: string, m: Mapping): void {
  if (wiki) writeStore(key(wiki), m);
}

export function readSourcePage(wiki: string): string {
  return wiki ? readStore<string>(sourceKey(wiki), '') : '';
}

export function writeSourcePage(wiki: string, title: string): void {
  if (wiki) writeStore(sourceKey(wiki), title);
}

export function countFields(m: Mapping): number {
  return Object.values(m).reduce((n, p) => n + Object.keys(p).length, 0);
}

export function cleanField(f: Field): Field {
  const out: Field = { property: f.property.trim().toUpperCase(), format: f.format };
  if (f.max && f.max > 1) out.max = Math.min(20, Math.floor(f.max));
  if (f.link === false) out.link = false;
  if (f.unit === false) out.unit = false;
  if (f.style && f.style !== 'long') out.style = f.style;
  if (f.template?.trim()) out.template = f.template.trim();
  return out;
}
