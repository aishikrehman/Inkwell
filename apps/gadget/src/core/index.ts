import * as lib from '../lib';
import css from '../styles.css';
import { editorHandle, veSource } from './editor';
import { msg, setLanguage } from './i18n';
import { currentPage, isEditing, matches } from './page';
import { openPalette } from './palette';
import { dialog, h, notify, ui, type Dialog } from './ui';
import * as wiki from './wiki';
import { gadget, key as storeKey, queue, setGadget, SITE_FILE, SITE_ID, SITE_NAME, SITE_URL, userConfig } from './names';
import type { Ctx, GadgetApi, Page, ReviewInput, ReviewOptions, SiteSettings, Source, ToolDef, UserConfig, Where } from './types';

export const VERSION = '1.0.0';
const DEFAULT_SITE = SITE_URL;
const ID = /^[a-z]+$/;
const PENDING = storeKey('pending');

const defs = new Map<string, ToolDef>();
const activated = new Set<string>();
let page: Page;
let settings: SiteSettings = lib.emptySiteConfig();
let wanted = new Set<string>();
let started = false;
let scriptBase: string | null = null;
let siteBase = DEFAULT_SITE;
let fab: HTMLElement | null = null;
let toolbarDone = false;

export interface ToolEntry { id: string; label: string; editor: boolean; run: boolean }

const surfaceOf = (id: string) => (lib.SURFACES as Record<string, { wiki?: { where: Where[]; label: string }; editor?: { transform?: true } }>)[id];

export function labelOf(id: string): string {
  const key = `tool-${id}`;
  const m = msg(key);
  return m !== key ? m : defs.get(id)?.label || surfaceOf(id)?.wiki?.label || id;
}

function editing(): boolean {
  return isEditing(page) || !!veSource();
}

function editorCapable(id: string): boolean {
  const s = surfaceOf(id);
  return !!(s?.editor?.transform || s?.wiki?.where.includes('edit'));
}

function applies(id: string, edit: boolean): boolean {
  const s = surfaceOf(id);
  const where = defs.get(id)?.where || s?.wiki?.where || [];
  if (matches(where, page, edit)) return true;
  return edit && editorCapable(id);
}

function store(id: string) {
  const key = (k: string) => storeKey(`${id}-${k}`);
  return {
    get<T>(k: string, fallback: T): T {
      try {
        const raw = mw.storage.get(key(k));
        return raw === null || raw === false || raw === undefined ? fallback : (JSON.parse(raw) as T);
      } catch {
        return fallback;
      }
    },
    set(k: string, v: unknown) { try { mw.storage.set(key(k), JSON.stringify(v)); } catch {} },
  };
}

function siteUrl(path: string, query: Record<string, string> = {}): string {
  const q = new URLSearchParams(query).toString();
  return siteBase + path + (q ? `?${q}` : '');
}

let langLinkDbs: Promise<string[]> | null = null;
function pageLanguageWikis(): Promise<string[]> {
  if (langLinkDbs) return langLinkDbs;
  langLinkDbs = Promise.all([
    wiki.wikiList(),
    page.exists ? wiki.wrap(wiki.api().get({ action: 'query', prop: 'langlinks', titles: page.title, lllimit: 'max', llprop: 'url', formatversion: 2 })) : Promise.resolve(null),
  ]).then(([list, d]) => {
    const host = (u: string) => { try { return new URL(u, location.href).host; } catch { return ''; } };
    const byHost = new Map(list.map((w) => [host(w.url), w.dbname]));
    const links = (d?.query?.pages?.[0]?.langlinks || []) as { url: string }[];
    return links.map((l) => byHost.get(host(l.url))).filter((x): x is string => !!x);
  }).catch(() => []);
  return langLinkDbs;
}

function wikiPicker(value: string, onChange: (db: string) => void): HTMLElement {
  const listId = `tk-wikis-${Math.random().toString(36).slice(2)}`;
  const box = ui.input(value, msg('wiki-placeholder'));
  box.setAttribute('list', listId);
  box.setAttribute('autocomplete', 'off');
  box.setAttribute('spellcheck', 'false');
  const datalist = h('datalist', { id: listId });
  const chips = h('div', { class: 'tk-chips' });
  const set = (db: string) => { box.value = db; onChange(db); paint(); };
  const paint = () => { for (const c of Array.from(chips.querySelectorAll('button'))) c.classList.toggle('tk-chip--on', c.textContent === box.value); };
  box.addEventListener('change', () => onChange(box.value.trim()));
  box.addEventListener('input', () => { onChange(box.value.trim()); paint(); });
  wiki.wikiList().then((list) => {
    for (const w of list) if (w.dbname !== page.db) datalist.appendChild(h('option', { value: w.dbname, text: `${w.name} · ${w.url.replace(/^https?:\/\//, '')}` }));
  }).catch(() => null);
  pageLanguageWikis().then((dbs) => {
    if (!dbs.length) return;
    chips.appendChild(h('span', { class: 'tk-muted', text: msg('from-langlinks') }));
    for (const db of dbs.slice(0, 14)) chips.appendChild(h('button', { type: 'button', class: 'tk-chip', text: db, on: { click: () => set(db) } }));
    paint();
  });
  return h('div', { class: 'tk-wikipicker' }, box, datalist, chips);
}

function kindLabel(kind: string): string {
  const key = `kind-${kind}`;
  const m = msg(key);
  return m === key ? kind : m;
}

function review(ctx: Ctx, dlg: Dialog, src: Source, result: ReviewInput, opts: ReviewOptions = {}): void {
  const back = opts.back ? ui.button(msg('back'), opts.back) : null;
  const notes = (result.notes || []).map((n) => ui.note(n, 'warning'));
  if (result.text === src.text) {
    dlg.show(ui.note(msg('nochanges'), 'success'), ...notes);
    dlg.buttons(back, ui.button(msg('close'), () => dlg.close(), 'primary'));
    return;
  }
  const summary = ui.input(lib.withSuffix(result.summary || ''));
  const diffBox = h('div', { class: 'tk-diff' }, ui.spinner(msg('loading-diff')));
  const changes = result.changes && result.changes.length
    ? h('details', { class: 'tk-details', open: result.changes.length <= 12 }, h('summary', { text: msg('changes', result.changes.length) }), ui.changeList(result.changes, kindLabel))
    : null;
  dlg.show(changes, ...notes, ui.field(msg('summary'), summary), diffBox);
  wiki.diff(src.text, result.text).then((html) => { diffBox.innerHTML = html; }, (e) => { ui.clear(diffBox, ui.note(ui.errorText(e), 'error')); });
  const useEditor = src.fromEditor && ctx.editor;
  const go = async () => {
    if (useEditor) {
      ctx.editor!.set(result.text);
      ctx.editor!.summary(summary.value);
      notify(msg('applied'), 'success');
      dlg.close();
      return;
    }
    dlg.busy(msg('saving'));
    try {
      const r = await wiki.save({ title: src.title, text: result.text, summary: summary.value, baseRevid: src.revid, minor: opts.minor });
      notify(r.nochange ? msg('saved-nochange') : msg('saved'), 'success');
      dlg.close();
      if (opts.onSaved) opts.onSaved(r.revid);
      else if (!r.nochange && r.title.replace(/_/g, ' ') === page.title) location.reload();
    } catch (e) {
      review(ctx, dlg, src, result, opts);
      dlg.error(e);
    }
  };
  dlg.buttons(back, ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(useEditor ? msg('apply') : msg('save'), go, 'primary'));
}

function makeCtx(id: string, withEditor: boolean): Ctx {
  const ed = withEditor ? editorHandle() : null;
  const ctx: Ctx = {
    id,
    label: labelOf(id),
    page,
    lib,
    ui,
    api: wiki.api(),
    settings,
    editor: ed,
    foreign: wiki.foreign,
    site: () => lib.siteInfo(page.db),
    siteOf: (db) => lib.siteInfo(db),
    dialog: (title, wide) => dialog(title || labelOf(id), msg('close'), wide),
    diff: wiki.diff,
    save: wiki.save,
    load: async () => {
      if (ed) return { title: page.title, text: ed.get(), revid: null, timestamp: null, fromEditor: true };
      const r = await wiki.readPage(page.title);
      if (r.model !== 'wikitext') throw new Error(msg('not-wikitext'));
      return r;
    },
    review: (dlg, src, result, opts) => review(ctx, dlg, src, result, opts),
    msg,
    log: (...a) => log(id, ...a),
    store: store(id),
    siteUrl,
    wikiPicker,
    afterSave: (data) => { try { mw.storage.session.set(PENDING, JSON.stringify({ tool: id, title: page.title, data })); } catch {} },
  };
  return ctx;
}

export function log(...args: unknown[]): void {
  if (typeof console !== 'undefined') console.debug(`[${SITE_NAME}]`, ...args);
}

export function openTool(id: string): void {
  const def = defs.get(id);
  if (!def) return;
  const edit = editing() && !!def.editor;
  const ctx = makeCtx(id, edit);
  try {
    const out = edit ? def.editor!(ctx) : def.run?.(ctx);
    if (out && typeof (out as Promise<void>).catch === 'function') (out as Promise<void>).catch((e) => notify(msg('error', ui.errorText(e)), 'error'));
  } catch (e) {
    notify(msg('error', ui.errorText(e)), 'error');
  }
}

export function entries(): ToolEntry[] {
  const edit = editing();
  return [...activated].flatMap((id) => {
    const d = defs.get(id)!;
    const e = { id, label: labelOf(id), editor: edit && !!d.editor, run: !!d.run && matches(d.where || surfaceOf(id)?.wiki?.where || [], page, false) };
    return e.editor || e.run ? [e] : [];
  });
}

const PORTLET = `p-${SITE_ID}`;
let portletReady: string | null = null;
function portlet(): string {
  if (portletReady) return portletReady;
  if (page.skin !== 'minerva' && mw.util.addPortlet && document.getElementById('p-tb')) {
    const el = mw.util.addPortlet(PORTLET, SITE_NAME, '#p-tb');
    if (el) return (portletReady = PORTLET);
  }
  return (portletReady = document.getElementById('p-tb') ? 'p-tb' : 'p-cactions');
}

function addLink(id: string): void {
  const def = defs.get(id)!;
  if (!def.run || !matches(def.where || surfaceOf(id)?.wiki?.where || [], page, false)) return;
  const p = portlet();
  const text = p === PORTLET ? labelOf(id) : `${SITE_NAME}: ${labelOf(id)}`;
  const li = mw.util.addPortletLink(p, '#', text, `t-${SITE_ID}-${id}`, msg(`tip-${id}`) === `tip-${id}` ? labelOf(id) : msg(`tip-${id}`));
  if (li) li.addEventListener('click', (e: Event) => { e.preventDefault(); openTool(id); });
}

function addMirrorLink(): void {
  if (page.action !== 'view' || !page.title) return;
  const p = portlet();
  const label = msg('open-mirror');
  const href = siteUrl(`/read/${location.host}/${encodeURIComponent(page.title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':')}`);
  const li = mw.util.addPortletLink(p, href, label, `t-${SITE_ID}-mirror`, label);
  li?.querySelector('a')?.setAttribute('target', '_blank');
}

function activate(id: string): void {
  if (activated.has(id) || !wanted.has(id) || !defs.has(id)) return;
  activated.add(id);
  const def = defs.get(id)!;
  try {
    def.init?.(makeCtx(id, false));
  } catch (e) {
    log(id, e);
  }
  addLink(id);
}

function showFab(on: boolean): void {
  if (!on) { fab?.remove(); fab = null; return; }
  if (fab) return;
  fab = h('button', { type: 'button', class: 'tk-fab tk-root', title: `${msg('palette')} (Ctrl+K)`, text: SITE_NAME, on: { click: () => openPalette(entries(), openTool, siteUrl('/tools')) } });
  document.body.appendChild(fab);
}

function editorTools(): ToolEntry[] {
  return entries().filter((e) => e.editor);
}

function buildToolbar(): void {
  if (toolbarDone || !isEditing(page)) return;
  const list = editorTools();
  if (!list.length) return;
  const $ta = $('#wpTextbox1');
  if ($ta.length && $ta.closest('.wikiEditor-ui').length && typeof $ta.wikiEditor === 'function') {
    toolbarDone = true;
    const tools: Record<string, unknown> = {};
    for (const e of list) tools[e.id] = { label: e.label, action: { type: 'callback', execute: () => openTool(e.id) } };
    $ta.wikiEditor('addToToolbar', { section: 'main', groups: { [SITE_ID]: { tools: { [SITE_ID]: { label: SITE_NAME, type: 'select', list: tools } } } } });
    return;
  }
  const anchor = document.querySelector('.wikiEditor-ui') || document.querySelector('.cm-editor') || document.getElementById('wpTextbox1');
  if (!anchor || !anchor.parentNode) return;
  toolbarDone = true;
  const sel = h('select', { class: 'tk-input tk-toolbar__select', 'aria-label': SITE_NAME },
    h('option', { value: '', text: `${SITE_NAME}…` }),
    list.map((e) => h('option', { value: e.id, text: e.label })));
  sel.addEventListener('change', () => { const v = sel.value; sel.value = ''; if (v) openTool(v); });
  anchor.parentNode.insertBefore(h('div', { class: 'tk-toolbar tk-root' }, sel), anchor);
}

function readUserConfig(): { cfg: UserConfig; tools: string[] | null } {
  const cfg: UserConfig = userConfig();
  let tools: string[] | null = null;
  const fromList = (v: unknown) => (Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim().toLowerCase()).filter((x) => ID.test(x));
  if (cfg.tools) tools = fromList(cfg.tools);
  const src = currentScriptSrc;
  if (src) {
    try {
      const u = new URL(src, location.href);
      if (!tools && u.searchParams.get('tools')) tools = fromList(u.searchParams.get('tools'));
      scriptBase = u.origin + u.pathname.replace(/\/[^/]*$/, '');
    } catch {}
  }
  if (!scriptBase && cfg.api) scriptBase = String(cfg.api).replace(/\/+$/, '') + '/gadget';
  siteBase = String(cfg.site || cfg.api || (scriptBase ? scriptBase.replace(/\/gadget$/, '') : DEFAULT_SITE)).replace(/\/+$/, '');
  return { cfg, tools };
}

let currentScriptSrc: string | null = null;
export function captureScript(): void {
  const cur = document.currentScript as HTMLScriptElement | null;
  const mark = `/gadget/${SITE_FILE}`;
  if (cur && cur.src && cur.src.includes(mark)) { currentScriptSrc = cur.src; return; }
  const all = (Array.from(document.querySelectorAll('script[src]')) as HTMLScriptElement[]).filter((s) => s.src.includes(mark));
  if (all.length) currentScriptSrc = all[all.length - 1].src;
}

function register(id: string, def: ToolDef): void {
  if (!ID.test(id)) return;
  defs.set(id, def);
  if (started) {
    activate(id);
    if (isEditing(page)) buildToolbar();
  }
}

async function ensureLoaded(ids: string[], loader: boolean): Promise<void> {
  if (!loader || !scriptBase) return;
  await Promise.all(ids.filter((id) => !defs.has(id)).map((id) => mw.loader.getScript(`${scriptBase}/tools/${id}.js?v=${VERSION}`).then(null, (e: unknown) => log(id, e))));
}

async function start(loader: boolean): Promise<void> {
  const { cfg, tools } = readUserConfig();
  await mw.loader.using(['mediawiki.api', 'mediawiki.util', 'mediawiki.storage', 'jquery.textSelection', 'user.options']).catch(() => mw.loader.using(['mediawiki.api', 'mediawiki.util']));
  page = currentPage();
  setLanguage(page.userLang);
  if (cfg.css !== false) mw.util.addCSS(css);
  wiki.registerCurrentWiki(page);
  await new Promise<void>((r) => $(r));
  settings = await wiki.loadSettings();
  const disabled = new Set(settings.disabledTools.map((x) => x.toLowerCase()));
  const all = lib.TOOL_IDS.filter((id) => surfaceOf(id)?.wiki || surfaceOf(id)?.editor?.transform);
  const pick = (tools || all).filter((id) => (all as string[]).includes(id) && !disabled.has(id));
  const edit = isEditing(page);
  wanted = new Set(pick);
  const now = pick.filter((id) => applies(id, edit));
  await ensureLoaded(now, loader);
  started = true;
  for (const id of now) activate(id);
  addMirrorLink();
  if (edit) {
    mw.hook('wikiEditor.toolbarReady').add(() => buildToolbar());
    setTimeout(buildToolbar, 1500);
  }
  if (page.skin === 'minerva') showFab(true);
  mw.hook('ve.activationComplete').add(async () => {
    if (!veSource()) return;
    const more = pick.filter((id) => editorCapable(id) && !defs.has(id));
    await ensureLoaded(more, loader);
    for (const id of pick.filter(editorCapable)) activate(id);
    showFab(true);
  });
  mw.hook('ve.deactivationComplete').add(() => showFab(page.skin === 'minerva'));
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      openPalette(entries(), openTool, siteUrl('/tools'));
    }
  });
  gadget()!.started = true;
  await runPending(loader);
}

async function runPending(loader: boolean): Promise<void> {
  let p: { tool: string; title: string; data: unknown } | null = null;
  try { p = JSON.parse(mw.storage.session.get(PENDING) || 'null'); } catch {}
  if (!p || !ID.test(p.tool) || !page.exists || page.action !== 'view' || p.title !== page.title) return;
  mw.storage.session.remove(PENDING);
  await ensureLoaded([p.tool], loader);
  const def = defs.get(p.tool);
  if (def?.afterSave) await def.afterSave(makeCtx(p.tool, false), p.data);
}

export function boot(loader: boolean): void {
  if (gadget()) return;
  captureScript();
  const api: GadgetApi = {
    version: VERSION,
    lib,
    ui,
    register,
    open: openTool,
    tools: () => [...activated],
    log,
  };
  setGadget(api);
  for (const [id, def] of queue().splice(0)) register(id, def);
  start(loader).catch((e) => log('start', e));
}
