<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import WikiChooser from '@/components/WikiChooser.vue';
import ZModal from '@/components/z/ZModal.vue';
import CodeEditor, { type EditorCommand } from '@/components/wikiedit/CodeEditor.vue';
import type { Problem } from '@/components/wikiedit/editor/lint';
import PageSearch from '@/components/search/PageSearch.vue';
import VisualEditor, { type VisualAsk, type VisualCmd, type VisualNode } from '@/components/wikiedit/VisualEditor.vue';
import FixLinksPanel from '@/components/wikiedit/FixLinksPanel.vue';
import CategoriesPanel from '@/components/wikiedit/CategoriesPanel.vue';
import RefsPanel from '@/components/wikiedit/RefsPanel.vue';
import TagsPanel from '@/components/wikiedit/TagsPanel.vue';
import RulesPanel from '@/components/wikiedit/RulesPanel.vue';
import DisambigPanel from '@/components/wikiedit/DisambigPanel.vue';
import TranslatePanel from '@/components/wikiedit/TranslatePanel.vue';
import WikidataPanel from '@/components/wikiedit/WikidataPanel.vue';
import RedirectsPanel from '@/components/wikiedit/RedirectsPanel.vue';
import FileUsagePanel from '@/components/wikiedit/FileUsagePanel.vue';
import ImportPanel from '@/components/wikiedit/ImportPanel.vue';
import OcrPanel from '@/components/wikiedit/OcrPanel.vue';
import PageActionsPanel from '@/components/wikiedit/PageActionsPanel.vue';
import TableDialog from '@/components/wikiedit/ribbon/TableDialog.vue';
import MediaDialog from '@/components/wikiedit/ribbon/MediaDialog.vue';
import TemplateDialog from '@/components/wikiedit/ribbon/TemplateDialog.vue';
import TemplateWizard from '@/components/wikiedit/ribbon/TemplateWizard.vue';
import ChartDialog from '@/components/wikiedit/ribbon/ChartDialog.vue';
import LinkDialog, { type LinkSpec } from '@/components/wikiedit/ribbon/LinkDialog.vue';
import CharsDialog from '@/components/wikiedit/ribbon/CharsDialog.vue';
import NodeDialog from '@/components/wikiedit/ribbon/NodeDialog.vue';
import { isTemplateCall } from '@/components/wikiedit/ribbon/templates';
import type { Cursor, TextEdit } from '@/components/wikiedit/ribbon/types';
import Ribbon from '@/components/wikiedit/editor/Ribbon.vue';
import EditorPalette from '@/components/wikiedit/editor/EditorPalette.vue';
import ShortcutsDialog from '@/components/wikiedit/editor/ShortcutsDialog.vue';
import Outline from '@/components/wikiedit/editor/Outline.vue';
import SplitPreview from '@/components/wikiedit/editor/SplitPreview.vue';
import { isPaletteKey, isShortcutsKey } from '@/components/wikiedit/editor/shortcuts';
import { sectionAt, sections } from '@/components/wikiedit/editor/sections';
import type { Cmd, EditMode, RibbonTab } from '@/components/wikiedit/editor/commands';
import { recipes } from '@/components/recipes/shared';
import { draftKey, mergeUse, useCount, type Ctx, type Draft, type EditPage, type Proposal, type SaveAnswer, type Sel, type ToolUse } from '@/components/wikiedit/shared';

type View = 'edit' | 'preview' | 'changes';
type Watch = 'preferences' | 'watch' | 'unwatch' | 'nochange';
type Dlg = 'table-new' | 'table-edit' | 'table-paste' | 'media-upload' | 'media-insert' | 'media-gallery' | 'tpl-insert' | 'tpl-edit' | 'tpl-create' | 'chart' | 'link' | 'extlink' | 'chars' | 'node' | 'keys';
interface Settings { fontSize: number; wrap: boolean; gutter: boolean; outline: boolean; minor: boolean; watch: Watch; mode: EditMode; ribbon: RibbonTab; ribbonCollapsed: boolean }

const KEY = 'wi-wikiedit:settings';
const DEFAULTS: Settings = { fontSize: 14, wrap: true, gutter: true, outline: true, minor: false, watch: 'preferences', mode: 'source', ribbon: 'home', ribbonCollapsed: false };
const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...DEFAULTS, ...stored });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const PANELS = [
  { id: 'fixlinks', icon: 'link', title: 'Link Fixer' },
  { id: 'categories', icon: 'category', title: 'Categories' },
  { id: 'refs', icon: 'quote', title: 'References' },
  { id: 'tags', icon: 'tags', title: 'Maintenance tags' },
  { id: 'rules', icon: 'replace', title: 'Find & replace rules' },
  { id: 'disambig', icon: 'arrows-split', title: 'Disambiguation links' },
  { id: 'redirects', icon: 'arrow-forward', title: 'Bypass redirects' },
  { id: 'fileusage', icon: 'photo-edit', title: 'Replace file' },
  { id: 'translate', icon: 'language', title: 'Translate selection' },
  { id: 'import', icon: 'file-import', title: 'Import' },
  { id: 'ocr', icon: 'scan', title: 'OCR' },
  { id: 'wikidata', icon: 'database', title: 'Wikidata' },
  { id: 'actions', icon: 'dots-circle-horizontal', title: 'Page actions' },
] as const;
type PanelId = (typeof PANELS)[number]['id'];
const PANEL_ALIAS: Record<string, PanelId> = {
  linkfixer: 'fixlinks', fixer: 'fixlinks', kitcat: 'categories', reffill: 'refs', tagger: 'tags', batchedit: 'rules', wsocr: 'ocr', importer: 'import',
  labels: 'wikidata', sitelinks: 'wikidata', drafts: 'actions', batchmove: 'actions',
};
const panelOf = (v: unknown): PanelId | null => {
  if (typeof v !== 'string') return null;
  const id = PANEL_ALIAS[v] || v;
  return PANELS.some((p) => p.id === id) ? (id as PanelId) : null;
};

const route = useRoute();
const router = useRouter();
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
const problems = ref<Problem[]>([]);
const pageSearch = ref(false);
function onSearchPick(title: string) {
  titleInput.value = title;
  void open(title);
}
function onSearchItem(id: string) {
  window.open(`/read/www.wikidata.org/${encodeURIComponent(id)}`, '_blank', 'noopener');
}
const problemsOpen = ref(false);
const problemCount = computed(() => {
  const c = { error: 0, warning: 0, spelling: 0 };
  for (const p of problems.value) c[p.severity]++;
  return c;
});
function goProblem(p: Problem) {
  problemsOpen.value = false;
  editor.value?.select(p.from, p.to);
}
const ve = ref<InstanceType<typeof VisualEditor> | null>(null);
const sp = ref<InstanceType<typeof SplitPreview> | null>(null);
const visEl = ref<HTMLDivElement | null>(null);
const titleEl = ref<HTMLInputElement | null>(null);

const qs = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : '');
const titleInput = ref(qs('title').replace(/_/g, ' '));
const suggestions = ref<string[]>([]);
const suggestOpen = ref(false);
const showOpen = ref(false);
const loading = ref(false);
const loadError = ref('');
const page = ref<EditPage | null>(null);
const text = ref('');
const view = ref<View>('edit');
const sel = ref<Sel>({ from: 0, to: 0, text: '' });
const hist = ref({ undo: 0, redo: 0 });
const draftOffer = ref<Draft | null>(null);
const cursorPos = ref(0);
const topPos = ref(0);
const visualSection = ref(0);
const level = ref(0);

const panel = ref<PanelId | null>(panelOf(route.query.panel));
const pendingRecipe = ref(qs('recipe'));
const palette = ref(false);
const paletteQuery = ref('');
const dlg = ref<Dlg | null>(null);
const dlgCursor = ref<Cursor>({ from: 0, to: 0, text: '' });
const nodeText = ref('');
const nodeBusy = ref(false);
const nodeError = ref('');
const nodeTpl = ref(false);

const visualOk = ref<boolean | null>(null);
const visualWhy = ref('');
const veBusy = ref(false);
let pendingSection: number | null = null;

const use = ref<ToolUse>({});
const summary = ref('');
const summaryTouched = ref(false);
const autoSummary = ref('');

const proposal = ref<Proposal | null>(null);
const proposalDiff = ref<string | null>(null);
const proposalError = ref('');
const proposalSummary = ref('');

const previewHtml = ref('');
const previewFor = ref<string | null>(null);
const diffHtml = ref('');
const diffFor = ref<string | null>(null);
const viewBusy = ref(false);
const viewError = ref('');
const splitSide = ref<'source' | 'preview'>('source');

const saveOpen = ref(false);
const saving = ref(false);
const saveError = ref('');
const saved = ref<SaveAnswer | null>(null);
const conflict = ref<{ mine: string; current: EditPage; diff: string | null } | null>(null);
const catNs = ref('Category');

const dirty = computed(() => !!page.value && text.value !== page.value.text);
const rtl = computed(() => !!page.value?.rtl);
const visual = computed(() => s.mode === 'visual' && visualOk.value !== false && !!page.value);
const ctx = computed<Ctx>(() => ({
  wiki: target.value,
  source: source.value,
  title: page.value?.title || '',
  text: text.value,
  lang: page.value?.lang || targetWiki.value?.lang || '',
  sourceLang: sourceWiki.value?.lang || '',
  rtl: rtl.value,
}));
const nodeCtx = computed<Ctx>(() => ({ ...ctx.value, text: nodeText.value }));
const protectedLevel = computed(() => page.value?.protection.find((p) => p.type === (page.value?.exists ? 'edit' : 'create'))?.level || '');
const secs = computed(() => sections(text.value));
const currentSection = computed(() => (visual.value ? visualSection.value : sectionAt(secs.value, s.mode === 'split' ? topPos.value : cursorPos.value)));
const sectionName = computed(() => (currentSection.value ? secs.value[currentSection.value - 1]?.title || '' : t('Lead')));
const lineCol = computed(() => {
  const before = text.value.slice(0, cursorPos.value);
  const nl = before.lastIndexOf('\n');
  return { line: before.split('\n').length, col: cursorPos.value - nl };
});
const words = computed(() => (text.value.match(/[\p{L}\p{M}\p{N}]+/gu) || []).length);
const editing = computed(() => !!page.value && !showOpen.value && !conflict.value);

let suggestTimer: ReturnType<typeof setTimeout> | null = null;
watch(titleInput, (q) => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const v = q.trim();
  if (!v || !targetWiki.value || v === page.value?.title) { suggestions.value = []; return; }
  suggestTimer = setTimeout(async () => {
    try {
      const r = await get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${encodeURIComponent(target.value)}&q=${encodeURIComponent(v)}`);
      if (titleInput.value.trim() === v) suggestions.value = r.titles.filter((x) => x !== v);
    } catch { suggestions.value = []; }
  }, 200);
});

function clearViews() {
  previewFor.value = null;
  diffFor.value = null;
  previewHtml.value = '';
  diffHtml.value = '';
  viewError.value = '';
}

async function open(title = titleInput.value) {
  const tt = title.trim();
  if (!tt || !targetWiki.value) return;
  if (dirty.value && !window.confirm(t('You have unsaved changes. Open another page anyway? A draft is kept in this browser.'))) return;
  suggestOpen.value = false;
  suggestions.value = [];
  loading.value = true;
  loadError.value = '';
  try {
    const p = await post<EditPage>('/api/wikiedit/load', { wiki: target.value, title: tt });
    page.value = p;
    titleInput.value = p.title;
    text.value = p.text;
    await nextTick();
    editor.value?.reset(p.text);
    use.value = {};
    summary.value = '';
    summaryTouched.value = false;
    proposal.value = null;
    conflict.value = null;
    saved.value = null;
    view.value = 'edit';
    showOpen.value = false;
    clearViews();
    const d = readStore<Draft | null>(draftKey(target.value, p.title), null);
    draftOffer.value = d && typeof d.text === 'string' && d.text !== p.text ? d : null;
    if (route.query.title !== p.title || route.query.wiki !== target.value) void router.replace({ query: { ...route.query, wiki: target.value, title: p.title } });
    if (pendingRecipe.value) void runRecipe(pendingRecipe.value);
  } catch (e) {
    loadError.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function closeSuggest() { setTimeout(() => { suggestOpen.value = false; }, 150); }
function pickSuggestion(x: string) { titleInput.value = x; void open(x); }
function openDialog() {
  showOpen.value = true;
  void nextTick(() => titleEl.value?.focus());
}

function restoreDraft() {
  if (!draftOffer.value) return;
  text.value = draftOffer.value.text;
  draftOffer.value = null;
}
function discardDraft() {
  if (page.value) localStorage.removeItem(draftKey(target.value, page.value.title));
  draftOffer.value = null;
}

let draftTimer: ReturnType<typeof setTimeout> | null = null;
watch(text, () => {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const p = page.value;
    if (!p || draftOffer.value) return;
    const key = draftKey(target.value, p.title);
    if (text.value === p.text) localStorage.removeItem(key);
    else writeStore(key, { text: text.value, revid: p.revid, at: Date.now() } satisfies Draft);
  }, 1500);
  if (page.value && text.value === page.value.text) use.value = {};
});

watch(use, async (u) => {
  if (!useCount(u)) { autoSummary.value = ''; if (!summaryTouched.value) summary.value = ''; return; }
  try {
    const r = await post<{ summary: string }>('/api/wikiedit/summary', { wiki: target.value, use: u });
    autoSummary.value = r.summary;
    if (!summaryTouched.value) summary.value = r.summary;
  } catch {}
}, { deep: true });

async function checkVisual(wiki: string) {
  visualOk.value = null;
  visualWhy.value = '';
  if (!wiki) return;
  try {
    const r = await get<{ available: boolean; reason?: string }>(`/api/wikiedit/visual/available?wiki=${encodeURIComponent(wiki)}`);
    if (wiki !== target.value) return;
    visualOk.value = r.available;
    visualWhy.value = r.reason || '';
  } catch (e) {
    if (wiki !== target.value) return;
    visualOk.value = false;
    visualWhy.value = errText(e);
  }
}

async function loadNs(wiki: string) {
  if (!wiki) return;
  try { catNs.value = (await get<{ category: string }>(`/api/wikiedit/templates/ns?wiki=${encodeURIComponent(wiki)}`)).category || 'Category'; } catch { catNs.value = 'Category'; }
}

watch(target, (w) => {
  page.value = null;
  text.value = '';
  editor.value?.reset('');
  proposal.value = null;
  conflict.value = null;
  saved.value = null;
  draftOffer.value = null;
  clearViews();
  void checkVisual(w);
  void loadNs(w);
});

async function syncVisual(): Promise<boolean> {
  if (!visual.value || !ve.value) return true;
  try { await ve.value.sync(); return true; } catch { return false; }
}

async function showPreview() {
  if (!page.value || !(await syncVisual())) return;
  view.value = 'preview';
  if (previewFor.value === text.value) return;
  viewBusy.value = true;
  viewError.value = '';
  const snap = text.value;
  try {
    previewHtml.value = (await post<{ html: string }>('/api/preview', { wiki: target.value, title: page.value.title, text: snap })).html;
    previewFor.value = snap;
  } catch (e) {
    viewError.value = errText(e);
  } finally {
    viewBusy.value = false;
  }
}

async function showChanges() {
  const p = page.value;
  if (!p || !(await syncVisual())) return;
  view.value = 'changes';
  if (diffFor.value === text.value) return;
  viewBusy.value = true;
  viewError.value = '';
  const snap = text.value;
  try {
    diffHtml.value = snap === p.text ? '' : (await post<{ html: string }>('/api/wikiedit/diff', p.exists ? { wiki: target.value, title: p.title, fromRevid: p.revid, text: snap } : { wiki: target.value, title: p.title, fromText: '', text: snap })).html;
    diffFor.value = snap;
  } catch (e) {
    viewError.value = errText(e);
  } finally {
    viewBusy.value = false;
  }
}

function refreshView() {
  previewFor.value = null;
  diffFor.value = null;
  void (view.value === 'preview' ? showPreview() : showChanges());
}

let lastSynced = -1;
function syncSplit() {
  if (s.mode !== 'split' || !sp.value) return;
  const idx = sectionAt(secs.value, topPos.value);
  if (idx === lastSynced) return;
  lastSynced = idx;
  sp.value.scrollToSection(idx);
}
function onEditorScroll(pos: number) {
  topPos.value = pos;
  syncSplit();
}
function onRendered() {
  lastSynced = -1;
  syncSplit();
}

function scrollWithin(pane: HTMLElement, el: HTMLElement | null) {
  const top = el ? el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 8 : 0;
  pane.scrollTo({ top: Math.max(0, top) });
}
function onVisScroll() {
  const pane = visEl.value;
  if (!pane || !ve.value) return;
  const top = pane.getBoundingClientRect().top + 48;
  let n = 0;
  for (const h of ve.value.headings()) {
    if (h.getBoundingClientRect().top <= top) n++;
    else break;
  }
  visualSection.value = n;
}

function goSection(i: number) {
  if (visual.value) {
    const pane = visEl.value;
    if (pane) scrollWithin(pane, i ? ve.value?.headings()[i - 1] || null : null);
    return;
  }
  view.value = 'edit';
  const pos = i ? secs.value[i - 1]?.from ?? 0 : 0;
  editor.value?.reveal(pos);
  cursorPos.value = pos;
  topPos.value = pos;
  lastSynced = -1;
  syncSplit();
}

async function setMode(m: EditMode) {
  if (m === s.mode && view.value === 'edit') return;
  if (m === 'visual' && visualOk.value === false) return;
  const sec = currentSection.value;
  if (!(await syncVisual())) return;
  s.mode = m;
  view.value = 'edit';
  await nextTick();
  if (m === 'visual') {
    pendingSection = sec;
    return;
  }
  lastSynced = -1;
  goSection(sec);
}
watch(veBusy, (b) => {
  if (b || pendingSection === null || !ve.value?.ready()) return;
  const sec = pendingSection;
  pendingSection = null;
  void nextTick(() => goSection(sec));
});

function onVisualText(v: string) { text.value = v; }
function onVisualAsk(a: VisualAsk) {
  if (a === 'link') openDlg('link');
  else if (a === 'template') openDlg('tpl-insert');
  else if (a === 'table') openDlg('table-new');
  else if (a === 'media') openDlg('media-insert');
  else if (a === 'chars') openDlg('chars');
  else if (a === 'ref') put('<ref>${1}</ref>${0}', '<ref></ref>');
  else if (a === 'signature') put('~~~~${0}', '~~~~');
  else if (a === 'keys') dlg.value = 'keys';
  else if (a === 'save') void openSave();
  else if (a === 'changes') void showChanges();
}
function onVisualUnavailable(reason: string) {
  visualOk.value = false;
  visualWhy.value = reason;
  if (s.mode === 'visual') s.mode = 'source';
}

function onSelection() {
  if (editor.value) sel.value = editor.value.selection();
}
function onCursor(pos: number) {
  cursorPos.value = pos;
  level.value = editor.value?.currentLevel() || 0;
}

function cursorNow(): Cursor {
  if (visual.value) return { from: text.value.length, to: text.value.length, text: ve.value?.selectionText() || '' };
  return editor.value?.selection() || { from: text.value.length, to: text.value.length, text: '' };
}
function openDlg(d: Dlg) {
  if (!page.value) return;
  if (visual.value && (d === 'table-edit' || d === 'tpl-edit')) return;
  nodeTpl.value = false;
  dlgCursor.value = cursorNow();
  if (!visual.value) view.value = 'edit';
  dlg.value = d;
}
function closeDlg(open: boolean) { if (!open) dlg.value = null; }

function applyEdit(e: TextEdit) {
  if (nodeTpl.value) {
    const wt = nodeText.value.slice(0, e.from) + e.insert + nodeText.value.slice(e.to);
    ve.value?.replacePicked(wt);
    nodeTpl.value = false;
    return;
  }
  if (visual.value) { ve.value?.insertWikitext(e.insert); return; }
  editor.value?.replaceRange(e.from, e.to, e.insert);
}

function insertLink(l: LinkSpec) {
  if (visual.value) { ve.value?.insertLink(l.target, l.label, l.external); return; }
  const code = l.external ? `[${l.target}${l.label ? ` ${l.label}` : ''}]` : `[[${l.target}${l.label && l.label !== l.target ? `|${l.label}` : ''}]]`;
  const r = dlgCursor.value;
  editor.value?.replaceRange(r.from, r.to, code);
}

function insertChar(c: string) {
  if (visual.value) {
    if (c.length > 1) ve.value?.insertWikitext(c);
    else document.execCommand('insertText', false, c);
    return;
  }
  editor.value?.insert(c);
}

function dataMwTemplate(d: unknown): string | null {
  const parts = (d as { parts?: unknown[] } | null)?.parts;
  if (!Array.isArray(parts)) return null;
  let out = '';
  for (const p of parts) {
    if (typeof p === 'string') { out += p; continue; }
    const tpl = (p as { template?: { target?: { wt?: string }; params?: Record<string, { wt?: string }> } }).template;
    if (!tpl?.target?.wt) return null;
    let n = 0;
    const params = Object.entries(tpl.params || {}).map(([k, v]) => {
      const val = v?.wt ?? '';
      if (k === String(n + 1) && !val.includes('=')) { n++; return `|${val}`; }
      return `|${k}=${val}`;
    });
    out += `{{${tpl.target.wt}${params.join('')}}}`;
  }
  return out;
}

async function onNode(n: VisualNode) {
  nodeError.value = '';
  nodeTpl.value = false;
  dlgCursor.value = { from: 2, to: 2, text: '' };
  const direct = n.wikitext ?? (n.kind === 'template' ? dataMwTemplate(n.dataMw) : null);
  if (direct !== null && direct !== undefined) {
    nodeText.value = direct;
    const one = /^\{\{[\s\S]*\}\}$/.test(direct.trim()) && isTemplateCall(direct.trim());
    if (one) { nodeTpl.value = true; dlg.value = 'tpl-edit'; return; }
    dlg.value = 'node';
    return;
  }
  nodeText.value = '';
  dlg.value = 'node';
  nodeBusy.value = true;
  try {
    const r = await post<{ text: string }>('/api/wikiedit/visual/wikitext', { wiki: target.value, title: page.value?.title || '', html: ve.value?.pickedHtml() || '' });
    nodeText.value = r.text.trim();
  } catch (e) {
    nodeError.value = errText(e);
  } finally {
    nodeBusy.value = false;
  }
}
function applyNode(wt: string) { ve.value?.replacePicked(wt); }

function fmt(before: string, after: string, ph: string, vcmd?: VisualCmd) {
  if (!page.value) return;
  if (visual.value) {
    if (vcmd) ve.value?.exec(vcmd);
    else ve.value?.insertWikitext(before + (ve.value?.selectionText() || ph) + after);
    return;
  }
  view.value = 'edit';
  editor.value?.wrap(before, after, ph);
}
function lines(prefix: string, vcmd?: VisualCmd) {
  if (!page.value) return;
  if (visual.value) { if (vcmd) ve.value?.exec(vcmd); return; }
  view.value = 'edit';
  editor.value?.linePrefix(prefix);
}
function outdent() {
  if (visual.value) { ve.value?.exec('outdent'); return; }
  editor.value?.outdent();
}
function setHeading(v: string) {
  if (!page.value) return;
  const n = Number(v) || 0;
  if (visual.value) { ve.value?.exec(n ? (`h${Math.min(6, Math.max(2, n))}` as VisualCmd) : 'p'); return; }
  view.value = 'edit';
  editor.value?.heading(n);
  level.value = n;
}
function put(snippet: string, plain: string) {
  if (!page.value) return;
  if (visual.value) { ve.value?.insertWikitext(plain); return; }
  view.value = 'edit';
  editor.value?.snippet(snippet);
}
function code(cmd: EditorCommand) {
  if (visual.value || !page.value) return;
  view.value = 'edit';
  editor.value?.run(cmd);
}
function undo() { if (visual.value) ve.value?.exec('undo'); else editor.value?.undo(); }
function redo() { if (visual.value) ve.value?.exec('redo'); else editor.value?.redo(); }
const font = (d: number) => { s.fontSize = Math.min(24, Math.max(10, s.fontSize + d)); };
function togglePanel(id: PanelId) { panel.value = panel.value === id ? null : id; }
function openPalette(q = '') { paletteQuery.value = q; palette.value = true; }
function fullScreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}
function goBack() {
  if (window.history.state?.back) router.back();
  else void router.push('/tools');
}

async function propose(p: Proposal) {
  proposal.value = p;
  proposalDiff.value = null;
  proposalError.value = '';
  if (p.text === p.basis) return;
  try {
    proposalDiff.value = (await post<{ html: string }>('/api/wikiedit/diff', { wiki: target.value, title: page.value?.title || '', fromText: p.basis, text: p.text })).html;
  } catch (e) {
    proposalError.value = errText(e);
  }
}
const proposalStale = computed(() => !!proposal.value && proposal.value.basis !== text.value);

function applyProposal() {
  const p = proposal.value;
  if (!p || proposalStale.value || p.text === p.basis) return;
  text.value = p.text;
  use.value = mergeUse(use.value, p.use);
  if (p.tool === 'recipe' && proposalSummary.value && !summaryTouched.value) {
    summary.value = proposalSummary.value;
    summaryTouched.value = true;
  }
  proposal.value = null;
  view.value = 'edit';
}

interface RecipeDef { id: string; name: string; steps: unknown[] }
async function runRecipe(id: string) {
  pendingRecipe.value = '';
  const p = page.value;
  if (!p) return;
  if (!panel.value) panel.value = 'actions';
  let recipe: RecipeDef | undefined = recipes.value.find((r) => r.id === id);
  if (!recipe) {
    try {
      recipe = (await get<{ recipes: RecipeDef[] }>('/api/recipes/starters')).recipes.find((r) => r.id === id);
    } catch {}
  }
  const basis = text.value;
  if (!recipe) {
    proposal.value = { tool: 'recipe', label: id, basis, text: basis, use: {} };
    proposalError.value = t('Recipe not found: {id}', { id });
    return;
  }
  try {
    const r = await post<{ text: string; summary: string; notes: string[] }>('/api/recipes/run', { wiki: target.value, source: source.value, title: p.title, text: basis, recipe: { name: recipe.name, steps: recipe.steps } });
    proposalSummary.value = r.summary || '';
    await propose({ tool: 'recipe', label: recipe.name, basis, text: r.text, use: {}, note: r.notes?.join(' ') || undefined });
  } catch (e) {
    proposal.value = { tool: 'recipe', label: recipe.name, basis, text: basis, use: {} };
    proposalError.value = errText(e);
  }
}

async function openSave() {
  if (!page.value || !(await syncVisual())) return;
  saveError.value = '';
  if (!summaryTouched.value) summary.value = autoSummary.value;
  saveOpen.value = true;
}

async function doSave() {
  const p = page.value;
  if (!p || !boot.user || saving.value) return;
  saving.value = true;
  saveError.value = '';
  const snap = text.value;
  try {
    const r = await post<SaveAnswer>('/api/wikiedit/save', {
      wiki: target.value, title: p.title, text: snap, summary: summary.value, minor: s.minor, watch: s.watch, isNew: !p.exists,
      baseRevid: p.exists ? p.revid : undefined, basetimestamp: p.timestamp || undefined, starttimestamp: p.starttimestamp, use: use.value, changes: useCount(use.value),
    });
    saveOpen.value = false;
    if (r.conflict && r.current) {
      conflict.value = { mine: snap, current: r.current, diff: null };
      try {
        conflict.value.diff = (await post<{ html: string }>('/api/wikiedit/diff', { wiki: target.value, title: p.title, fromText: r.current.text, text: snap })).html;
      } catch {}
      return;
    }
    saved.value = r;
    localStorage.removeItem(draftKey(target.value, p.title));
    try {
      const fresh = await post<EditPage>('/api/wikiedit/load', { wiki: target.value, title: r.title || p.title });
      page.value = fresh;
      if (text.value === snap) text.value = fresh.text;
    } catch {
      page.value = { ...p, exists: true, text: snap, revid: r.revid || p.revid, timestamp: r.timestamp || p.timestamp };
    }
    use.value = {};
    summary.value = '';
    summaryTouched.value = false;
    clearViews();
  } catch (e) {
    saveError.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function keepMine() {
  const c = conflict.value;
  if (!c) return;
  page.value = { ...c.current };
  text.value = c.mine;
  conflict.value = null;
  clearViews();
}
function takeTheirs() {
  const c = conflict.value;
  if (!c) return;
  page.value = { ...c.current };
  text.value = c.current.text;
  use.value = {};
  conflict.value = null;
  clearViews();
}
async function copyMine() {
  if (conflict.value) try { await navigator.clipboard.writeText(conflict.value.mine); } catch {}
}

const SWITCHES = ['NOTOC', 'FORCETOC', 'NOEDITSECTION', 'NEWSECTIONLINK', 'HIDDENCAT', 'INDEX', 'NOINDEX', 'STATICREDIRECT', 'DISAMBIG'];

const commands = computed<Cmd[]>(() => {
  const noPage = !page.value;
  const vis = visual.value;
  const src = noPage || vis;
  return [
    { id: 'undo', label: 'Undo', icon: 'arrow-back-up', tab: 'home', group: 'History', keys: 'Ctrl+Z', disabled: noPage || (!vis && !hist.value.undo), run: undo },
    { id: 'redo', label: 'Redo', icon: 'arrow-forward-up', tab: 'home', group: 'History', keys: 'Ctrl+Y', disabled: noPage || (!vis && !hist.value.redo), run: redo },
    { id: 'bold', label: 'Bold', icon: 'bold', tab: 'home', group: 'Text', keys: 'Ctrl+B', disabled: noPage, run: () => fmt("'''", "'''", t('Bold text'), 'bold') },
    { id: 'italic', label: 'Italic', icon: 'italic', tab: 'home', group: 'Text', keys: 'Ctrl+I', disabled: noPage, run: () => fmt("''", "''", t('Italic text'), 'italic') },
    { id: 'underline', label: 'Underline', icon: 'underline', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<u>', '</u>', t('Text'), 'underline') },
    { id: 'strike', label: 'Strikethrough', icon: 'strikethrough', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<s>', '</s>', t('Text'), 'strike') },
    { id: 'sup', label: 'Superscript', icon: 'superscript', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<sup>', '</sup>', t('Text'), 'sup') },
    { id: 'sub', label: 'Subscript', icon: 'subscript', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<sub>', '</sub>', t('Text'), 'sub') },
    { id: 'small', label: 'Small text', icon: 'text-size', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<small>', '</small>', t('Text')) },
    { id: 'code', label: 'Code', icon: 'code', tab: 'home', group: 'Text', disabled: noPage, run: () => fmt('<code>', '</code>', t('Text')) },
    { id: 'nowiki', label: 'Show as plain text', icon: 'cursor-text', tab: 'home', group: 'Text', disabled: src, run: () => fmt('<nowiki>', '</nowiki>', t('Text')) },
    {
      id: 'heading', label: 'Heading', icon: 'heading', tab: 'home', group: 'Paragraph', disabled: noPage, value: vis ? '' : String(level.value || 0),
      options: [{ value: '0', label: 'Paragraph' }, { value: '2', label: 'Heading 2' }, { value: '3', label: 'Heading 3' }, { value: '4', label: 'Heading 4' }, { value: '5', label: 'Heading 5' }, { value: '6', label: 'Heading 6' }],
      pick: setHeading, run: () => setHeading('2'),
    },
    { id: 'ul', label: 'Bulleted list', icon: 'list', tab: 'home', group: 'Paragraph', disabled: noPage, run: () => lines('*', 'ul') },
    { id: 'ol', label: 'Numbered list', icon: 'list-numbers', tab: 'home', group: 'Paragraph', disabled: noPage, run: () => lines('#', 'ol') },
    { id: 'indent', label: 'Indent', icon: 'indent-increase', tab: 'home', group: 'Paragraph', disabled: noPage, run: () => lines(':', 'indent') },
    { id: 'outdent', label: 'Outdent', icon: 'indent-decrease', tab: 'home', group: 'Paragraph', disabled: noPage, run: outdent },
    { id: 'deflist', label: 'Definition list', icon: 'list-details', tab: 'home', group: 'Paragraph', disabled: src, run: () => lines(';') },
    { id: 'quote', label: 'Quotation', icon: 'blockquote', tab: 'home', group: 'Paragraph', disabled: noPage, run: () => fmt('<blockquote>', '</blockquote>', t('Text')) },
    { id: 'link', label: 'Link', icon: 'link', tab: 'home', group: 'Links', big: true, disabled: noPage, run: () => openDlg('link') },
    { id: 'extlink', label: 'Web link', icon: 'world', tab: 'home', group: 'Links', disabled: noPage, run: () => openDlg('extlink') },
    { id: 'unlink', label: 'Remove link', icon: 'unlink', tab: 'home', group: 'Links', hidden: !vis, disabled: noPage, run: () => ve.value?.exec('unlink') },
    { id: 'find', label: 'Find', icon: 'search', tab: 'home', group: 'Find', keys: 'Ctrl+F', disabled: src, run: () => code('find') },
    { id: 'replace', label: 'Replace', icon: 'replace', tab: 'home', group: 'Find', keys: 'Ctrl+H', disabled: src, run: () => code('replace') },

    { id: 'ref', label: 'Reference', icon: 'quote', tab: 'insert', group: 'References', big: true, disabled: noPage, run: () => put('<ref>${1}</ref>${0}', '<ref></ref>') },
    { id: 'reflist', label: 'References list', icon: 'list', tab: 'insert', group: 'References', disabled: noPage, run: () => put('<references />${0}', '<references />') },
    { id: 'ins-template', label: 'Template', icon: 'braces', tab: 'insert', group: 'Objects', big: true, disabled: noPage, run: () => openDlg('tpl-insert') },
    { id: 'ins-image', label: 'Image', icon: 'photo', tab: 'insert', group: 'Objects', big: true, disabled: noPage, run: () => openDlg('media-insert') },
    { id: 'ins-table', label: 'Table', icon: 'table', tab: 'insert', group: 'Objects', big: true, disabled: noPage, run: () => openDlg('table-new') },
    { id: 'ins-chart', label: 'Chart', icon: 'chart-bar', tab: 'insert', group: 'Objects', big: true, disabled: noPage, run: () => openDlg('chart') },
    { id: 'signature', label: 'Signature', icon: 'signature', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('~~~~${0}', '~~~~') },
    { id: 'hr', label: 'Horizontal line', icon: 'separator', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('\n----\n${0}', '----') },
    { id: 'br', label: 'Line break', icon: 'corner-down-left', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('<br />${0}', '<br />') },
    { id: 'comment', label: 'Hidden comment', icon: 'message-off', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('<!-- ${1} -->${0}', '<!--  -->') },
    { id: 'chars', label: 'Special characters', icon: 'omega', tab: 'insert', group: 'Text', disabled: noPage, run: () => openDlg('chars') },
    { id: 'math', label: 'Formula', icon: 'math', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('<math>${1}</math>${0}', '<math></math>') },
    { id: 'codeblock', label: 'Code block', icon: 'source-code', tab: 'insert', group: 'Text', disabled: noPage, run: () => put('<syntaxhighlight lang="${1}">\n${2}\n</syntaxhighlight>${0}', '<syntaxhighlight lang="">\n</syntaxhighlight>') },
    { id: 'category', label: 'Category', icon: 'category-plus', tab: 'insert', group: 'Page', disabled: noPage, run: () => put(`[[${catNs.value}:\${1}]]\${0}`, `[[${catNs.value}:]]`) },
    { id: 'redirect', label: 'Redirect', icon: 'arrow-forward', tab: 'insert', group: 'Page', disabled: src, run: () => put('#REDIRECT [[${1}]]${0}', '#REDIRECT [[]]') },
    {
      id: 'switch', label: 'Behaviour switch', icon: 'toggle-left', tab: 'insert', group: 'Page', disabled: noPage, value: '',
      options: [{ value: '', label: 'Behaviour switch' }, ...SWITCHES.map((x) => ({ value: x, label: `__${x}__` }))],
      pick: (v) => { if (v) put(`__${v}__\${0}`, `__${v}__`); }, run: () => {},
    },

    { id: 'table-new', label: 'Insert table', icon: 'table-plus', tab: 'table', group: 'Table', big: true, disabled: noPage, run: () => openDlg('table-new') },
    { id: 'table-edit', label: 'Edit table', icon: 'table-options', tab: 'table', group: 'Table', big: true, disabled: src, run: () => openDlg('table-edit') },
    { id: 'table-paste', label: 'Paste a table', icon: 'clipboard-text', tab: 'table', group: 'Table', big: true, disabled: noPage, run: () => openDlg('table-paste') },
    { id: 'table-skeleton', label: 'Empty table', icon: 'table-row', tab: 'table', group: 'Quick', disabled: noPage, run: () => put('{| class="wikitable"\n|+ ${1}\n! ${2} !! ${3}\n|-\n| ${4} || ${5}\n|}\n${0}', '{| class="wikitable"\n|-\n|\n|}') },
    { id: 'table-sortable', label: 'Sortable table', icon: 'arrows-sort', tab: 'table', group: 'Quick', disabled: noPage, run: () => put('{| class="wikitable sortable"\n! ${1} !! ${2}\n|-\n| ${3} || ${4}\n|}\n${0}', '{| class="wikitable sortable"\n|-\n|\n|}') },

    { id: 'upload', label: 'Upload', icon: 'upload', tab: 'media', group: 'Files', big: true, disabled: noPage, run: () => openDlg('media-upload') },
    { id: 'image', label: 'Insert image', icon: 'photo-plus', tab: 'media', group: 'Files', big: true, disabled: noPage, run: () => openDlg('media-insert') },
    { id: 'gallery', label: 'Gallery', icon: 'layout-grid', tab: 'media', group: 'Files', big: true, disabled: noPage, run: () => openDlg('media-gallery') },

    { id: 'tpl-insert', label: 'Insert template', icon: 'braces', tab: 'templates', group: 'Templates', big: true, disabled: noPage, run: () => openDlg('tpl-insert') },
    { id: 'tpl-edit', label: 'Edit template', icon: 'edit', tab: 'templates', group: 'Templates', big: true, disabled: src, run: () => openDlg('tpl-edit') },
    { id: 'tpl-create', label: 'Create a template', icon: 'template', tab: 'templates', group: 'Templates', big: true, disabled: noPage, run: () => openDlg('tpl-create') },
    { id: 'tpl-match', label: 'Go to the matching bracket', icon: 'arrows-left-right', tab: 'templates', group: 'Code', keys: 'Ctrl+Shift+\\', disabled: src, run: () => code('matchBracket') },
    { id: 'tpl-select', label: 'Select template', icon: 'brackets', tab: 'templates', group: 'Code', disabled: src, run: () => code('selectTemplate') },

    { id: 'chart', label: 'Insert chart', icon: 'chart-bar', tab: 'charts', group: 'Charts', big: true, disabled: noPage, run: () => openDlg('chart') },

    { id: 'preview', label: 'Preview', icon: 'eye', tab: 'review', group: 'Check', big: true, keys: 'Alt+Shift+P', active: view.value === 'preview', disabled: noPage, run: () => { void showPreview(); } },
    { id: 'changes', label: 'Show changes', icon: 'arrows-diff', tab: 'review', group: 'Check', big: true, keys: 'Ctrl+Shift+D', active: view.value === 'changes', disabled: noPage, run: () => { void showChanges(); } },
    { id: 'save', label: 'Save', icon: 'device-floppy', tab: 'review', group: 'Check', big: true, keys: 'Ctrl+S', disabled: noPage, run: () => { void openSave(); } },
    ...PANELS.map((p): Cmd => ({ id: `panel-${p.id}`, label: p.title, icon: p.icon, tab: 'review', group: 'Tools', active: panel.value === p.id, disabled: noPage, run: () => togglePanel(p.id) })),

    { id: 'mode-source', label: 'Source mode', icon: 'code', tab: 'view', group: 'Mode', big: true, keys: 'Ctrl+Alt+1', active: s.mode === 'source', run: () => { void setMode('source'); } },
    { id: 'mode-visual', label: 'Visual mode', icon: 'file-text', tab: 'view', group: 'Mode', big: true, keys: 'Ctrl+Alt+2', active: s.mode === 'visual', disabled: visualOk.value === false, run: () => { void setMode('visual'); } },
    { id: 'mode-split', label: 'Split mode', icon: 'layout-columns', tab: 'view', group: 'Mode', big: true, keys: 'Ctrl+Alt+3', active: s.mode === 'split', run: () => { void setMode('split'); } },
    { id: 'outline', label: 'Outline', icon: 'list-tree', tab: 'view', group: 'Show', active: s.outline, run: () => { s.outline = !s.outline; } },
    { id: 'gutter', label: 'Line numbers', icon: 'list-numbers', tab: 'view', group: 'Show', active: s.gutter, run: () => { s.gutter = !s.gutter; } },
    { id: 'wrap', label: 'Wrap lines', icon: 'text-wrap', tab: 'view', group: 'Show', active: s.wrap, run: () => { s.wrap = !s.wrap; } },
    { id: 'tools', label: 'Tools panel', icon: 'layout-sidebar-right', tab: 'view', group: 'Show', active: !!panel.value, disabled: noPage, run: () => { panel.value = panel.value ? null : 'fixlinks'; } },
    { id: 'smaller', label: 'Smaller text', icon: 'text-decrease', tab: 'view', group: 'Text size', run: () => font(-1) },
    { id: 'larger', label: 'Larger text', icon: 'text-increase', tab: 'view', group: 'Text size', run: () => font(1) },
    { id: 'palette', label: 'Editor commands', icon: 'terminal-2', tab: 'view', group: 'Code', keys: 'Ctrl+Shift+P', run: () => openPalette() },
    { id: 'keys', label: 'Keyboard shortcuts', icon: 'keyboard', tab: 'view', group: 'Code', keys: 'Ctrl+Shift+/', run: () => { dlg.value = 'keys'; } },
    { id: 'fold-all', label: 'Fold all', icon: 'fold', tab: 'view', group: 'Code', keys: 'Ctrl+Alt+[', disabled: src, run: () => code('foldAll') },
    { id: 'unfold-all', label: 'Unfold all', icon: 'fold-down', tab: 'view', group: 'Code', keys: 'Ctrl+Alt+]', disabled: src, run: () => code('unfoldAll') },
    { id: 'goto-line', label: 'Go to line', icon: 'arrow-bar-to-down', tab: 'view', group: 'Code', keys: 'Ctrl+G', disabled: src, run: () => code('gotoLine') },
    { id: 'goto-section', label: 'Go to section', icon: 'hash', tab: 'view', group: 'Code', keys: 'Ctrl+Shift+O', disabled: noPage, run: () => openPalette('§ ') },
    { id: 'select-next', label: 'Select the next match', icon: 'select', tab: 'view', group: 'Cursors', keys: 'Ctrl+D', disabled: src, run: () => code('selectNext') },
    { id: 'select-all-matches', label: 'Select every match', icon: 'checks', tab: 'view', group: 'Cursors', keys: 'Ctrl+Shift+L', disabled: src, run: () => code('selectAllMatches') },
    { id: 'cursor-above', label: 'Add a cursor above', icon: 'arrow-bar-up', tab: 'view', group: 'Cursors', keys: 'Alt+Shift+↑', disabled: src, run: () => code('addCursorAbove') },
    { id: 'cursor-below', label: 'Add a cursor below', icon: 'arrow-bar-down', tab: 'view', group: 'Cursors', keys: 'Alt+Shift+↓', disabled: src, run: () => code('addCursorBelow') },
    { id: 'fullscreen', label: 'Full screen', icon: 'maximize', tab: 'view', group: 'Window', run: fullScreen },

    { id: 'open', label: 'Open a page', icon: 'folder-open', run: openDialog },
    { id: 'back', label: 'Back to {site}', icon: 'arrow-left', run: goBack },
    { id: 'suggest', label: 'Show suggestions', icon: 'bulb', keys: 'Ctrl+Space', disabled: src, run: () => code('complete') },
    { id: 'fold', label: 'Fold here', icon: 'fold-up', keys: 'Ctrl+Shift+[', disabled: src, run: () => code('fold') },
    { id: 'unfold', label: 'Unfold here', icon: 'fold-down', keys: 'Ctrl+Shift+]', disabled: src, run: () => code('unfold') },
    { id: 'toggle-comment', label: 'Comment out', icon: 'message-off', keys: 'Ctrl+/', disabled: src, run: () => code('comment') },
    { id: 'line-up', label: 'Move line up', icon: 'arrow-up', keys: 'Alt+↑', disabled: src, run: () => code('moveLineUp') },
    { id: 'line-down', label: 'Move line down', icon: 'arrow-down', keys: 'Alt+↓', disabled: src, run: () => code('moveLineDown') },
    { id: 'line-copy', label: 'Copy line down', icon: 'copy', disabled: src, run: () => code('copyLineDown') },
    { id: 'line-delete', label: 'Delete line', icon: 'trash', keys: 'Ctrl+Shift+K', disabled: src, run: () => code('deleteLine') },
    { id: 'line-select', label: 'Select line', icon: 'line', keys: 'Ctrl+L', disabled: src, run: () => code('selectLine') },
    ...secs.value.slice(0, 80).map((x): Cmd => ({ id: `sec-${x.index}`, label: `§ ${x.title}`, icon: 'hash', disabled: noPage, run: () => goSection(x.index) })),
  ];
});

function inEditor(e: KeyboardEvent) {
  const el = e.target as Element | null;
  return !!el?.closest?.('.we-editor, .wi-ve-body');
}
function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented) return;
  if (isPaletteKey(e)) { e.preventDefault(); openPalette(); return; }
  if (isShortcutsKey(e)) { e.preventDefault(); dlg.value = 'keys'; return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyF' && targetWiki.value) { e.preventDefault(); pageSearch.value = true; return; }
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (!mod && e.altKey && e.shiftKey && (k === 'p' || e.code === 'KeyP')) { e.preventDefault(); void showPreview(); return; }
  if (!mod) return;
  if (e.altKey && !e.shiftKey && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
    e.preventDefault();
    void setMode((['source', 'visual', 'split'] as EditMode[])[Number(e.code.slice(-1)) - 1]);
    return;
  }
  if (e.altKey || !page.value) return;
  if (k === 's' && !e.shiftKey) { e.preventDefault(); void openSave(); }
  else if (k === 'd' && e.shiftKey) { e.preventDefault(); void showChanges(); }
  else if (k === 'o' && e.shiftKey) { e.preventDefault(); openPalette('§ '); }
  else if (!e.shiftKey && inEditor(e) && ['Digit0', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) { e.preventDefault(); setHeading(e.code.slice(-1)); }
  else if (!e.shiftKey && !visual.value && inEditor(e) && (k === 'b' || k === 'i')) {
    e.preventDefault();
    if (k === 'b') fmt("'''", "'''", t('Bold text'));
    else fmt("''", "''", t('Italic text'));
  }
}
function beforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) { e.preventDefault(); e.returnValue = ''; }
}
onBeforeRouteLeave(() => (dirty.value ? window.confirm(t('You have unsaved changes. Leave anyway? A draft is kept in this browser.')) : true));

onMounted(() => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', beforeUnload);
  const w = qs('wiki');
  if (w && /^[a-z0-9_]+$/.test(w) && w !== target.value) target.value = w;
  else { void checkVisual(target.value); void loadNs(target.value); }
  if (titleInput.value.trim()) setTimeout(() => { if (targetWiki.value) void open(); }, 0);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('beforeunload', beforeUnload);
});
watch(targetWiki, (w, old) => { if (w && !old && !page.value && titleInput.value.trim() && qs('title')) void open(); });
watch(() => route.query.panel, (v) => { const p = panelOf(v); if (p) panel.value = p; });
watch(() => route.query.recipe, (v) => { if (typeof v === 'string' && v && page.value) void runRecipe(v); });

const fmtTime = (iso: string | null) => (iso ? iso.replace('T', ' ').replace('Z', '') : '');
const panelInfo = computed(() => PANELS.find((p) => p.id === panel.value) || null);
const modes: { id: EditMode; icon: string; label: string }[] = [
  { id: 'source', icon: 'code', label: 'Source' },
  { id: 'visual', icon: 'file-text', label: 'Visual' },
  { id: 'split', icon: 'layout-columns', label: 'Split' },
];
</script>

<template>
  <div class="we-app" :class="[`is-${s.mode}`]">
    <header class="we-top">
      <button type="button" class="we-ibtn" :title="t('Back to {site}')" :aria-label="t('Back to {site}')" @click="goBack"><i class="ti ti-arrow-left"></i></button>
      <div class="we-docbox">
        <button type="button" class="we-doc" :title="t('Search pages') + ' (Ctrl+Shift+F)'" @click="targetWiki ? (pageSearch = true) : openDialog()">
          <i class="ti ti-file-text" aria-hidden="true"></i>
          <span class="we-doc-title">{{ page ? page.title : t('Open a page') }}</span>
          <i v-if="targetWiki" class="ti ti-search we-doc-search" aria-hidden="true"></i>
        </button>
        <button v-if="targetWiki" type="button" class="we-doc-wiki" :title="t('Change wiki')" @click="openDialog">{{ target }}</button>
      </div>
      <div class="we-badges">
        <span v-if="page && !page.exists" class="badge bg-green-lt">{{ t('New page') }}</span>
        <span v-if="page?.redirect" class="badge bg-orange-lt">{{ t('Redirect') }}</span>
        <span v-if="protectedLevel" class="badge bg-red-lt"><i class="ti ti-lock me-1"></i>{{ protectedLevel }}</span>
        <span v-if="page && page.contentmodel !== 'wikitext'" class="badge bg-orange-lt">{{ page.contentmodel }}</span>
        <span v-if="dirty" class="badge bg-yellow-lt"><i class="ti ti-point-filled me-1"></i>{{ t('Unsaved changes') }}</span>
      </div>
      <div class="we-quick" role="toolbar" :aria-label="t('Quick access')">
        <button type="button" class="we-ibtn" :disabled="!page || (!visual && !hist.undo)" :title="t('Undo') + ' (Ctrl+Z)'" @click="undo"><i class="ti ti-arrow-back-up"></i></button>
        <button type="button" class="we-ibtn" :disabled="!page || (!visual && !hist.redo)" :title="t('Redo') + ' (Ctrl+Y)'" @click="redo"><i class="ti ti-arrow-forward-up"></i></button>
        <div class="we-modes" role="radiogroup" :aria-label="t('Editing mode')">
          <button
            v-for="m in modes" :key="m.id" type="button" role="radio" :aria-checked="s.mode === m.id" :class="{ on: s.mode === m.id }"
            :disabled="m.id === 'visual' && visualOk === false" :title="m.id === 'visual' && visualOk === false ? t('Visual editing is not available on this wiki.') : t(m.label)" @click="setMode(m.id)"
          ><i :class="`ti ti-${m.icon}`" aria-hidden="true"></i><span>{{ t(m.label) }}</span></button>
        </div>
        <button type="button" class="we-ibtn" :title="t('Editor commands') + ' (Ctrl+Shift+P)'" @click="openPalette()"><i class="ti ti-terminal-2"></i></button>
        <button type="button" class="btn btn-primary we-save-btn" :disabled="!page" :title="t('Save') + ' (Ctrl+S)'" @click="openSave"><i class="ti ti-device-floppy"></i><span>{{ t('Save') }}</span></button>
      </div>
    </header>

    <Ribbon v-model:tab="s.ribbon" v-model:collapsed="s.ribbonCollapsed" :commands="commands" />

    <div class="we-body">
      <aside v-if="s.outline && editing" class="we-left">
        <Outline :sections="secs" :current="currentSection" :length="text.length" @go="goSection" />
      </aside>

      <section class="we-center">
        <div v-if="draftOffer && editing" class="we-bar is-info" role="status">
          <i class="ti ti-device-floppy"></i>
          <span class="wi-grow">{{ t('A draft of this page from {when} is saved in this browser.', { when: new Date(draftOffer.at).toLocaleString() }) }}<span v-if="page && draftOffer.revid !== page.revid"> {{ t('The page has changed since then.') }}</span></span>
          <button type="button" class="btn btn-sm btn-primary" @click="restoreDraft">{{ t('Restore') }}</button>
          <button type="button" class="btn btn-sm" @click="discardDraft">{{ t('Discard') }}</button>
        </div>
        <div v-if="saved && !saved.conflict && editing" class="we-bar is-ok" role="status">
          <i class="ti ti-circle-check"></i>
          <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }} <a v-if="targetWiki && saved.title" :href="pageUrl(targetWiki, saved.title)" target="_blank" rel="noopener">{{ saved.title }}</a></span>
          <a v-if="saved.revid && targetWiki" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
          <button type="button" class="we-ibtn" :aria-label="t('Close')" @click="saved = null"><i class="ti ti-x"></i></button>
        </div>
        <div v-if="s.mode === 'visual' && visualOk === false && editing" class="we-bar is-warn" role="status">
          <i class="ti ti-eye-off"></i><span class="wi-grow">{{ t('Visual editing is not available on this wiki.') }} <span v-if="visualWhy" class="wi-hint">{{ t(visualWhy) }}</span></span>
        </div>

        <div v-if="!page || showOpen" class="we-start">
          <div class="card we-start-card">
            <div class="card-header"><h2 class="card-title"><i class="ti ti-folder-open me-1"></i>{{ t('Open a page') }}</h2></div>
            <div class="card-body">
              <WikiChooser />
              <div class="we-openbar">
                <div class="we-title">
                  <input
                    ref="titleEl" v-model="titleInput" class="form-control" :placeholder="t('Page title')" :aria-label="t('Page title')" autocomplete="off" :disabled="!targetWiki"
                    @focus="suggestOpen = true" @blur="closeSuggest" @keydown.enter.prevent="open()" @keydown.esc="suggestOpen = false"
                  />
                  <ul v-if="suggestOpen && suggestions.length" class="we-suggest" role="listbox">
                    <li v-for="x in suggestions" :key="x" role="option"><button type="button" @mousedown.prevent="pickSuggestion(x)">{{ x }}</button></li>
                  </ul>
                </div>
                <button type="button" class="btn btn-primary" :disabled="!titleInput.trim() || !targetWiki || loading" @click="open()"><i class="ti ti-file-pencil me-1"></i>{{ loading ? t('Loading…') : t('Open') }}</button>
                <button v-if="page" type="button" class="btn" @click="showOpen = false">{{ t('Cancel') }}</button>
              </div>
              <p v-if="!targetWiki" class="wi-msg is-notice mt-2"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
              <p v-if="loadError" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ loadError }}</span></p>
              <p v-if="page" class="wi-hint mt-2 mb-0">
                {{ page.exists ? t('Revision {id}', { id: page.revid }) + ' · ' + fmtTime(page.timestamp) : t('New page') }}
                <a v-if="targetWiki && page.exists" :href="pageUrl(targetWiki, page.title)" target="_blank" rel="noopener" class="ms-1">{{ page.title }} <i class="ti ti-external-link"></i></a>
              </p>
            </div>
          </div>
        </div>

        <div v-if="conflict && page && !showOpen" class="we-scroll-area">
          <div class="card we-conflict">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-git-merge me-1"></i>{{ t('Edit conflict') }}</h3></div>
            <div class="card-body">
              <p class="wi-hint">{{ t('Someone saved this page after you opened it (revision {id}).', { id: conflict.current.revid }) }}</p>
              <h4 class="we-h">{{ t('Changes from the current version to yours') }}</h4>
              <DiffTable v-if="conflict.diff" :html="conflict.diff" />
              <p v-else-if="conflict.diff === ''" class="wi-hint">{{ t('The two versions are the same.') }}</p>
              <div class="row g-2 mt-1">
                <div class="col-12 col-md-6"><label class="form-label">{{ t('Your text') }}</label><textarea class="form-control wi-mono we-merge" readonly :value="conflict.mine" :dir="rtl ? 'rtl' : 'ltr'"></textarea></div>
                <div class="col-12 col-md-6"><label class="form-label">{{ t('Current text') }}</label><textarea class="form-control wi-mono we-merge" readonly :value="conflict.current.text" :dir="rtl ? 'rtl' : 'ltr'"></textarea></div>
              </div>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" @click="keepMine"><i class="ti ti-check me-1"></i>{{ t('Keep my text') }}</button>
                <button type="button" class="btn" @click="takeTheirs"><i class="ti ti-download me-1"></i>{{ t('Use the current text') }}</button>
                <button type="button" class="btn" @click="copyMine"><i class="ti ti-copy me-1"></i>{{ t('Copy my text') }}</button>
              </div>
            </div>
          </div>
        </div>

        <div v-show="editing && view === 'edit'" class="we-work" :class="[`side-${splitSide}`]">
          <div v-if="s.mode === 'split'" class="we-split-toggle" role="radiogroup" :aria-label="t('Show')">
            <button type="button" role="radio" :aria-checked="splitSide === 'source'" :class="{ on: splitSide === 'source' }" @click="splitSide = 'source'"><i class="ti ti-code me-1"></i>{{ t('Source') }}</button>
            <button type="button" role="radio" :aria-checked="splitSide === 'preview'" :class="{ on: splitSide === 'preview' }" @click="splitSide = 'preview'"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
          </div>
          <div v-show="s.mode !== 'visual' || visualOk === false" class="we-pane we-src">
            <CodeEditor
              ref="editor" v-model="text" class="we-cm" :rtl="rtl" :lang="ctx.lang" :font-size="s.fontSize" :wrap="s.wrap" :gutter="s.gutter" :wiki="target" :label="t('Wikitext')"
              :placeholder="page ? (page.exists ? '' : t('Start writing the new page…')) : ''"
              @selection="onSelection" @history="hist = $event" @cursor="onCursor" @scroll="onEditorScroll" @problems="problems = $event"
            />
          </div>
          <div v-if="s.mode === 'split' && page" class="we-pane we-live">
            <SplitPreview ref="sp" :text="text" :wiki="target" :title="page.title" @jump="goSection" @rendered="onRendered" />
          </div>
          <div v-if="s.mode === 'visual' && visualOk !== false && page" ref="visEl" class="we-pane we-vis" @scroll.passive="onVisScroll">
            <VisualEditor
              ref="ve" :ctx="ctx" :active="visual && editing"
              @text="onVisualText" @busy="veBusy = $event" @unavailable="onVisualUnavailable" @node="onNode" @ask="onVisualAsk"
            />
          </div>
        </div>

        <div v-if="editing && view !== 'edit'" class="we-scroll-area">
          <div class="we-viewbar">
            <button type="button" class="btn btn-sm" @click="view = 'edit'"><i class="ti ti-arrow-left me-1"></i>{{ t('Back to editing') }}</button>
            <strong class="we-viewname"><i :class="view === 'preview' ? 'ti ti-eye' : 'ti ti-arrows-diff'" class="me-1"></i>{{ view === 'preview' ? t('Preview') : t('Changes') }}</strong>
            <button
              v-if="(view === 'preview' && previewFor !== null && previewFor !== text) || (view === 'changes' && diffFor !== null && diffFor !== text)"
              type="button" class="btn btn-sm ms-auto" @click="refreshView"
            ><i class="ti ti-refresh me-1"></i>{{ t('Update') }}</button>
          </div>
          <p v-if="viewBusy" class="wi-hint">{{ t('Loading…') }}</p>
          <p v-if="viewError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ viewError }}</span></p>
          <div v-if="view === 'preview' && !viewBusy" class="card we-paper"><div class="card-body we-preview mw-parser-output" :dir="rtl ? 'rtl' : 'ltr'" :lang="ctx.lang" v-html="previewHtml"></div></div>
          <template v-if="view === 'changes' && !viewBusy">
            <p v-if="!dirty" class="wi-hint">{{ t('No changes yet.') }}</p>
            <div v-else-if="diffHtml" class="card"><div class="card-body"><DiffTable :html="diffHtml" /></div></div>
          </template>
        </div>
      </section>

      <div v-if="panel && page" class="we-scrim" aria-hidden="true" @click="panel = null"></div>
      <aside v-if="panel && page" class="we-right" :aria-label="t('Tools')">
        <div class="we-right-head">
          <select v-model="panel" class="form-select form-select-sm" :aria-label="t('Tools')">
            <option v-for="p in PANELS" :key="p.id" :value="p.id">{{ t(p.title) }}</option>
          </select>
          <button type="button" class="we-ibtn" :aria-label="t('Close')" :title="t('Close')" @click="panel = null"><i class="ti ti-x"></i></button>
        </div>
        <div class="we-right-body">
          <div v-if="proposal" class="card we-proposal">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-diff me-1"></i>{{ t('Proposed change') }}: {{ proposal.label }}</h3></div>
            <div class="card-body">
              <p v-if="proposal.note" class="wi-hint">{{ proposal.note }}</p>
              <p v-if="proposalError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ proposalError }}</span></p>
              <p v-else-if="proposal.text === proposal.basis" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('Nothing to change.') }}</span></p>
              <template v-else>
                <p v-if="proposalStale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
                <p v-if="proposalDiff === null" class="wi-hint">{{ t('Loading…') }}</p>
                <DiffTable v-else :html="proposalDiff" inline />
              </template>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary btn-sm" :disabled="proposalStale || proposal.text === proposal.basis" @click="applyProposal"><i class="ti ti-check me-1"></i>{{ t('Apply to the editor') }}</button>
                <button type="button" class="btn btn-sm" @click="proposal = null; proposalError = ''">{{ t('Discard') }}</button>
              </div>
            </div>
          </div>
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i :class="`ti ti-${panelInfo?.icon} me-1`"></i>{{ t(panelInfo?.title || '') }}</h3></div>
            <div class="card-body">
              <FixLinksPanel v-if="panel === 'fixlinks'" :ctx="ctx" @propose="propose" />
              <CategoriesPanel v-else-if="panel === 'categories'" :ctx="ctx" @propose="propose" />
              <RefsPanel v-else-if="panel === 'refs'" :ctx="ctx" @propose="propose" />
              <TagsPanel v-else-if="panel === 'tags'" :ctx="ctx" @propose="propose" />
              <RulesPanel v-else-if="panel === 'rules'" :ctx="ctx" @propose="propose" />
              <DisambigPanel v-else-if="panel === 'disambig'" :ctx="ctx" @propose="propose" />
              <RedirectsPanel v-else-if="panel === 'redirects'" :ctx="ctx" @propose="propose" />
              <FileUsagePanel v-else-if="panel === 'fileusage'" :ctx="ctx" @propose="propose" />
              <TranslatePanel v-else-if="panel === 'translate'" :ctx="ctx" :selection="sel" @propose="propose" />
              <ImportPanel v-else-if="panel === 'import'" :ctx="ctx" :selection="sel" @propose="propose" />
              <OcrPanel v-else-if="panel === 'ocr'" :ctx="ctx" @propose="propose" />
              <WikidataPanel v-else-if="panel === 'wikidata'" :wiki="ctx.wiki" :title="page.title" :exists="page.exists" :lang="ctx.lang" :source-lang="ctx.sourceLang" />
              <PageActionsPanel v-else :wiki="ctx.wiki" :title="page.title" :exists="page.exists" />
            </div>
          </div>
          <p class="wi-hint we-note">{{ t('Nothing is saved until you press Save.') }}</p>
        </div>
      </aside>
    </div>

    <footer class="we-statusbar" role="status">
      <span v-if="page"><i class="ti ti-hash" aria-hidden="true"></i>{{ sectionName }}</span>
      <span v-if="page && !visual">{{ t('Line {line}, column {col}', lineCol) }}</span>
      <button
        v-if="page && !visual" type="button" class="we-probbtn" :class="{ on: problemsOpen }" :aria-expanded="problemsOpen"
        :title="t('Problems')" @click="problemsOpen = !problemsOpen"
      >
        <span class="is-error"><i class="ti ti-circle-x" aria-hidden="true"></i>{{ problemCount.error }}</span>
        <span class="is-warning"><i class="ti ti-alert-triangle" aria-hidden="true"></i>{{ problemCount.warning }}</span>
        <span class="is-spelling"><i class="ti ti-abc" aria-hidden="true"></i>{{ problemCount.spelling }}</span>
      </button>
      <span v-if="page">{{ t('{n} words', { n: words }) }}</span>
      <span v-if="page" class="d-none d-md-inline">{{ t('{n} characters', { n: text.length }) }}</span>
      <span v-if="veBusy" class="we-busy"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>{{ t('Converting…') }}</span>
      <span class="ms-auto">{{ t(modes.find((m) => m.id === s.mode)?.label || '') }}</span>
      <span v-if="page" :class="dirty ? 'we-st-dirty' : 'we-st-clean'"><i :class="dirty ? 'ti ti-point-filled' : 'ti ti-check'" aria-hidden="true"></i>{{ dirty ? t('Unsaved changes') : t('No changes yet.') }}</span>
    </footer>

    <div v-if="problemsOpen && page && !visual" class="we-problems" role="dialog" :aria-label="t('Problems')">
      <div class="we-problems-head">
        <strong>{{ t('Problems') }}</strong>
        <button type="button" class="btn btn-sm btn-icon" :aria-label="t('Close')" @click="problemsOpen = false"><i class="ti ti-x" aria-hidden="true"></i></button>
      </div>
      <div v-if="!problems.length" class="we-problems-empty"><i class="ti ti-circle-check" aria-hidden="true"></i>{{ t('No problems found') }}</div>
      <ul v-else class="we-problems-list">
        <li v-for="(p, i) in problems.slice(0, 300)" :key="i">
          <button type="button" :class="'is-' + p.severity" @click="goProblem(p)">
            <i :class="'ti ti-' + (p.severity === 'error' ? 'circle-x' : p.severity === 'warning' ? 'alert-triangle' : 'abc')" aria-hidden="true"></i>
            <span class="we-problems-msg">{{ p.message }}<template v-if="p.fix"> → {{ p.fix }}</template></span>
            <span class="we-problems-line">{{ t('Line {line}', { line: p.line ?? '' }) }}</span>
          </button>
        </li>
      </ul>
    </div>

    <PageSearch v-if="targetWiki" v-model:open="pageSearch" :wiki="target" @pick="onSearchPick" @item="onSearchItem" />
    <EditorPalette v-model:open="palette" :commands="commands" :query="paletteQuery" />
    <ShortcutsDialog v-if="dlg === 'keys'" :open="true" @update:open="closeDlg" />
    <TableDialog v-if="dlg === 'table-new' || dlg === 'table-edit' || dlg === 'table-paste'" :open="true" :ctx="ctx" :cursor="dlgCursor" :mode="dlg === 'table-edit' ? 'edit' : dlg === 'table-paste' ? 'paste' : 'new'" @update:open="closeDlg" @edit="applyEdit" />
    <MediaDialog v-if="dlg === 'media-upload' || dlg === 'media-insert' || dlg === 'media-gallery'" :open="true" :ctx="ctx" :cursor="dlgCursor" :mode="dlg === 'media-upload' ? 'upload' : dlg === 'media-gallery' ? 'gallery' : 'insert'" @update:open="closeDlg" @edit="applyEdit" />
    <TemplateDialog v-if="dlg === 'tpl-insert' || dlg === 'tpl-edit'" :open="true" :ctx="nodeTpl ? nodeCtx : ctx" :cursor="dlgCursor" :mode="dlg === 'tpl-edit' ? 'edit' : 'insert'" @update:open="closeDlg" @edit="applyEdit" />
    <TemplateWizard v-if="dlg === 'tpl-create'" :open="true" :ctx="ctx" @update:open="closeDlg" />
    <ChartDialog v-if="dlg === 'chart'" :open="true" :ctx="ctx" :cursor="dlgCursor" @update:open="closeDlg" @edit="applyEdit" />
    <LinkDialog v-if="dlg === 'link' || dlg === 'extlink'" :open="true" :wiki="target" :selection="dlgCursor.text" :external="dlg === 'extlink'" @update:open="closeDlg" @insert="insertLink" />
    <CharsDialog v-if="dlg === 'chars'" :open="true" @update:open="closeDlg" @insert="insertChar" />
    <NodeDialog v-if="dlg === 'node'" :open="true" :text="nodeText" :busy="nodeBusy" :error="nodeError" :rtl="rtl" @update:open="closeDlg" @apply="applyNode" />

    <ZModal v-model:open="saveOpen" :title="t('Save changes')" :primary="saving ? t('Saving…') : t('Save')" icon="device-floppy" @primary="doSave">
      <div class="we-save">
        <LoginCard v-if="!boot.user" />
        <p v-if="page && !dirty && page.exists" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('There are no changes to save.') }}</span></p>
        <label class="form-label" for="we-summary">{{ t('Edit summary') }}</label>
        <input id="we-summary" v-model="summary" class="form-control" maxlength="450" :dir="rtl ? 'rtl' : 'auto'" @input="summaryTouched = true" />
        <p class="wi-hint">{{ t('“· {site}” is added at the end.') }}</p>
        <label class="form-check mt-2"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('This is a minor edit') }}</span></label>
        <label class="form-label mt-2" for="we-watch">{{ t('Watchlist') }}</label>
        <select id="we-watch" v-model="s.watch" class="form-select form-select-sm">
          <option value="preferences">{{ t('As in my preferences') }}</option>
          <option value="watch">{{ t('Watch this page') }}</option>
          <option value="unwatch">{{ t('Stop watching') }}</option>
          <option value="nochange">{{ t('Do not change') }}</option>
        </select>
        <p v-if="saveError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ saveError }}</span></p>
      </div>
    </ZModal>
  </div>
</template>

<style>
.we-app { position: fixed; inset: 0; z-index: 10; display: flex; flex-direction: column; background: var(--z-surface-2); color: var(--z-fg); font-size: 15px; }
.we-top { display: flex; align-items: center; gap: .4rem; padding: .35rem .6rem; background: var(--z-surface); border-bottom: 1px solid var(--z-border); height: 52px; flex: none; box-sizing: border-box; overflow: hidden; }
.we-ibtn { display: inline-grid; place-items: center; width: 40px; height: 40px; flex: none; border: 0; border-radius: 10px; background: transparent; color: var(--z-fg); font-size: 1.2rem; cursor: pointer; }
.we-ibtn:hover:not(:disabled) { background: var(--z-hover); }
.we-ibtn:disabled { opacity: .4; cursor: default; }
.we-ibtn:focus-visible, .we-doc:focus-visible, .we-modes button:focus-visible { outline: 2px solid var(--z-brand); outline-offset: 1px; }
.we-doc { display: inline-flex; align-items: center; gap: .45rem; min-width: 0; max-width: 40vw; min-height: 40px; padding: .2rem .6rem; border: 1px solid transparent; border-radius: 10px; background: transparent; color: var(--z-fg); font: inherit; cursor: pointer; }
.we-doc:hover { background: var(--z-hover); border-color: var(--z-border); }
.we-doc > i { font-size: 1.25rem; color: var(--z-brand); }
.we-doc-title { font-weight: 600; font-size: 1rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.we-docbox { display: inline-flex; align-items: center; gap: .25rem; min-width: 0; }
.we-doc-search { font-size: 1rem !important; color: var(--z-fg-muted) !important; }
.we-doc-wiki { font: inherit; font-size: .8rem; padding: .1rem .55rem; border: 1px solid transparent; border-radius: 999px; background: var(--z-brand-soft); color: var(--z-fg); white-space: nowrap; cursor: pointer; }
.we-doc-wiki:hover { border-color: color-mix(in srgb, var(--z-brand) 35%, transparent); }
.we-badges { display: flex; gap: .3rem; flex-wrap: nowrap; overflow: hidden; min-width: 0; }
.we-quick { display: flex; align-items: center; gap: .2rem; margin-inline-start: auto; }
.we-modes { display: inline-flex; padding: 3px; border-radius: 12px; background: var(--z-surface-2); border: 1px solid var(--z-border); margin: 0 .25rem; }
.we-modes button { display: inline-flex; align-items: center; gap: .3rem; min-height: 34px; padding: 0 .65rem; border: 0; border-radius: 9px; background: transparent; color: var(--z-fg-muted); font: inherit; font-size: .875rem; cursor: pointer; }
.we-modes button.on { background: var(--z-surface); color: var(--z-brand); font-weight: 600; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
.we-modes button:disabled { opacity: .45; cursor: not-allowed; }
.we-save-btn { display: inline-flex; align-items: center; gap: .35rem; min-height: 40px; border-radius: 10px; }
.we-body { flex: 1 1 auto; min-height: 0; display: flex; position: relative; }
.we-left { width: 15.5rem; flex: none; background: var(--z-surface); border-inline-end: 1px solid var(--z-border); min-height: 0; }
.we-center { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.we-right { width: 25rem; flex: none; display: flex; flex-direction: column; min-height: 0; background: var(--z-surface-2); border-inline-start: 1px solid var(--z-border); }
.we-right-head { display: flex; align-items: center; gap: .4rem; padding: .5rem .6rem; background: var(--z-surface); border-bottom: 1px solid var(--z-border); }
.we-right-body { flex: 1 1 auto; overflow-y: auto; padding: .75rem; display: flex; flex-direction: column; gap: .75rem; }
.we-right-body > .card { margin: 0; }
.we-proposal .wi-diff-wrap { max-height: 45vh; overflow: auto; }
.we-scrim { display: none; }
.we-bar { display: flex; align-items: center; gap: .5rem; padding: .45rem .75rem; font-size: .9rem; border-bottom: 1px solid var(--z-border); flex-wrap: wrap; }
.we-bar.is-info { background: color-mix(in srgb, var(--z-brand) 9%, var(--z-surface)); }
.we-bar.is-ok { background: color-mix(in srgb, var(--z-green, #2fb344) 11%, var(--z-surface)); }
.we-bar.is-warn { background: color-mix(in srgb, var(--z-orange, #f76707) 11%, var(--z-surface)); }
.we-bar > i { font-size: 1.15rem; }
.we-start { flex: 1 1 auto; overflow-y: auto; padding: clamp(.75rem, 4vw, 3rem) .75rem; }
.we-start-card { max-width: 44rem; margin: 0 auto; }
.we-start-card .wi-choosers { box-shadow: none; border: 0; margin-bottom: .5rem; }
.we-start-card .wi-choosers > .card-body { padding: 0; }
.we-openbar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.we-title { position: relative; flex: 1 1 16rem; min-width: 0; }
.we-suggest { position: absolute; z-index: 20; left: 0; right: 0; top: 100%; margin: 2px 0 0; padding: 4px 0; list-style: none; background: var(--z-surface); border: 1px solid var(--z-border-strong); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.12); max-height: 18rem; overflow-y: auto; }
.we-suggest button { display: block; width: 100%; text-align: start; padding: .45rem .75rem; border: 0; background: transparent; color: var(--z-fg); font: inherit; overflow-wrap: anywhere; }
.we-suggest button:hover { background: var(--z-hover); }
.we-work { flex: 1 1 auto; min-height: 0; display: flex; position: relative; }
.we-pane { flex: 1 1 0; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.we-src { padding: .5rem; }
.we-src .we-cm { flex: 1 1 auto; min-height: 0; height: 100%; }
.we-live { background: var(--z-surface); border-inline-start: 1px solid var(--z-border); }
.we-live > * { flex: 1 1 auto; min-height: 0; height: 100%; }
.we-vis { overflow-y: auto; padding: clamp(.5rem, 2vw, 1.5rem); }
.we-vis .wi-ve { max-width: 56rem; width: 100%; margin: 0 auto; box-shadow: 0 2px 10px rgba(0,0,0,.06); }
.we-split-toggle { display: none; }
.we-scroll-area { flex: 1 1 auto; overflow-y: auto; padding: .75rem; min-height: 0; }
.we-viewbar { display: flex; align-items: center; gap: .6rem; margin-bottom: .75rem; flex-wrap: wrap; }
.we-viewname { font-size: 1rem; }
.we-paper { max-width: 56rem; margin: 0 auto; }
.we-preview { overflow-wrap: anywhere; line-height: 1.6; }
.we-preview img { max-width: 100%; height: auto; }
.we-preview table { max-width: 100%; display: block; overflow-x: auto; }
.we-merge { height: 16rem; font-size: .8rem; }
.we-h { margin: .75rem 0 .5rem; font-size: .95rem; font-weight: 650; }
.we-save { display: flex; flex-direction: column; gap: .25rem; min-width: min(28rem, 80vw); }
.we-note { margin: 0; }
.we-statusbar { display: flex; align-items: center; gap: 1rem; padding: .25rem .75rem; height: 30px; flex: none; box-sizing: border-box; overflow: hidden; white-space: nowrap; font-size: .875rem; color: var(--z-fg-muted); background: var(--z-surface); border-top: 1px solid var(--z-border); overflow-x: auto; white-space: nowrap; }
.we-statusbar span { display: inline-flex; align-items: center; gap: .25rem; }
.we-probbtn { display: inline-flex; align-items: center; gap: .6rem; height: 24px; padding: 0 .5rem; border: 1px solid transparent; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.we-probbtn:hover, .we-probbtn.on { background: var(--z-hover); border-color: var(--z-border); }
.we-probbtn .is-error i, .we-problems .is-error i { color: #d93025; }
.we-probbtn .is-warning i, .we-problems .is-warning i { color: #e37400; }
.we-probbtn .is-spelling i, .we-problems .is-spelling i { color: #1a73e8; }
.we-problems { position: fixed; inset-inline-start: .75rem; bottom: 36px; z-index: 30; width: min(34rem, calc(100vw - 1.5rem)); max-height: min(22rem, 50vh); display: flex; flex-direction: column; background: var(--z-surface); border: 1px solid var(--z-border); border-radius: 12px; box-shadow: var(--z-shadow-lg, 0 8px 28px rgba(0,0,0,.18)); overflow: hidden; }
.we-problems-head { display: flex; align-items: center; justify-content: space-between; padding: .4rem .5rem .4rem .9rem; border-bottom: 1px solid var(--z-border); }
.we-problems-empty { display: flex; align-items: center; gap: .5rem; padding: 1.25rem; color: var(--z-fg-muted); }
.we-problems-empty i { color: #188038; font-size: 1.2rem; }
.we-problems-list { list-style: none; margin: 0; padding: .25rem; overflow-y: auto; }
.we-problems-list button { display: flex; align-items: center; gap: .55rem; width: 100%; padding: .4rem .55rem; border: 0; border-radius: 8px; background: transparent; color: var(--z-fg); font: inherit; font-size: .9rem; text-align: start; cursor: pointer; }
.we-problems-list button:hover, .we-problems-list button:focus-visible { background: var(--z-hover); outline: none; }
.we-problems-msg { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.we-problems-line { flex: none; color: var(--z-fg-muted); font-size: .8rem; }
.we-st-dirty { color: var(--z-orange, #b35900); }
.we-st-clean { color: var(--z-green, #2f7d32); }
.we-busy .spinner-border { width: .8rem; height: .8rem; }
.we-panel { display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.we-panel .wi-actions { margin: .35rem 0 .15rem; }
.we-checks { display: flex; flex-direction: column; gap: .1rem; }
.we-scroll { max-height: 16rem; overflow-y: auto; }
.we-list .list-group-item { padding: .35rem .25rem; background: transparent; overflow-wrap: anywhere; }
.we-list .list-group-item.is-off { opacity: .5; text-decoration: line-through; }
.we-catrow, .we-oprow { display: flex; align-items: center; gap: .25rem; min-width: 0; }
.we-from { color: var(--z-fg-muted); }
.we-red { color: var(--z-red); }
.we-sub { border-top: 1px solid var(--z-border); padding-top: .5rem; margin-top: .25rem; display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.we-plain { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: .15rem; font-size: .875rem; overflow-wrap: anywhere; }
.we-sugg { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: .15rem; }
.we-key { flex: 0 1 7rem !important; }
.we-lang { flex: 0 1 5rem !important; }
.we-all { flex: 0 1 12rem !important; }
.we-ref { border: 1px solid var(--z-border); border-radius: 8px; padding: .4rem .5rem; display: flex; flex-direction: column; gap: .3rem; min-width: 0; }
.we-ref.is-off { opacity: .6; }
.we-url { overflow-wrap: anywhere; font-size: .85rem; }
.we-code { font-size: .78rem; }
.we-details summary { cursor: pointer; font-size: .875rem; }
.we-item { margin: 0; overflow-wrap: anywhere; }
@media (max-width: 1199.98px) {
  .we-right { position: absolute; inset-block: 0; inset-inline-end: 0; z-index: 30; width: min(26rem, 100vw); box-shadow: -8px 0 24px rgba(0,0,0,.18); }
  .we-scrim { display: block; position: absolute; inset: 0; z-index: 25; background: rgba(28,28,28,.3); }
}
@media (max-width: 991.98px) {
  .we-left { display: none; }
  .we-badges { display: none; }
  .is-split .we-split-toggle { display: flex; position: absolute; z-index: 5; inset-block-end: .75rem; inset-inline-end: .75rem; padding: 3px; border-radius: 12px; background: var(--z-surface); border: 1px solid var(--z-border-strong); box-shadow: 0 4px 14px rgba(0,0,0,.15); }
  .we-split-toggle button { min-height: 40px; padding: 0 .8rem; border: 0; border-radius: 9px; background: transparent; color: var(--z-fg-muted); font: inherit; }
  .we-split-toggle button.on { background: var(--z-brand-soft); color: var(--z-brand); font-weight: 600; }
  .is-split .side-source .we-live { display: none; }
  .is-split .side-preview .we-src { display: none !important; }
  .we-live { border-inline-start: 0; }
}
@media (max-width: 767.98px) {
  .we-modes button span, .we-save-btn span { display: none; }
  .we-doc { max-width: none; flex: 1 1 auto; }
  .we-docbox { flex: 1 1 auto; }
  .we-top { gap: .15rem; padding: .3rem .35rem; }
  .we-src { padding: .25rem; }
}
</style>
