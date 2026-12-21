export interface Caps { templateSandbox: boolean; console: boolean; scribunto: boolean }
export interface StudioPage { title: string; kind: 'template' | 'module'; exists: boolean; revid: number | null; code: string; doc: { title: string; exists: boolean; revid: number | null; text: string }; templateData: string | null; params: string[] }
export type Rule =
  | { type: 'rename'; from: string; to: string }
  | { type: 'merge'; from: string[]; to: string; sep: string }
  | { type: 'remove'; name: string; onlyEmpty: boolean }
  | { type: 'default'; name: string; value: string };

export function setTdBlock(text: string, json: string): string {
  const block = `<templatedata>\n${json.trim()}\n</templatedata>`;
  const re = /<templatedata\s*>[\s\S]*?<\/templatedata\s*>/i;
  if (re.test(text)) return text.replace(re, () => block);
  return `${text.replace(/\s+$/, '')}${text.trim() ? '\n\n' : ''}${block}\n`;
}

export function tdFromParams(params: string[], old: string | null): string {
  let base: { params?: Record<string, unknown>; paramOrder?: string[]; description?: string; format?: string } = {};
  try { base = old ? JSON.parse(old) : {}; } catch { base = {}; }
  const out: Record<string, unknown> = { description: base.description ?? '', params: { ...(base.params || {}) }, format: base.format ?? 'inline' };
  const p = out.params as Record<string, unknown>;
  for (const n of params) if (!p[n]) p[n] = { label: '', description: '', type: 'unknown' };
  out.paramOrder = Object.keys(p);
  return JSON.stringify(out, null, '\t');
}

export function ruleText(r: Rule): string {
  if (r.type === 'rename') return `${r.from} → ${r.to}`;
  if (r.type === 'merge') return `${r.from.join(' + ')} → ${r.to}`;
  if (r.type === 'remove') return `− ${r.name}${r.onlyEmpty ? ' (∅)' : ''}`;
  return `+ ${r.name} = ${r.value}`;
}

export function changedBlock(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { removed: a.slice(start, a.length - end), added: b.slice(start, b.length - end) };
}
