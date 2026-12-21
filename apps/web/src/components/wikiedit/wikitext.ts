import { HighlightStyle, StreamLanguage, type StringStream } from '@codemirror/language';
import { tags } from '@lezer/highlight';

interface State { comment: boolean; tpl: number; link: number; nowiki: boolean }

const TAG_RE = /^<\/?[a-zA-Z][\w-]*(?:\s[^<>]*)?\/?>/;
const TEXT_RE = /[^{}[\]<'|&_=~\n]/;

function token(stream: StringStream, s: State): string | null {
  if (s.comment) {
    if (stream.skipTo('-->')) { stream.match('-->'); s.comment = false; } else stream.skipToEnd();
    return 'comment';
  }
  if (s.nowiki) {
    if (stream.match(/^<\/nowiki\s*>/i)) { s.nowiki = false; return 'tag'; }
    if (!stream.skipTo('</')) stream.skipToEnd(); else if (!stream.match(/^<\/nowiki/i, false)) stream.next();
    return null;
  }
  if (stream.match('<!--')) { s.comment = true; return token(stream, s); }
  if (stream.sol()) {
    if (stream.match(/^(={1,6}).*\1\s*$/)) return 'heading';
    if (s.tpl === 0 && stream.match(/^(\{\||\|\}|\|-+|\|\+)/)) return 'table';
    if (stream.match(/^[*#:;]+/)) return 'list';
    if (stream.match(/^-{4,}/)) return 'list';
  }
  if (stream.match(/^<nowiki\s*>/i)) { s.nowiki = true; return 'tag'; }
  if (stream.match(/^<nowiki\s*\/>/i)) return 'tag';
  if (stream.match(/^\{\{\{[^{}|]*/)) return 'arg';
  if (stream.match(/^\}\}\}/)) return 'arg';
  if (stream.match(/^\{\{\s*[^|{}\n]*/)) { s.tpl++; return 'tpl'; }
  if (s.tpl > 0 && stream.match('}}')) { s.tpl--; return 'tpl'; }
  if (stream.match(/^\[\[[^\]|\n[]*/)) { s.link++; return 'link'; }
  if (s.link > 0 && stream.match(']]')) { s.link--; return 'link'; }
  if (stream.match(/^\[(?:https?:|ftp:)?\/\/[^\s\]]+/i)) return 'url';
  if (stream.match(/^https?:\/\/[^\s<>[\]{}|]+/i)) return 'url';
  if (stream.match(TAG_RE)) return 'tag';
  if (stream.match(/^'{5}/) || stream.match(/^'{3}/)) return 'strong';
  if (stream.match(/^'{2}/)) return 'em';
  if (stream.match(/^__[A-Z_]+__/)) return 'kw';
  if (stream.match(/^~{3,5}/)) return 'kw';
  if (stream.match(/^&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i)) return 'ent';
  if (s.tpl > 0 && stream.match(/^\|\s*[^|={}[\]\n]+?\s*=/)) return 'param';
  if ((s.tpl > 0 || s.link > 0) && stream.eat('|')) return 'sep';
  stream.next();
  stream.eatWhile(TEXT_RE);
  if (s.link > 0) return 'linkText';
  if (s.tpl > 0) return 'tplText';
  return null;
}

export const wikitext = StreamLanguage.define<State>({
  name: 'wikitext',
  startState: () => ({ comment: false, tpl: 0, link: 0, nowiki: false }),
  copyState: (s) => ({ ...s }),
  token,
  blankLine: (s) => { s.link = 0; },
  tokenTable: {
    comment: tags.comment,
    heading: tags.heading,
    table: tags.processingInstruction,
    list: tags.list,
    tag: tags.tagName,
    arg: tags.variableName,
    tpl: tags.macroName,
    tplText: tags.special(tags.string),
    link: tags.link,
    linkText: tags.labelName,
    url: tags.url,
    strong: tags.strong,
    em: tags.emphasis,
    kw: tags.keyword,
    ent: tags.character,
    param: tags.attributeName,
    sep: tags.separator,
  },
  languageData: { commentTokens: { block: { open: '<!--', close: '-->' } } },
});

export const wikitextStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--we-comment)', fontStyle: 'italic' },
  { tag: tags.heading, color: 'var(--we-heading)', fontWeight: '700' },
  { tag: tags.processingInstruction, color: 'var(--we-table)', fontWeight: '600' },
  { tag: tags.list, color: 'var(--we-table)', fontWeight: '600' },
  { tag: tags.tagName, color: 'var(--we-tag)' },
  { tag: tags.variableName, color: 'var(--we-arg)' },
  { tag: tags.macroName, color: 'var(--we-tpl)', fontWeight: '600' },
  { tag: tags.special(tags.string), color: 'var(--we-tpl-text)' },
  { tag: tags.attributeName, color: 'var(--we-param)' },
  { tag: tags.separator, color: 'var(--we-tpl)' },
  { tag: tags.link, color: 'var(--we-link)', fontWeight: '600' },
  { tag: tags.labelName, color: 'var(--we-link)' },
  { tag: tags.url, color: 'var(--we-url)' },
  { tag: tags.strong, fontWeight: '700', color: 'var(--we-quote)' },
  { tag: tags.emphasis, fontStyle: 'italic', color: 'var(--we-quote)' },
  { tag: tags.keyword, color: 'var(--we-kw)', fontWeight: '600' },
  { tag: tags.character, color: 'var(--we-kw)' },
]);
