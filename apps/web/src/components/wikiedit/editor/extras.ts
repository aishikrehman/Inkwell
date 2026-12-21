import { EditorSelection, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { foldService } from '@codemirror/language';
import { braces, type Brace } from '../ribbon/templates';

const HEAD = /^(={1,6})[^=].*?\1\s*$/;

export const braceField = StateField.define<Brace[]>({
  create: (s) => braces(s.doc.toString()),
  update: (v, tr) => (tr.docChanged ? braces(tr.state.doc.toString()) : v),
});

function headingLevel(text: string): number {
  const m = HEAD.exec(text);
  return m ? m[1].length : 0;
}

function sectionFold(state: EditorState, from: number, to: number): { from: number; to: number } | null {
  const line = state.doc.lineAt(from);
  const level = headingLevel(line.text);
  if (!level) return null;
  let end = state.doc.length;
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    const lv = l.text.startsWith('=') ? headingLevel(l.text) : 0;
    if (lv && lv <= level) { end = l.from - 1; break; }
  }
  while (end > to && /\s/.test(state.sliceDoc(end - 1, end))) end--;
  return end > to ? { from: to, to: end } : null;
}

function tableFold(state: EditorState, from: number, to: number): { from: number; to: number } | null {
  const line = state.doc.lineAt(from);
  if (!/^\s*\{\|/.test(line.text)) return null;
  let depth = 0;
  for (let n = line.number; n <= state.doc.lines; n++) {
    const l = state.doc.line(n).text;
    if (/^\s*\{\|/.test(l)) depth++;
    else if (/^\s*\|\}/.test(l)) {
      depth--;
      if (!depth) {
        const end = state.doc.line(n).from - 1;
        return end > to ? { from: to, to: end } : null;
      }
    }
  }
  return null;
}

function templateFold(state: EditorState, from: number, to: number): { from: number; to: number } | null {
  let best: Brace | null = null;
  for (const b of state.field(braceField)) {
    if (b.from < from || b.from > to || b.to <= to + 1) continue;
    if (!best || b.from < best.from) best = b;
  }
  if (!best) return null;
  const end = best.to - (best.kind === 'argument' ? 3 : 2);
  return end > to ? { from: to, to: end } : null;
}

export const wikiFolding = foldService.of((state, from, to) => sectionFold(state, from, to) || tableFold(state, from, to) || templateFold(state, from, to));

const matchMark = Decoration.mark({ class: 'cm-we-match' });

function pairAt(state: EditorState, pos: number): Brace | null {
  let best: Brace | null = null;
  for (const b of state.field(braceField)) {
    const w = b.kind === 'argument' ? 3 : 2;
    const onOpen = pos >= b.from && pos <= b.from + w;
    const onClose = pos >= b.to - w && pos <= b.to;
    if ((onOpen || onClose) && (!best || b.to - b.from < best.to - best.from)) best = b;
  }
  return best;
}

const matchField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    if (!tr.docChanged && !tr.selection) return v;
    const sel = tr.state.selection.main;
    if (!sel.empty) return Decoration.none;
    const b = pairAt(tr.state, sel.head);
    if (!b) return Decoration.none;
    const w = b.kind === 'argument' ? 3 : 2;
    return Decoration.set([matchMark.range(b.from, b.from + w), matchMark.range(b.to - w, b.to)]);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function jumpToMatchingTemplate(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const b = pairAt(view.state, pos);
  if (!b) return false;
  const w = b.kind === 'argument' ? 3 : 2;
  const target = pos <= b.from + w ? b.to : b.from;
  view.dispatch({ selection: EditorSelection.cursor(target), scrollIntoView: true });
  return true;
}

export function selectTemplate(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  let best: Brace | null = null;
  for (const b of view.state.field(braceField)) if (b.kind === 'template' && pos >= b.from && pos <= b.to && (!best || b.to - b.from < best.to - best.from)) best = b;
  if (!best) return false;
  view.dispatch({ selection: EditorSelection.range(best.from, best.to), scrollIntoView: true });
  return true;
}

export const templateMatching: Extension = [braceField, matchField];
