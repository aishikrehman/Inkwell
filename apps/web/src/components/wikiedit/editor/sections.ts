export interface Section { index: number; level: number; title: string; from: number; to: number; line: number }

const HEADING = /^(={1,6})(.+?)\1[ \t]*(?:<!--.*?-->[ \t]*)*$/;

export function sections(text: string): Section[] {
  const out: Section[] = [];
  let pos = 0;
  let line = 1;
  let comment = false;
  for (const raw of text.split('\n')) {
    if (!comment) {
      const m = HEADING.exec(raw);
      if (m && m[2].trim()) out.push({ index: out.length + 1, level: m[1].length, title: plainTitle(m[2]), from: pos, to: text.length, line });
    }
    const open = raw.lastIndexOf('<!--');
    const close = raw.lastIndexOf('-->');
    if (open > close) comment = true;
    else if (close > open) comment = false;
    pos += raw.length + 1;
    line++;
  }
  for (let i = 0; i < out.length; i++) {
    const next = out.slice(i + 1).find((s) => s.level <= out[i].level);
    out[i].to = next ? next.from : text.length;
  }
  return out;
}

export function plainTitle(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/'{2,}/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function sectionAt(list: Section[], pos: number): number {
  let n = 0;
  for (const s of list) {
    if (s.from <= pos) n = s.index;
    else break;
  }
  return n;
}
