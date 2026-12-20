import type { MtEngine } from '@wi/shared';
import { config } from './config';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

async function mint(texts: string[], from: string, to: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < texts.length; i += 20) {
    const part = texts.slice(i, i + 20);
    const html = `<div>${part.map((t, k) => `<p id="t${k}">${esc(t)}</p>`).join('')}</div>`;
    let got: string[] | null = null;
    try {
      const res = await fetch(`https://cxserver.wikimedia.org/v2/translate/${from}/${to}/MinT`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': config.userAgent },
        body: JSON.stringify({ html }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = (await res.json()) as { contents?: string };
      if (data.contents) {
        const map = new Map<number, string>();
        for (const m of data.contents.matchAll(/<p[^>]*id="t(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) map.set(Number(m[1]), unesc(m[2]).trim());
        if (map.size === part.length) got = part.map((t, k) => map.get(k) || t);
      }
    } catch {}
    out.push(...(got || part));
  }
  return out;
}

async function google(texts: string[], from: string, to: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < texts.length; i += 5) {
    const part = texts.slice(i, i + 5);
    out.push(...(await Promise.all(part.map(async (t) => {
      try {
        const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(t)}`, { signal: AbortSignal.timeout(20_000) });
        const data = (await res.json()) as any[];
        return (data[0] as any[]).map((x) => x[0]).join('');
      } catch { return t; }
    }))));
    await sleep(250);
  }
  return out;
}

export async function translateTexts(texts: string[], from: string, to: string, engine: MtEngine): Promise<string[]> {
  if (!texts.length || engine === 'none' || from === to) return texts;
  return engine === 'google' ? google(texts, from, to) : mint(texts, from, to);
}

const NO_TRANSLATE = new Set(['name', 'image', 'file', 'image_size', 'image_upright', 'alt', 'class', 'style', 'titlestyle', 'groupstyle', 'liststyle', 'state', 'bodyclass', 'listclass', 'belowclass', 'aboveclass', 'navboxclass', 'bodystyle', 'abovestyle', 'belowstyle', 'basestyle', 'navbar', 'width', 'url', 'website', 'id']);
const LETTERS = /\p{L}/u;

type Slot = { kind: 'keep'; value: string } | { kind: 'link'; target: string; label: string };

function protect(text: string, slots: Slot[], keep: Set<string>): string {
  let s = text.replace(/\[\[([^|\]]+)\]\](\p{Ll}+)/gu, '[[$1|$1$2]]');
  s = s.replace(/\{\{\{[^{}]*\}\}\}/g, (m) => { slots.push({ kind: 'keep', value: m }); return `__T${slots.length - 1}__`; });
  for (let i = 0; i < 4; i++) s = s.replace(/\{\{(?:[^{}]|\{\{[^{}]*\}\})+\}\}/g, (m) => { slots.push({ kind: 'keep', value: m }); return `__T${slots.length - 1}__`; });
  s = s.replace(/<[^>]+>|&\w+;/g, (m) => { slots.push({ kind: 'keep', value: m }); return `__T${slots.length - 1}__`; });
  s = s.replace(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (m, target: string, label?: string) => {
    if (keep.has(target.trim().replace(/^:/, ''))) slots.push({ kind: 'keep', value: m });
    else slots.push({ kind: 'link', target: target.trim(), label: (label || target).trim() });
    return `__T${slots.length - 1}__`;
  });
  return s;
}

const SLOT_RE = /_{1,2}\s*T\s*(\d+)\s*_{1,2}/gi;

function unkeep(value: string, slots: Slot[]): string {
  let out = value;
  for (let i = 0; i < 6 && /__T\d+__/.test(out); i++) out = out.replace(/__T(\d+)__/g, (m, n: string) => { const s = slots[Number(n)]; return s && s.kind === 'keep' ? s.value : m; });
  return out;
}

function restore(text: string, slots: Slot[], linkText: Map<number, [string, string]>, categoryNs: string): string {
  return text.replace(SLOT_RE, (m, n: string) => {
    const slot = slots[Number(n)];
    if (!slot) return m;
    if (slot.kind === 'keep') return unkeep(slot.value, slots);
    let [target, label] = linkText.get(Number(n)) || [slot.target, slot.label];
    target = target.replace(/[[\]]/g, '').trim();
    label = label.replace(/[[\]]/g, '').trim();
    const cat = slot.target.match(/^:?([^:]+):/);
    if (cat && categoryNs && slot.target.toLowerCase().startsWith(cat[0].toLowerCase()) && /^:?category$/i.test(cat[1])) {
      target = target.replace(/^[^:]*:\s*/, `${categoryNs}:`);
    }
    return target.toLowerCase() === label.toLowerCase() || slot.label === slot.target ? `[[${target}]]` : `[[${target}|${label}]]`;
  }).trim();
}

export async function translateWikitext(content: string, opts: { from: string; to: string; engine: MtEngine; keep: Set<string>; categoryNs: string }): Promise<string> {
  if (opts.engine === 'none') return content;
  const lines = content.split('\n');
  const slots: Slot[] = [];
  const jobs: { line: number; prefix: string; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^[{}|!\s-]*$/.test(line)) continue;
    const param = line.match(/^(\s*\|\s*([\w -]+?)\s*=\s*)(.+)$/);
    const list = line.match(/^(\s*[*#:;]+\s*)(.+)$/);
    let prefix = '';
    let text = '';
    if (param) {
      if (NO_TRANSLATE.has(param[2].toLowerCase())) continue;
      prefix = param[1];
      text = param[3];
    } else if (list) {
      prefix = list[1];
      text = list[2];
    } else if (!/^\s*[|!{}<]/.test(line)) {
      prefix = line.match(/^\s*/)![0];
      text = line.trim();
    }
    if (!text || !LETTERS.test(text)) continue;
    const t = text.trim();
    if (t.startsWith('{{') && t.endsWith('}}') && !t.includes('[[')) continue;
    jobs.push({ line: i, prefix, text: protect(text, slots, opts.keep) });
  }
  const linkIdx: number[] = [];
  const texts = jobs.map((j) => j.text);
  slots.forEach((s, i) => { if (s.kind === 'link') { linkIdx.push(i); texts.push(s.target, s.label); } });
  const worth = texts.filter((t) => LETTERS.test(t.replace(/__T\d+__/g, ''))).length;
  if (!worth) return content;
  const done = await translateTexts(texts, opts.from, opts.to, opts.engine);
  const linkText = new Map<number, [string, string]>();
  linkIdx.forEach((idx, k) => linkText.set(idx, [done[jobs.length + 2 * k], done[jobs.length + 2 * k + 1]]));
  jobs.forEach((j, k) => { lines[j.line] = j.prefix + restore(done[k] || j.text, slots, linkText, opts.categoryNs); });
  return lines.join('\n');
}
