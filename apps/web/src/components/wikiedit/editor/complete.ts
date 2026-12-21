import { snippet, startCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { get, post } from '@/lib/api';
import { t } from '@/lib/i18n';

interface Hit { title: string; name: string; description: string }
interface Param { name: string; label: string; required: boolean; suggested: boolean; deprecated: boolean | string; aliases: string[] }
interface Info { params: Param[]; paramOrder: string[]; format: string | null; description: string }
interface Ns { template: string; file: string; user: string; category: string }
interface Ext { math?: boolean; syntaxhighlight?: boolean; chart?: boolean; timeline?: boolean }

const memo = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    memo.set(key, p);
    p.catch(() => memo.delete(key));
    if (memo.size > 400) memo.delete(memo.keys().next().value as string);
  }
  return p;
}

const enc = encodeURIComponent;
const nsOf = (wiki: string) => once<Ns>(`ns:${wiki}`, () => get<Ns>(`/api/wikiedit/templates/ns?wiki=${enc(wiki)}`));
const extOf = (wiki: string) => once<Ext>(`ext:${wiki}`, () => get<Ext>(`/api/wikiedit/extensions?wiki=${enc(wiki)}`));
const searchOf = (wiki: string, q: string) => once<Hit[]>(`tpl:${wiki}:${q}`, () => get<Hit[]>(`/api/wikiedit/templates/search?wiki=${enc(wiki)}&q=${enc(q)}`));
const suggestOf = (wiki: string, q: string) => once<{ titles: string[] }>(`sug:${wiki}:${q}`, () => get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${enc(wiki)}&q=${enc(q)}`));
function dataOf(wiki: string, names: string[]): Promise<Record<string, Info>> {
  const key = `td:${wiki}:${names.join('|')}`;
  return once(key, () => post<Record<string, Info>>('/api/wikiedit/templates/data', { wiki, titles: names }));
}

const safe = (s: string) => !/[#$]\{/.test(s) && !s.includes('\n');

export function templateSnippet(name: string, info: Info | null | undefined): string {
  const order = info?.paramOrder?.length ? info.paramOrder : (info?.params || []).map((p) => p.name);
  const wanted = order
    .map((n) => info!.params.find((p) => p.name === n))
    .filter((p): p is Param => !!p && !p.deprecated && (p.required || p.suggested) && safe(p.name));
  const block = !!info?.format && (info.format === 'block' || info.format.includes('\n'));
  if (!wanted.length) return `${name}}}\${0}`;
  let n = 0;
  let positional = 0;
  const parts = wanted.map((p) => {
    n++;
    if (/^\d+$/.test(p.name) && Number(p.name) === positional + 1) {
      positional++;
      return block ? `\n| \${${n}}` : `|\${${n}}`;
    }
    return block ? `\n| ${p.name} = \${${n}}` : `|${p.name}=\${${n}}`;
  });
  return `${name}${parts.join('')}${block ? '\n' : ''}}}\${0}`;
}

function applySnippet(tpl: string, eat: RegExp | null = null) {
  return (view: EditorView, c: Completion, from: number, to: number) => {
    let end = to;
    if (eat) {
      const after = view.state.sliceDoc(to, to + 4);
      const m = eat.exec(after);
      if (m) end = to + m[0].length;
    }
    snippet(tpl)(view, c, from, end);
  };
}

const PARSER_FUNCTIONS: [string, string][] = [
  ['#if', '#if:${1}|${2}|${3}}}${0}'],
  ['#ifeq', '#ifeq:${1}|${2}|${3}|${4}}}${0}'],
  ['#switch', '#switch:${1}\n| ${2} = ${3}\n| #default = ${4}\n}}${0}'],
  ['#ifexist', '#ifexist:${1}|${2}|${3}}}${0}'],
  ['#ifexpr', '#ifexpr:${1}|${2}|${3}}}${0}'],
  ['#iferror', '#iferror:${1}|${2}|${3}}}${0}'],
  ['#expr', '#expr:${1}}}${0}'],
  ['#time', '#time:${1}|${2}}}${0}'],
  ['#timel', '#timel:${1}|${2}}}${0}'],
  ['#titleparts', '#titleparts:${1}|${2}}}${0}'],
  ['#rel2abs', '#rel2abs:${1}}}${0}'],
  ['#tag', '#tag:${1}|${2}}}${0}'],
  ['#invoke', '#invoke:${1}|${2}}}${0}'],
  ['#language', '#language:${1}}}${0}'],
  ['#formatdate', '#formatdate:${1}}}${0}'],
  ['#property', '#property:${1}}}${0}'],
  ['#statements', '#statements:${1}}}${0}'],
];

const VARIABLES = ['PAGENAME', 'FULLPAGENAME', 'BASEPAGENAME', 'SUBPAGENAME', 'ROOTPAGENAME', 'TALKPAGENAME', 'NAMESPACE', 'SITENAME', 'CURRENTYEAR', 'CURRENTMONTHNAME', 'CURRENTDAY', 'CURRENTTIMESTAMP', 'REVISIONID', 'NUMBEROFARTICLES', '!', '='];
const MAGIC_FNS: [string, string][] = [
  ['DEFAULTSORT', 'DEFAULTSORT:${1}}}${0}'],
  ['DISPLAYTITLE', 'DISPLAYTITLE:${1}}}${0}'],
  ['lc', 'lc:${1}}}${0}'],
  ['uc', 'uc:${1}}}${0}'],
  ['ucfirst', 'ucfirst:${1}}}${0}'],
  ['formatnum', 'formatnum:${1}}}${0}'],
  ['urlencode', 'urlencode:${1}}}${0}'],
  ['fullurl', 'fullurl:${1}}}${0}'],
  ['subst', 'subst:${1}}}${0}'],
];

const SWITCHES = ['NOTOC', 'FORCETOC', 'TOC', 'NOEDITSECTION', 'NEWSECTIONLINK', 'NONEWSECTIONLINK', 'NOGALLERY', 'HIDDENCAT', 'INDEX', 'NOINDEX', 'STATICREDIRECT', 'DISAMBIG', 'EXPECTUNUSEDCATEGORY', 'NOTITLECONVERT', 'NOCONTENTCONVERT'];

interface TagDef { label: string; tpl: string; need?: keyof Ext; info: string }
const TAGS: TagDef[] = [
  { label: '<ref>', tpl: '<ref>${1}</ref>${0}', info: 'Reference' },
  { label: '<ref name="" />', tpl: '<ref name="${1}" />${0}', info: 'Reuse a named reference' },
  { label: '<ref name="">', tpl: '<ref name="${1}">${2}</ref>${0}', info: 'Named reference' },
  { label: '<references />', tpl: '<references />${0}', info: 'List of references' },
  { label: '<nowiki>', tpl: '<nowiki>${1}</nowiki>${0}', info: 'Show wikitext as plain text' },
  { label: '<gallery>', tpl: '<gallery>\n${1}\n</gallery>${0}', info: 'Gallery' },
  { label: '<math>', tpl: '<math>${1}</math>${0}', need: 'math', info: 'Formula' },
  { label: '<math display="block">', tpl: '<math display="block">${1}</math>${0}', need: 'math', info: 'Formula' },
  { label: '<syntaxhighlight>', tpl: '<syntaxhighlight lang="${1}">\n${2}\n</syntaxhighlight>${0}', need: 'syntaxhighlight', info: 'Code block' },
  { label: '<code>', tpl: '<code>${1}</code>${0}', info: 'Code' },
  { label: '<pre>', tpl: '<pre>\n${1}\n</pre>${0}', info: 'Preformatted text' },
  { label: '<blockquote>', tpl: '<blockquote>\n${1}\n</blockquote>${0}', info: 'Quotation' },
  { label: '<poem>', tpl: '<poem>\n${1}\n</poem>${0}', info: 'Poem' },
  { label: '<small>', tpl: '<small>${1}</small>${0}', info: 'Small text' },
  { label: '<sup>', tpl: '<sup>${1}</sup>${0}', info: 'Superscript' },
  { label: '<sub>', tpl: '<sub>${1}</sub>${0}', info: 'Subscript' },
  { label: '<u>', tpl: '<u>${1}</u>${0}', info: 'Underline' },
  { label: '<s>', tpl: '<s>${1}</s>${0}', info: 'Strikethrough' },
  { label: '<br />', tpl: '<br />${0}', info: 'Line break' },
  { label: '<div>', tpl: '<div>${1}</div>${0}', info: 'Block' },
  { label: '<span>', tpl: '<span>${1}</span>${0}', info: 'Inline' },
  { label: '<noinclude>', tpl: '<noinclude>${1}</noinclude>${0}', info: 'Only on this page' },
  { label: '<includeonly>', tpl: '<includeonly>${1}</includeonly>${0}', info: 'Only where transcluded' },
  { label: '<onlyinclude>', tpl: '<onlyinclude>${1}</onlyinclude>${0}', info: 'Only this part is transcluded' },
  { label: '<templatestyles />', tpl: '<templatestyles src="${1}" />${0}', info: 'Template styles' },
  { label: '<templatedata>', tpl: '<templatedata>\n${1}\n</templatedata>${0}', info: 'TemplateData' },
  { label: '<!-- -->', tpl: '<!-- ${1} -->${0}', info: 'Hidden comment' },
];

const TABLES: [string, string, string][] = [
  ['{| wikitable', '{| class="wikitable"\n|+ ${1}\n! ${2} !! ${3}\n|-\n| ${4} || ${5}\n|}${0}', 'Table'],
  ['{| sortable', '{| class="wikitable sortable"\n|+ ${1}\n! ${2} !! ${3}\n|-\n| ${4} || ${5}\n|}${0}', 'Sortable table'],
  ['{| plain', '{|\n| ${1}\n|}${0}', 'Plain table'],
];

const SIGS: [string, string][] = [['~~~~', 'Signature and time'], ['~~~', 'Signature'], ['~~~~~', 'Time only']];

function fnSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\{\{#[\w]*$/);
  if (!m) return null;
  const from = m.from + 2;
  return {
    from,
    options: PARSER_FUNCTIONS.map(([label, tpl]) => ({ label, type: 'function', detail: t('Parser function'), apply: applySnippet(tpl, /^\}\}/) })),
    validFor: /^#\w*$/,
  };
}

function templateSource(wiki: () => string): CompletionSource {
  return async (ctx) => {
    const m = ctx.matchBefore(/(?<!\{)\{\{(?![#{])[^{}|\n[\]<>]*$/);
    if (!m) return null;
    const from = m.from + 2;
    const q = m.text.slice(2).replace(/^\s+/, '');
    const statics: Completion[] = [
      ...MAGIC_FNS.map(([label, tpl]) => ({ label, type: 'function', detail: t('Magic word'), apply: applySnippet(tpl, /^\}\}/), boost: -5 })),
      ...VARIABLES.map((v) => ({ label: v, type: 'variable', detail: t('Variable'), apply: applySnippet(`${v}}}\${0}`, /^\}\}/), boost: -10 })),
    ];
    if (!q) return ctx.explicit || m.text === '{{' ? { from, options: [...PARSER_FUNCTIONS.map(([label, tpl]) => ({ label, type: 'function', detail: t('Parser function'), apply: applySnippet(tpl, /^\}\}/) })), ...statics] } : null;
    const w = wiki();
    if (!w) return { from, options: statics };
    let hits: Hit[] = [];
    try {
      hits = await searchOf(w, q);
    } catch { return { from, options: statics }; }
    if (ctx.aborted) return null;
    const names = hits.map((h) => h.name).filter(safe).slice(0, 12);
    let data: Record<string, Info> = {};
    if (names.length) {
      try { data = await dataOf(w, names); } catch {}
    }
    if (ctx.aborted) return null;
    const options: Completion[] = names.map((name, i) => {
      const info = data[name];
      const need = (info?.params || []).filter((p) => p.required).length;
      return {
        label: name,
        type: 'class',
        detail: need ? t('{n} required', { n: need }) : t('Template'),
        info: hits[i]?.description || info?.description || undefined,
        apply: applySnippet(templateSnippet(name, info), /^\}\}/),
        boost: 20 - i,
      };
    });
    return { from, options: [...options, ...statics], filter: false };
  };
}

function linkSource(wiki: () => string): CompletionSource {
  return async (ctx) => {
    const m = ctx.matchBefore(/\[\[[^[\]|{}\n<>]*$/);
    if (!m) return null;
    const from = m.from + 2;
    const q = m.text.slice(2);
    const w = wiki();
    if (!w) return null;
    let ns: Ns = { template: 'Template', file: 'File', user: 'User', category: 'Category' };
    try { ns = await nsOf(w); } catch {}
    if (ctx.aborted) return null;
    const restart = (view: EditorView, _c: Completion, f: number, to: number, ins: string) => {
      view.dispatch({ changes: { from: f, to, insert: ins }, selection: { anchor: f + ins.length } });
      startCompletion(view);
    };
    if (!q.trim()) {
      return {
        from,
        options: [ns.category, ns.file, ns.template, ns.user].map((n, i) => ({ label: `${n}:`, type: 'namespace', boost: 4 - i, apply: (v: EditorView, c: Completion, f: number, to: number) => restart(v, c, f, to, `${n}:`) })),
      };
    }
    let titles: string[] = [];
    try { titles = (await suggestOf(w, q)).titles; } catch { return null; }
    if (ctx.aborted) return null;
    const lower = (s: string) => s.toLowerCase();
    const fileNs = [ns.file, 'File', 'Image'].map(lower);
    const catNs = [ns.category, 'Category'].map(lower);
    const options: Completion[] = titles.filter(safe).map((title, i) => {
      const prefix = lower(title.split(':')[0] || '');
      const isFile = title.includes(':') && fileNs.includes(prefix);
      const isCat = title.includes(':') && catNs.includes(prefix);
      const tpl = isFile ? `${title}|thumb|\${1}]]\${0}` : isCat ? `${title}]]\${0}` : `${title}\${1}]]\${0}`;
      return { label: title, type: isFile ? 'file' : isCat ? 'category' : 'page', boost: 20 - i, apply: applySnippet(tpl, /^\]\]/) };
    });
    return { from, options, filter: false };
  };
}

function tagSource(wiki: () => string): CompletionSource {
  return async (ctx) => {
    const m = ctx.matchBefore(/<[a-zA-Z!-]*$/);
    if (!m || (m.text.length < 2 && !ctx.explicit && m.text !== '<')) return null;
    const w = wiki();
    let ext: Ext = {};
    if (w) try { ext = await extOf(w); } catch {}
    if (ctx.aborted) return null;
    return {
      from: m.from,
      options: TAGS.filter((d) => !d.need || ext[d.need] !== false).map((d) => ({ label: d.label, type: 'keyword', detail: t(d.info), apply: applySnippet(d.tpl) })),
      validFor: /^<[a-zA-Z!-]*$/,
    };
  };
}

function tableSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\{\|$/);
  if (!m) return null;
  const line = ctx.state.doc.lineAt(m.from);
  if (line.from !== m.from) return null;
  return { from: m.from, options: TABLES.map(([label, tpl, info]) => ({ label, type: 'keyword', detail: t(info), apply: applySnippet(tpl) })), filter: false };
}

function switchSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/__[A-Z]*$/);
  if (!m) return null;
  return { from: m.from, options: SWITCHES.map((s) => ({ label: `__${s}__`, type: 'constant', detail: t('Behaviour switch'), apply: applySnippet(`__${s}__\${0}`, /^_{1,2}/) })), validFor: /^__[A-Z]*$/ };
}

function sigSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/~{2,5}$/);
  if (!m) return null;
  return { from: m.from, options: SIGS.map(([s, info], i) => ({ label: s, type: 'text', detail: t(info), boost: 3 - i })), filter: false };
}

export function wikiCompletions(wiki: () => string): CompletionSource[] {
  return [fnSource, templateSource(wiki), linkSource(wiki), tagSource(wiki), tableSource, switchSource, sigSource];
}
