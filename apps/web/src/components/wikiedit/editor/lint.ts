import { EditorSelection, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, hoverTooltip, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { post } from '@/lib/api';
import { t } from '@/lib/i18n';

export type Severity = 'error' | 'warning' | 'spelling';
export interface Problem { from: number; to: number; severity: Severity; message: string; fix?: string; line?: number }

const MAX = 300;
const MASK = /<!--[\s\S]*?(?:-->|$)|<(nowiki|pre|math|syntaxhighlight|source|score|templatedata|chem|ce|graph|mapframe|timeline)\b[^>]*?(?:\/>|>[\s\S]*?(?:<\/\1\s*>|$))/gi;

function masked(src: string, out: Problem[]): string {
  return src.replace(MASK, (m, tag: string | undefined, at: number) => {
    if (!tag && !m.endsWith('-->')) out.push({ from: at, to: at + 4, severity: 'error', message: t('This comment is never closed with -->') });
    else if (tag && !/\/>$/.test(m) && !new RegExp(`</${tag}\\s*>$`, 'i').test(m)) out.push({ from: at, to: at + tag.length + 1, severity: 'error', message: t('<{tag}> is never closed', { tag }) });
    return m.replace(/[^\n]/g, ' ');
  });
}

interface Open { kind: 't' | 'p' | 'l'; at: number; pipes: number[] }
const OPENER: Record<Open['kind'], string> = { t: '{{', p: '{{{', l: '[[' };
const CLOSER: Record<Open['kind'], string> = { t: '}}', p: '}}}', l: ']]' };

function params(src: string, o: Open, end: number, out: Problem[]) {
  const head = src.slice(o.at + 2, o.pipes[0] ?? end).trim();
  if (!head || head.startsWith('#') || /^[a-z]+:/i.test(head) && !/^(template|টেমপ্লেট):/i.test(head)) return;
  const seen = new Map<string, number>();
  const cuts = [...o.pipes, end];
  for (let i = 0; i < o.pipes.length; i++) {
    const seg = src.slice(cuts[i] + 1, cuts[i + 1]);
    const eq = seg.indexOf('=');
    if (eq < 0 || /\{\{|\[\[|</.test(seg.slice(0, eq))) continue;
    const name = seg.slice(0, eq).trim();
    if (!name) continue;
    if (seen.has(name)) {
      const from = cuts[i] + 1 + seg.indexOf(name);
      out.push({ from, to: from + name.length, severity: 'warning', message: t('The parameter "{name}" is given twice; only the last one is used', { name }) });
    } else seen.set(name, cuts[i]);
  }
}

export function lintWikitext(text: string): Problem[] {
  const out: Problem[] = [];
  const src = masked(text, out);
  const stack: Open[] = [];
  const unclosed = (o: Open) => out.push({ from: o.at, to: o.at + OPENER[o.kind].length, severity: 'error', message: t('{open} is never closed with {close}', { open: OPENER[o.kind], close: CLOSER[o.kind] }) });
  const close = (kind: Open['kind'], at: number, len: number) => {
    const idx = stack.map((s) => s.kind).lastIndexOf(kind);
    if (idx < 0) {
      out.push({ from: at, to: at + len, severity: 'error', message: t('{close} has no matching {open}', { open: OPENER[kind], close: CLOSER[kind] }) });
      return;
    }
    while (stack.length - 1 > idx) unclosed(stack.pop()!);
    const o = stack.pop()!;
    if (kind === 't') params(src, o, at, out);
  };
  for (let i = 0; i < src.length && out.length < MAX; i++) {
    const c = src[i];
    if (c === '{' && src[i + 1] === '{') {
      if (src[i + 2] === '{' && src[i + 3] !== '{') { stack.push({ kind: 'p', at: i, pipes: [] }); i += 2; }
      else { stack.push({ kind: 't', at: i, pipes: [] }); i += 1; }
    } else if (c === '}' && src[i + 1] === '}') {
      const top = stack[stack.length - 1];
      if (src[i + 2] === '}' && top?.kind === 'p') { close('p', i, 3); i += 2; }
      else { close('t', i, 2); i += 1; }
    } else if (c === '[' && src[i + 1] === '[') { stack.push({ kind: 'l', at: i, pipes: [] }); i += 1; }
    else if (c === ']' && src[i + 1] === ']') {
      if (stack.some((s) => s.kind === 'l')) { close('l', i, 2); i += 1; }
      else if (src[i + 2] !== ']') { close('l', i, 2); i += 1; }
    } else if (c === '|') {
      const top = stack[stack.length - 1];
      if (top?.kind === 't') top.pipes.push(i);
    }
  }
  for (const o of stack) unclosed(o);

  const refs: number[] = [];
  const REF = /<ref\b([^>]*?)(\/?)>|<\/ref\s*>/gi;
  for (let m = REF.exec(src); m; m = REF.exec(src)) {
    if (m[0][1] === '/') {
      if (!refs.length) out.push({ from: m.index, to: m.index + m[0].length, severity: 'error', message: t('</ref> has no matching <ref>') });
      else refs.pop();
    } else if (!m[2]) refs.push(m.index);
  }
  for (const at of refs) out.push({ from: at, to: at + 4, severity: 'error', message: t('<ref> is never closed with </ref>') });

  const tables: number[] = [];
  let pos = 0;
  for (const line of src.split('\n')) {
    const s = line.trimStart();
    const at = pos + line.length - s.length;
    if (s.startsWith('{|')) tables.push(at);
    else if (s.startsWith('|}')) {
      if (!tables.length) out.push({ from: at, to: at + 2, severity: 'error', message: t('|} has no matching {|') });
      else tables.pop();
    }
    const h = /^(=+)(.*?)(=+)[ \t]*$/.exec(line);
    if (h && line.length > 1) {
      if (!h[2].trim() && h[0].trim().length > 2) out.push({ from: pos, to: pos + line.length, severity: 'warning', message: t('Empty heading') });
      else if (h[1].length !== h[3].length) out.push({ from: pos, to: pos + line.length, severity: 'warning', message: t('The = signs on both sides of this heading do not match') });
    }
    pos += line.length + 1;
  }
  for (const at of tables) out.push({ from: at, to: at + 2, severity: 'error', message: t('{| is never closed with |}') });
  return out.slice(0, MAX).sort((a, b) => a.from - b.from);
}

const setProblems = StateEffect.define<{ kind: 'lint' | 'spell'; list: Problem[] }>();

interface LintState { lint: Problem[]; spell: Problem[]; deco: DecorationSet }

const MARK: Record<Severity, Decoration> = {
  error: Decoration.mark({ class: 'cm-wi-err' }),
  warning: Decoration.mark({ class: 'cm-wi-warn' }),
  spelling: Decoration.mark({ class: 'cm-wi-spell' }),
};

function build(doc: Text, list: Problem[]): DecorationSet {
  const len = doc.length;
  const ranges = list
    .map((p) => ({ from: Math.min(p.from, len), to: Math.min(Math.max(p.to, p.from + 1), len), p }))
    .filter((r) => r.to > r.from)
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map((r) => MARK[r.p.severity].range(r.from, r.to));
  return Decoration.set(ranges, true);
}

function mapList(list: Problem[], u: { mapPos: (pos: number, assoc?: number) => number }): Problem[] {
  return list.map((p) => ({ ...p, from: u.mapPos(p.from, 1), to: u.mapPos(p.to, -1) })).filter((p) => p.to > p.from);
}

const field = StateField.define<LintState>({
  create: () => ({ lint: [], spell: [], deco: Decoration.none }),
  update(v, tr) {
    let { lint, spell } = v;
    let changed = false;
    if (tr.docChanged) {
      lint = mapList(lint, tr.changes);
      spell = mapList(spell, tr.changes);
      changed = true;
    }
    for (const e of tr.effects) if (e.is(setProblems)) {
      if (e.value.kind === 'lint') lint = e.value.list;
      else spell = e.value.list;
      changed = true;
    }
    if (!changed) return v;
    return { lint, spell, deco: build(tr.state.doc, [...lint, ...spell]) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

export function problemsOf(view: EditorView): Problem[] {
  const s = view.state.field(field, false);
  if (!s) return [];
  return [...s.lint, ...s.spell].sort((a, b) => a.from - b.from).map((p) => ({ ...p, line: view.state.doc.lineAt(Math.min(p.from, view.state.doc.length)).number }));
}

const ignoreKey = (wiki: string) => `wi-spell-ignore:${wiki}`;
function ignored(wiki: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(ignoreKey(wiki)) || '[]') as string[]); } catch { return new Set(); }
}
function ignoreWord(wiki: string, word: string) {
  const s = ignored(wiki);
  s.add(word);
  localStorage.setItem(ignoreKey(wiki), JSON.stringify([...s].slice(-2000)));
}

export function wikiLint(opts: { wiki: () => string; spell: () => boolean; onChange: (list: Problem[]) => void }): Extension {
  const plugin = ViewPlugin.fromClass(class {
    lintTimer: ReturnType<typeof setTimeout> | undefined;
    spellTimer: ReturnType<typeof setTimeout> | undefined;
    seq = 0;
    constructor(readonly view: EditorView) { this.queue(true); }
    update(u: ViewUpdate) {
      if (u.docChanged) this.queue(false);
      if (u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(setProblems)))) opts.onChange(problemsOf(this.view));
    }
    queue(now: boolean) {
      clearTimeout(this.lintTimer);
      this.lintTimer = setTimeout(() => this.lint(), now ? 0 : 300);
      clearTimeout(this.spellTimer);
      this.spellTimer = setTimeout(() => void this.spell(), now ? 400 : 900);
    }
    lint() {
      this.view.dispatch({ effects: setProblems.of({ kind: 'lint', list: lintWikitext(this.view.state.doc.toString()) }) });
    }
    async spell() {
      const wiki = opts.wiki();
      if (!wiki || !opts.spell()) {
        if (this.view.state.field(field).spell.length) this.view.dispatch({ effects: setProblems.of({ kind: 'spell', list: [] }) });
        return;
      }
      const n = ++this.seq;
      const doc = this.view.state.doc;
      const text = doc.toString();
      try {
        const r = await post<{ hits: { from: number; to: number; word: string; fix: string }[] }>('/api/wikiedit/spell', { wiki, text });
        if (n !== this.seq || this.view.state.doc !== doc) return;
        const skip = ignored(wiki);
        const list: Problem[] = r.hits.filter((h) => !skip.has(h.word)).map((h) => ({ from: h.from, to: h.to, severity: 'spelling', message: t('Possible misspelling: {word}', { word: h.word }), fix: h.fix }));
        this.view.dispatch({ effects: setProblems.of({ kind: 'spell', list }) });
      } catch {}
    }
    destroy() { clearTimeout(this.lintTimer); clearTimeout(this.spellTimer); this.seq++; }
  });

  const tip = hoverTooltip((view, pos) => {
    const s = view.state.field(field, false);
    if (!s) return null;
    const hits = [...s.lint, ...s.spell].filter((p) => p.from <= pos && p.to >= pos);
    if (!hits.length) return null;
    return {
      pos: Math.min(...hits.map((h) => h.from)),
      end: Math.max(...hits.map((h) => h.to)),
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-wi-tip';
        for (const h of hits) {
          const row = document.createElement('div');
          row.className = `cm-wi-tip-row is-${h.severity}`;
          const icon = document.createElement('i');
          icon.className = `ti ti-${h.severity === 'error' ? 'circle-x' : h.severity === 'warning' ? 'alert-triangle' : 'abc'}`;
          icon.setAttribute('aria-hidden', 'true');
          const msg = document.createElement('span');
          msg.textContent = h.message;
          row.append(icon, msg);
          if (h.severity === 'spelling' && h.fix !== undefined) {
            const word = view.state.sliceDoc(h.from, h.to);
            const fixBtn = document.createElement('button');
            fixBtn.type = 'button';
            fixBtn.className = 'cm-wi-tip-btn is-main';
            fixBtn.textContent = h.fix;
            fixBtn.title = t('Change to {word}', { word: h.fix });
            fixBtn.onclick = () => {
              view.dispatch({ changes: { from: h.from, to: h.to, insert: h.fix! }, selection: EditorSelection.cursor(h.from + h.fix!.length), userEvent: 'input.spell' });
              view.focus();
            };
            const skip = document.createElement('button');
            skip.type = 'button';
            skip.className = 'cm-wi-tip-btn';
            skip.textContent = t('Ignore');
            skip.onclick = () => {
              ignoreWord(opts.wiki(), word);
              const st = view.state.field(field);
              view.dispatch({ effects: setProblems.of({ kind: 'spell', list: st.spell.filter((p) => view.state.sliceDoc(p.from, p.to) !== word) }) });
              view.focus();
            };
            row.append(fixBtn, skip);
          }
          dom.append(row);
        }
        return { dom };
      },
    };
  }, { hoverTime: 250 });

  return [field, plugin, tip, lintTheme];
}

const lintTheme = EditorView.baseTheme({
  '.cm-wi-err': { textDecoration: 'underline wavy #d93025', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-wi-warn': { textDecoration: 'underline wavy #e37400', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-wi-spell': { textDecoration: 'underline wavy #1a73e8', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '&dark .cm-wi-err': { textDecorationColor: '#ff8a80' },
  '&dark .cm-wi-warn': { textDecorationColor: '#fdd663' },
  '&dark .cm-wi-spell': { textDecorationColor: '#8ab4f8' },
  '.cm-tooltip.cm-tooltip-hover:has(.cm-wi-tip)': { border: '1px solid var(--z-border, #dadce0)', borderRadius: '10px', boxShadow: '0 4px 16px rgba(0,0,0,.14)', background: 'var(--z-surface, #fff)', overflow: 'hidden' },
  '.cm-wi-tip': { display: 'flex', flexDirection: 'column', gap: '2px', padding: '6px', maxWidth: '26rem', fontFamily: "'Google Sans', system-ui, sans-serif", fontSize: '13px' },
  '.cm-wi-tip-row': { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 6px', flexWrap: 'wrap' },
  '.cm-wi-tip-row.is-error i': { color: '#d93025' },
  '.cm-wi-tip-row.is-warning i': { color: '#e37400' },
  '.cm-wi-tip-row.is-spelling i': { color: '#1a73e8' },
  '.cm-wi-tip-row span': { flex: '1 1 12rem' },
  '.cm-wi-tip-btn': { border: '1px solid var(--z-border, #dadce0)', background: 'transparent', color: 'inherit', borderRadius: '999px', padding: '2px 10px', font: 'inherit', cursor: 'pointer' },
  '.cm-wi-tip-btn.is-main': { background: '#e8f0fe', borderColor: '#aecbfa', color: '#174ea6', fontWeight: '600' },
  '&dark .cm-wi-tip-btn.is-main': { background: '#1f3a5f', borderColor: '#3c5a85', color: '#d2e3fc' },
});

const pairs = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects) if (e.is(addPair)) v = v.update({ add: [Decoration.mark({}).range(e.value.from, e.value.to)] });
    if (tr.selection) {
      const head = tr.state.selection.main.head;
      v = v.update({ filter: (from, to) => head >= from - 0 && head <= to && to > from });
    }
    return v;
  },
});
const addPair = StateEffect.define<{ from: number; to: number }>();

function closerAt(view: EditorView, pos: number): { from: number; to: number } | null {
  let hit: { from: number; to: number } | null = null;
  view.state.field(pairs).between(pos, pos, (from, to) => { if (from === pos) hit = { from, to }; });
  return hit;
}

function quoteRunsBefore(line: string): number {
  return (line.match(/'{2,}/g) || []).length;
}

const autoClose = EditorView.inputHandler.of((view, from, to, text) => {
  if (text.length !== 1 || from !== to || view.state.selection.ranges.length > 1) return false;
  const doc = view.state.doc;
  const before = doc.sliceString(Math.max(0, from - 40), from);
  const after = doc.sliceString(from, Math.min(doc.length, from + 8));
  const put = (insert: string, cursor: number, close: number) => {
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + cursor),
      effects: close > 0 ? addPair.of({ from: from + cursor, to: from + cursor + close }) : [],
      userEvent: 'input.type',
      scrollIntoView: true,
    });
    return true;
  };
  if (text === "'") {
    const line = doc.lineAt(from);
    const head = doc.sliceString(line.from, from);
    const m = /'+$/.exec(head);
    const run = m ? m[0].length : 0;
    const next = /^'+/.exec(after)?.[0].length ?? 0;
    if (run === 1 && next === 0 && quoteRunsBefore(head.slice(0, -1)) % 2 === 0 && !/\w'$/.test(head)) return put("'''", 1, 2);
    if (run >= 2 && run === next && run < 5 && closerAt(view, from)) return put("''", 1, run + 1);
  }
  if ((text === '}' || text === ']' || text === "'") && after[0] === text) {
    const pair = closerAt(view, from);
    if (pair) {
      view.dispatch({ selection: EditorSelection.cursor(from + 1), userEvent: 'select' });
      return true;
    }
  }
  if (text === '{' && before.endsWith('{{') && after.startsWith('}}') && !before.endsWith('{{{')) return put('{}', 1, 3);
  if (text === '{' && before.endsWith('{') && !before.endsWith('{{')) return put('{}}', 1, 2);
  if (text === '[' && before.endsWith('[') && !before.endsWith('[[')) return put('[]]', 1, 2);
  if (text === '>' && /<ref(\s[^<>\/]*)?$/i.test(before)) return put('></ref>', 1, 6);
  return false;
});

const closeBackspace = EditorView.domEventHandlers({
  keydown(e, view) {
    if (e.key !== 'Backspace' || e.ctrlKey || e.metaKey || e.altKey) return false;
    const r = view.state.selection.main;
    if (!r.empty || view.state.selection.ranges.length > 1) return false;
    const pair = closerAt(view, r.head);
    if (!pair) return false;
    const before = view.state.sliceDoc(Math.max(0, r.head - 2), r.head);
    const close = view.state.sliceDoc(pair.from, pair.to);
    const open = close === '}}' ? '{{' : close === ']]' ? '[[' : close === '}}}' ? '{{{' : /^'+$/.test(close) ? close : '';
    if (!open || !before.endsWith(open.slice(-2)) || pair.from !== r.head) return false;
    const len = open.length;
    if (view.state.sliceDoc(r.head - len, r.head) !== open) return false;
    e.preventDefault();
    view.dispatch({ changes: { from: r.head - len, to: pair.to }, selection: EditorSelection.cursor(r.head - len), userEvent: 'delete.backward' });
    return true;
  },
});

export const autoPairs: Extension = [pairs, autoClose, closeBackspace];
