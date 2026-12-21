import { HighlightStyle, StreamLanguage, type StringStream } from '@codemirror/language';
import { tags } from '@lezer/highlight';

export type CodeLang = 'sparql' | 'lua' | 'js' | 'json' | 'css' | 'plain';

const SPARQL_KW = /^(?:select|distinct|reduced|where|optional|filter|union|minus|graph|service|bind|values|as|order|by|asc|desc|limit|offset|group|having|prefix|base|construct|describe|ask|from|named|not|exists|in|a|true|false|count|sum|min|max|avg|sample|group_concat|separator|lang|langmatches|str|regex|contains|strstarts|strends|lcase|ucase|bound|if|coalesce|year|month|day|now|iri|uri|datatype|isiri|isliteral)\b/i;
const LUA_KW = /^(?:and|break|do|else|elseif|end|false|for|function|goto|if|in|local|nil|not|or|repeat|return|then|true|until|while)\b/;
const JS_KW = /^(?:break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|function|if|import|in|instanceof|let|new|null|return|super|switch|this|throw|true|try|typeof|undefined|var|void|while|await|async|of)\b/;

interface S { block: 'none' | 'lua-comment' | 'lua-string' | 'js-comment' | 'css-comment' }

function str(stream: StringStream, q: string): string {
  let esc = false;
  let c: string | void;
  while ((c = stream.next()) != null) {
    if (c === q && !esc) break;
    esc = !esc && c === '\\';
  }
  return 'string';
}

function sparql(stream: StringStream): string | null {
  if (stream.eatSpace()) return null;
  if (stream.match('#')) { stream.skipToEnd(); return 'comment'; }
  if (stream.match(/^<[^<>\s]*>/)) return 'link';
  if (stream.match(/^[?$][\w]+/)) return 'variableName';
  if (stream.match(/^"""/)) { stream.skipTo('"""') ? stream.match('"""') : stream.skipToEnd(); return 'string'; }
  const q = stream.peek();
  if (q === '"' || q === "'") { stream.next(); return str(stream, q); }
  if (stream.match(/^@[a-z]+(?:-[a-z0-9]+)*/i)) return 'meta';
  if (stream.match(/^[A-Za-z_][\w-]*:[\w\-.]*/)) return 'typeName';
  if (stream.match(/^\d+(?:\.\d+)?/)) return 'number';
  if (stream.match(SPARQL_KW)) return 'keyword';
  if (stream.match(/^[\w-]+/)) return null;
  stream.next();
  return 'punctuation';
}

function lua(stream: StringStream, s: S): string | null {
  if (s.block === 'lua-comment') { if (stream.skipTo(']]')) { stream.match(']]'); s.block = 'none'; } else stream.skipToEnd(); return 'comment'; }
  if (s.block === 'lua-string') { if (stream.skipTo(']]')) { stream.match(']]'); s.block = 'none'; } else stream.skipToEnd(); return 'string'; }
  if (stream.eatSpace()) return null;
  if (stream.match(/^--\[=*\[/)) { s.block = 'lua-comment'; return lua(stream, s); }
  if (stream.match('--')) { stream.skipToEnd(); return 'comment'; }
  if (stream.match(/^\[=*\[/)) { s.block = 'lua-string'; return lua(stream, s); }
  const q = stream.peek();
  if (q === '"' || q === "'") { stream.next(); return str(stream, q); }
  if (stream.match(/^0x[\da-f]+|^\d+(?:\.\d+)?(?:e[+-]?\d+)?/i)) return 'number';
  if (stream.match(LUA_KW)) return 'keyword';
  if (stream.match(/^(?:mw|string|table|math|os|require|pairs|ipairs|tostring|tonumber|type|error|pcall|select|next|unpack)\b/)) return 'standard';
  if (stream.match(/^[A-Za-z_]\w*/)) return 'variableName';
  stream.next();
  return 'operator';
}

function js(stream: StringStream, s: S): string | null {
  if (s.block === 'js-comment') { if (stream.skipTo('*/')) { stream.match('*/'); s.block = 'none'; } else stream.skipToEnd(); return 'comment'; }
  if (stream.eatSpace()) return null;
  if (stream.match('/*')) { s.block = 'js-comment'; return js(stream, s); }
  if (stream.match('//')) { stream.skipToEnd(); return 'comment'; }
  const q = stream.peek();
  if (q === '"' || q === "'" || q === '`') { stream.next(); return str(stream, q); }
  if (stream.match(/^\d+(?:\.\d+)?/)) return 'number';
  if (stream.match(JS_KW)) return 'keyword';
  if (stream.match(/^[A-Za-z_$][\w$]*/)) return 'variableName';
  stream.next();
  return 'operator';
}

function css(stream: StringStream, s: S): string | null {
  if (s.block === 'css-comment') { if (stream.skipTo('*/')) { stream.match('*/'); s.block = 'none'; } else stream.skipToEnd(); return 'comment'; }
  if (stream.eatSpace()) return null;
  if (stream.match('/*')) { s.block = 'css-comment'; return css(stream, s); }
  const q = stream.peek();
  if (q === '"' || q === "'") { stream.next(); return str(stream, q); }
  if (stream.match(/^#[\da-f]{3,8}\b|^-?\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|vh|vw)?/i)) return 'number';
  if (stream.match(/^[\w-]+(?=\s*:)/)) return 'propertyName';
  if (stream.match(/^[.#]?[\w-]+/)) return 'typeName';
  stream.next();
  return 'punctuation';
}

const make = (fn: (s: StringStream, st: S) => string | null, name: string, comment?: string) =>
  StreamLanguage.define<S>({ name, startState: () => ({ block: 'none' }), token: fn, languageData: comment ? { commentTokens: { line: comment } } : {} });

export const LANGS: Record<Exclude<CodeLang, 'plain'>, StreamLanguage<S>> = {
  sparql: make((st) => sparql(st), 'sparql', '#'),
  lua: make(lua, 'lua', '--'),
  js: make(js, 'javascript', '//'),
  json: make(js, 'json'),
  css: make(css, 'css'),
};

export const codeStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--wi-code-comment, #6b7280)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--wi-code-keyword, #7c3aed)', fontWeight: '600' },
  { tag: tags.string, color: 'var(--wi-code-string, #047857)' },
  { tag: tags.number, color: 'var(--wi-code-number, #b45309)' },
  { tag: [tags.variableName], color: 'var(--wi-code-var, #1d4ed8)' },
  { tag: [tags.typeName, tags.propertyName], color: 'var(--wi-code-type, #be185d)' },
  { tag: [tags.link, tags.meta], color: 'var(--wi-code-link, #0e7490)' },
  { tag: tags.standard(tags.name), color: 'var(--wi-code-std, #0369a1)' },
]);
