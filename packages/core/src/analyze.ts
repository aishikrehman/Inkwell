import type { AnalyzeResult, Change, ChangeKind, FixOptions, MissingPage } from '@wi/shared';
import { ALL_FIXES } from '@wi/shared';
import { existence, resolve, type Resolution } from './resolve';
import { NS, fullTitle, sourcePrefixes, splitTitle, type SiteInfo } from './sites';

export interface Context {
  source: SiteInfo;
  target: SiteInfo;
  wrappers: string[];
  skip?: { kind: ChangeKind; from: string }[];
}

export const LINK_RE = /\[\[([^\[\]|{}]+)(?:\|([^\[\]]*))?\]\]/g;
export const TEMPLATE_RE = /(?<!\{)(\{\{(?!\{)\s*)([^{}|#<>\[\]\n]+?)(\s*(?:\||\}\}))/g;
const LANG_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ucfirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function nameRe(name: string): string {
  const first = name.charAt(0);
  const head = first.toLowerCase() !== first.toUpperCase() ? `[${escapeRe(first.toLowerCase())}${escapeRe(first.toUpperCase())}]` : escapeRe(first);
  return head + escapeRe(name.slice(1)).replace(/\\? /g, '[ _]+');
}

export function wrapperRe(names: string[]): RegExp | null {
  if (!names.length) return null;
  return new RegExp(`(?<!\\{)\\{\\{(?!\\{)\\s*(?:${names.map(nameRe).join('|')})\\s*\\|((?:[^{}]|\\{\\{[^{}]*\\}\\})*)\\}\\}`, 'g');
}

export function splitParams(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; cur += two; i++; continue; }
    if ((two === '}}' || two === ']]') && depth > 0) { depth--; cur += two; i++; continue; }
    if (body[i] === '|' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += body[i];
  }
  out.push(cur);
  return out;
}

interface WrapperCall { positional: string[]; label: string | null }

export function readWrapper(body: string): WrapperCall {
  const positional: string[] = [];
  let label: string | null = null;
  for (const raw of splitParams(body)) {
    const eq = raw.indexOf('=');
    const named = eq > 0 && /^\s*[\w-]+\s*$/.test(raw.slice(0, eq));
    if (named) {
      const k = raw.slice(0, eq).trim().toLowerCase();
      if (k === 'lt' || k === 'label') label = raw.slice(eq + 1).trim() || null;
      continue;
    }
    const v = raw.trim();
    if (v && !LANG_CODE.test(v)) positional.push(v);
  }
  return { positional, label };
}

interface LinkRef { ns: number; rest: string; anchor: string; explicitSource: boolean; leadingColon: boolean }

export function parseLink(ctx: Context, raw: string): LinkRef | null {
  let t = raw.trim();
  const leadingColon = t.startsWith(':');
  if (leadingColon) t = t.slice(1).trim();
  let anchor = '';
  const hash = t.indexOf('#');
  if (hash === 0) return null;
  if (hash > 0) { anchor = t.slice(hash); t = t.slice(0, hash).trim(); }
  let explicitSource = false;
  const srcPrefixes = sourcePrefixes(ctx.target, ctx.source);
  const colon = t.indexOf(':');
  if (colon > 0) {
    const head = t.slice(0, colon).trim().toLowerCase();
    if (srcPrefixes.has(head)) {
      if (!leadingColon && ctx.target.interwiki.some((i) => i.language && i.prefix.toLowerCase() === head)) return null;
      explicitSource = true;
      t = t.slice(colon + 1).trim().replace(/^:/, '');
    } else if (!ctx.target.lookup.has(head) && ctx.target.interwiki.some((i) => i.prefix.toLowerCase() === head)) {
      return null;
    }
  }
  if (!t) return null;
  const { ns, rest } = splitTitle(explicitSource ? ctx.source : ctx.target, t);
  if (ns === NS.file || ns < 0) return null;
  return { ns, rest, anchor, explicitSource, leadingColon };
}

interface TemplateRef { rest: string; hadPrefix: boolean }

export function parseTemplate(ctx: Context, raw: string): TemplateRef | null {
  const t = raw.trim();
  if (!t || t.startsWith(':')) return null;
  const colon = t.indexOf(':');
  if (colon > 0) {
    const ns = ctx.target.lookup.get(t.slice(0, colon).trim().replace(/_/g, ' ').toLowerCase());
    if (ns !== NS.template) return null;
    return { rest: t.slice(colon + 1).trim(), hadPrefix: true };
  }
  if (/^[A-Z0-9_ ]+$/.test(t) && /[A-Z]/.test(t) && t.length > 1 && t === t.toUpperCase() && !/\s/.test(t)) return null;
  return { rest: t, hadPrefix: false };
}

const kindAllowed = (opts: FixOptions, kind: ChangeKind, viaRedirect: boolean): boolean => {
  if (kind === 'category') return viaRedirect ? opts.catsViaRedirect : opts.cats;
  if (kind === 'template' || kind === 'wrapper') return viaRedirect ? opts.templatesViaRedirect : opts.templates;
  return viaRedirect ? opts.linksViaRedirect : opts.links;
};

export async function analyze(content: string, ctx: Context, options: Partial<FixOptions> = {}): Promise<AnalyzeResult> {
  const opts: FixOptions = { ...ALL_FIXES, ...options };
  const { source, target } = ctx;
  const wantLinks = opts.links || opts.linksViaRedirect || opts.cats || opts.catsViaRedirect;
  const wantTemplates = opts.templates || opts.templatesViaRedirect;
  const wrapperNames = new Set(ctx.wrappers.map((w) => ucfirst(w.replace(/_/g, ' '))));
  const wRe = wantTemplates ? wrapperRe([...wrapperNames]) : null;

  const localChecks = new Set<string>();
  const sourceKeys = new Set<string>();
  const srcRest = (ns: number, rest: string) => (source.namespaces.get(ns)?.firstLetter ? ucfirst(rest) : rest);
  const linkKey = (l: LinkRef) => fullTitle(source, l.ns, srcRest(l.ns, l.rest));
  const localOf = (l: LinkRef) => fullTitle(target, l.ns, l.rest);
  const tmplLocal = (rest: string) => fullTitle(target, NS.template, rest);
  const tmplKey = (rest: string) => fullTitle(source, NS.template, srcRest(NS.template, rest));

  const links: LinkRef[] = [];
  if (wantLinks) {
    for (const m of content.matchAll(LINK_RE)) {
      const l = parseLink(ctx, m[1]);
      if (!l) continue;
      links.push(l);
      if (l.explicitSource) sourceKeys.add(linkKey(l));
      else localChecks.add(localOf(l));
    }
  }
  const templates: TemplateRef[] = [];
  if (wantTemplates) {
    for (const m of content.matchAll(TEMPLATE_RE)) {
      const t = parseTemplate(ctx, m[2]);
      if (!t || wrapperNames.has(ucfirst(t.rest))) continue;
      templates.push(t);
      localChecks.add(tmplLocal(t.rest));
    }
    if (wRe) for (const m of content.matchAll(wRe)) for (const p of readWrapper(m[1]).positional) sourceKeys.add(p);
  }

  if (!localChecks.size && !sourceKeys.size) return { text: content, changes: [], missing: [] };

  const local = await existence(target, [...localChecks]);
  const missingLocally = (title: string) => { const e = local.get(title); return !e?.exists || e.redirect; };
  for (const l of links) if (!l.explicitSource && missingLocally(localOf(l))) sourceKeys.add(linkKey(l));
  for (const t of templates) if (opts.renameAllTemplates || missingLocally(tmplLocal(t.rest))) sourceKeys.add(tmplKey(t.rest));

  const found: Map<string, Resolution> = sourceKeys.size ? await resolve(source, target, [...sourceKeys]) : new Map();

  const missing: MissingPage[] = [];
  const seenMissing = new Set<string>();
  for (const [title, r] of found) {
    if (r.target || seenMissing.has(r.sourceTitle)) continue;
    const { ns, rest } = splitTitle(source, r.sourceTitle);
    if (ns !== NS.template && ns !== NS.category && ns !== NS.module) continue;
    seenMissing.add(r.sourceTitle);
    missing.push({ title, resolved: r.sourceTitle, qid: r.qid, ns, suggested: fullTitle(target, ns, rest) });
  }

  const skipped = new Set((ctx.skip || []).map((x) => `${x.kind}\u0000${x.from}`));
  const isSkipped = (kind: ChangeKind, from: string) => skipped.has(`${kind}\u0000${from}`);
  const changes: Change[] = [];
  const seen = new Set<string>();
  const note = (c: Change) => {
    const k = `${c.kind}\u0000${c.from}\u0000${c.to}`;
    if (!seen.has(k)) { seen.add(k); changes.push(c); }
  };

  let text = content;
  if (wantLinks) {
    text = text.replace(LINK_RE, (whole, rawTarget: string, label: string | undefined) => {
      const l = parseLink(ctx, rawTarget);
      if (!l) return whole;
      const r = found.get(linkKey(l));
      if (!r?.target) return whole;
      const kind: ChangeKind = l.ns === NS.category ? 'category' : 'link';
      if (!kindAllowed(opts, kind, r.viaRedirect) || isSkipped(kind, linkKey(l))) return whole;
      const tNs = splitTitle(target, r.target).ns;
      const needsColon = (l.leadingColon || l.explicitSource) && (tNs === NS.category || tNs === NS.file);
      const newTarget = (needsColon ? ':' : '') + r.target + l.anchor;
      const next = label !== undefined ? `[[${newTarget}|${label}]]` : `[[${newTarget}]]`;
      if (next === whole) return whole;
      note({ kind, from: linkKey(l), to: r.target, viaRedirect: r.viaRedirect });
      return next;
    });
  }

  if (wantTemplates) {
    if (wRe) {
      text = text.replace(wRe, (whole, body: string) => {
        const call = readWrapper(body);
        for (const p of call.positional) {
          const r = found.get(p);
          if (!r?.target || !kindAllowed(opts, 'wrapper', r.viaRedirect) || isSkipped('wrapper', p)) continue;
          const other = call.positional.slice(0, 2).find((x) => x !== p);
          const label = call.label || other || null;
          const next = label && label !== r.target ? `[[${r.target}|${label}]]` : `[[${r.target}]]`;
          note({ kind: 'wrapper', from: p, to: r.target, viaRedirect: r.viaRedirect });
          return next;
        }
        return whole;
      });
    }
    text = text.replace(TEMPLATE_RE, (whole, prefix: string, name: string, suffix: string) => {
      const t = parseTemplate(ctx, name);
      if (!t || wrapperNames.has(ucfirst(t.rest))) return whole;
      const r = found.get(tmplKey(t.rest));
      if (!r?.target || !kindAllowed(opts, 'template', r.viaRedirect) || isSkipped('template', tmplKey(t.rest))) return whole;
      const split = splitTitle(target, r.target);
      if (split.ns !== NS.template) return whole;
      const newName = t.hadPrefix ? r.target : split.rest;
      if (ucfirst(newName) === ucfirst(name.trim())) return whole;
      note({ kind: 'template', from: tmplKey(t.rest), to: r.target, viaRedirect: r.viaRedirect });
      return prefix + newName + suffix;
    });
  }

  return { text, changes, missing };
}

export function mappedTitles(result: AnalyzeResult): Set<string> {
  return new Set(result.changes.map((c) => c.to));
}
