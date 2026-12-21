<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';

export interface PreviewSection { index: number; level: number; line: string; anchor: string }
interface Preview { html: string; sections: PreviewSection[]; base: string; lang: string }

const props = withDefaults(defineProps<{ text: string; wiki: string; title: string; delay?: number }>(), { delay: 1200 });
const emit = defineEmits<{ jump: [index: number]; rendered: [sections: PreviewSection[]] }>();

const frame = ref<HTMLIFrameElement | null>(null);
const busy = ref(false);
const error = ref('');
const data = ref<Preview | null>(null);
const dark = ref(false);
const ready = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let partTimer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
let partSeq = 0;
let shown = '';
let fullFor = '';
let chunkTexts: string[] = [];
let chunkable = false;

const HEADING = /^(={1,6})[^=\n].*?\1[ \t]*(?:<!--.*?-->[ \t]*)*$/gm;
function chunksOf(src: string): string[] {
  const out: string[] = [];
  let last = 0;
  HEADING.lastIndex = 0;
  for (let m = HEADING.exec(src); m; m = HEADING.exec(src)) {
    out.push(src.slice(last, m.index));
    last = m.index;
  }
  out.push(src.slice(last));
  return out;
}

function outputOf(root: Element): Element {
  return root.querySelector(':scope > .mw-parser-output') || root;
}

function group(doc: Document, out: Element): HTMLElement[] {
  const groups: Node[][] = [[]];
  for (const n of Array.from(out.childNodes)) {
    if (n.nodeType === 1 && (n as Element).matches('h1, h2, h3, h4, h5, h6, .mw-heading')) groups.push([]);
    groups[groups.length - 1].push(n);
  }
  return groups.map((g, i) => {
    const d = doc.createElement('div');
    d.className = 'wi-chunk';
    d.dataset.chunk = String(i);
    d.append(...g);
    return d;
  });
}

function markHeadings(root: Element) {
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) if (headingId(h)) h.setAttribute('tabindex', '0');
}

const empty = computed(() => !props.text.trim());
const head = computed(() => (data.value ? `${data.value.base}\n${data.value.lang}` : ''));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const FRAME_CSS = `
:root { color-scheme: light; --fg: #202122; --muted: #54595d; --bg: #fff; --line: #c8ccd1; --soft: #f8f9fa; --link: #3366cc; --visited: #795cb2; --new: #d73333; --hl: #fff4c2; }
html.skin-theme-clientpref-night { color-scheme: dark; --fg: #eaecf0; --muted: #a2a9b1; --bg: #101418; --line: #3a3f45; --soft: #1b2026; --link: #88a3e8; --visited: #a799cd; --new: #fd7865; --hl: #4a3f12; }
html, body { margin: 0; background: var(--bg); color: var(--fg); }
body { font: 16px/1.6 'Google Sans', 'Noto Sans Bengali', system-ui, sans-serif; padding: 1rem 1.25rem 3rem; overflow-wrap: break-word; }
a { color: var(--link); text-decoration: none; } a:hover { text-decoration: underline; } a:visited { color: var(--visited); } a.new, a.new:visited { color: var(--new); }
h1, h2, h3, h4, h5, h6 { color: var(--fg); line-height: 1.3; margin: 1.2em 0 .4em; cursor: pointer; border-radius: 6px; scroll-margin-top: .5rem; }
h1, h2 { font-family: 'Linux Libertine', Georgia, 'Noto Serif Bengali', serif; font-weight: 400; border-bottom: 1px solid var(--line); padding-bottom: .15em; }
h1 { font-size: 1.8em; } h2 { font-size: 1.5em; } h3 { font-size: 1.2em; } h4, h5, h6 { font-size: 1em; }
h1:hover, h2:hover, h3:hover, h4:hover, h5:hover, h6:hover, h1:focus-visible, h2:focus-visible, h3:focus-visible, h4:focus-visible, h5:focus-visible, h6:focus-visible { background: var(--hl); outline: none; }
.mw-heading { margin: 0; }
p { margin: .5em 0; }
img { max-width: 100%; height: auto; }
table.wikitable { border-collapse: collapse; background: var(--soft); color: var(--fg); margin: 1em 0; }
table.wikitable > * > tr > th, table.wikitable > * > tr > td { border: 1px solid var(--line); padding: .25em .5em; }
table.wikitable > * > tr > th { background: color-mix(in srgb, var(--soft) 70%, var(--line)); }
.infobox { float: right; clear: right; margin: 0 0 1em 1em; max-width: 22em; border: 1px solid var(--line); background: var(--soft); font-size: .88em; }
html[dir=rtl] .infobox { float: left; clear: left; margin: 0 1em 1em 0; }
figure, .thumb { margin: .5em 0 1em 1.2em; float: right; clear: right; }
figure[typeof~='mw:File/Frameless'], figure[typeof~='mw:File'] { float: none; margin: .5em 0; }
figure.mw-halign-left { float: left; clear: left; margin: .5em 1.2em 1em 0; }
figure.mw-halign-center { float: none; margin: .5em auto; display: table; }
figure.mw-halign-none { float: none; margin: .5em 0; }
figure > figcaption, .thumbcaption { font-size: .88em; color: var(--muted); padding: .3em 0; }
figure[typeof~='mw:File/Thumb'], figure[typeof~='mw:File/Frame'] { border: 1px solid var(--line); background: var(--soft); padding: 3px; display: table; }
figure[typeof~='mw:File/Thumb'] > figcaption, figure[typeof~='mw:File/Frame'] > figcaption { display: table-caption; caption-side: bottom; padding: .3em .4em; }
.reflist, .references { font-size: .9em; }
sup.reference { line-height: 1; }
pre, code { font-family: ui-monospace, Consolas, monospace; background: var(--soft); border: 1px solid var(--line); border-radius: 4px; }
pre { padding: .75em; white-space: pre-wrap; } code { padding: 0 .25em; }
blockquote { border-inline-start: 3px solid var(--line); margin: 1em 0; padding: 0 1em; color: var(--muted); }
.mw-empty-elt, .mw-editsection { display: none; }
.wi-chunk { display: contents; }
.navbox { border: 1px solid var(--line); margin-top: 1em; font-size: .88em; width: 100%; }
html.skin-theme-clientpref-night .infobox, html.skin-theme-clientpref-night .navbox { color: var(--fg); }
.wi-target { animation: wi-flash 1.2s ease-out; }
@keyframes wi-flash { from { background: var(--hl); } to { background: transparent; } }
`;

const srcdoc = computed(() => {
  const d = data.value;
  if (!d) return '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
  const styles = `${d.base}w/load.php?lang=${encodeURIComponent(d.lang)}&modules=${encodeURIComponent('ext.cite.styles|mediawiki.page.gallery.styles|site.styles')}&only=styles&skin=vector-2022`;
  return `<!doctype html><html lang="${esc(d.lang)}"><head><meta charset="utf-8"><base href="${esc(d.base)}" target="_blank"><link rel="stylesheet" href="${esc(styles)}"><style>${FRAME_CSS}</style></head><body class="mw-body-content"><main id="wi-root"></main></body></html>`;
});

function docOf(): Document | null {
  return frame.value?.contentDocument || null;
}

function applyTheme() {
  docOf()?.documentElement.classList.toggle('skin-theme-clientpref-night', dark.value);
}

function headingId(h: Element): string {
  return h.id || h.querySelector('.mw-headline')?.id || h.closest('.mw-heading')?.querySelector('[id]')?.id || '';
}

function render() {
  const doc = docOf();
  const d = data.value;
  if (!doc || !ready.value || !d) return;
  const root = doc.getElementById('wi-root');
  if (!root) return;
  if (shown === d.html) return;
  const scroller = doc.scrollingElement || doc.documentElement;
  const top = scroller.scrollTop;
  const box = doc.createElement('div');
  box.innerHTML = d.html;
  const out = outputOf(box);
  const fresh = group(doc, out);
  const old = Array.from(root.querySelectorAll<HTMLElement>('.wi-chunk'));
  const texts = chunksOf(fullFor);
  if (chunkable && old.length === fresh.length) {
    fresh.forEach((c, i) => { if (old[i].innerHTML !== c.innerHTML) old[i].replaceChildren(...Array.from(c.childNodes)); });
  } else {
    out.replaceChildren(...fresh);
    root.replaceChildren(...Array.from(box.childNodes));
  }
  markHeadings(root);
  chunkable = fresh.length === texts.length;
  chunkTexts = texts;
  scroller.scrollTop = top;
  shown = d.html;
  if (props.text !== fullFor) onText();
}

function jumpFrom(h: Element) {
  const id = headingId(h);
  const s = data.value?.sections.find((x) => x.anchor === id);
  if (s) emit('jump', s.index);
}

function onClick(e: MouseEvent) {
  const el = e.target as Element | null;
  if (!el?.closest) return;
  const a = el.closest('a[href]');
  if (a) {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) {
      e.preventDefault();
      const id = decodeURIComponent(href.slice(1));
      const doc = docOf();
      const target = doc?.getElementById(id);
      if (target) { target.scrollIntoView({ block: 'center' }); flash(target); }
    }
    return;
  }
  const h = el.closest('h1, h2, h3, h4, h5, h6');
  if (h) jumpFrom(h);
}

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target as Element | null;
  const h = el?.closest?.('h1, h2, h3, h4, h5, h6');
  if (h) { e.preventDefault(); jumpFrom(h); }
}

function flash(el: Element) {
  el.classList.remove('wi-target');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('wi-target');
}

function onLoad() {
  const doc = docOf();
  if (!doc || !data.value) return;
  shown = '';
  ready.value = true;
  applyTheme();
  doc.addEventListener('click', onClick);
  doc.addEventListener('keydown', onKey);
  render();
}

async function refresh() {
  clearTimeout(timer);
  const n = ++seq;
  if (!props.wiki || !props.title || empty.value) {
    busy.value = false;
    error.value = '';
    return;
  }
  if (props.text === fullFor && data.value) return;
  busy.value = true;
  error.value = '';
  const snap = props.text;
  try {
    const r = await post<Preview>('/api/wikiedit/preview', { wiki: props.wiki, title: props.title, text: snap });
    if (n !== seq) return;
    fullFor = snap;
    const sameHead = data.value && `${data.value.base}\n${data.value.lang}` === `${r.base}\n${r.lang}`;
    data.value = r;
    if (sameHead) render();
    else ready.value = false;
    emit('rendered', r.sections);
  } catch (e) {
    if (n === seq) error.value = errText(e);
  } finally {
    if (n === seq) busy.value = false;
  }
}

function schedule(ms = props.delay) {
  clearTimeout(timer);
  timer = setTimeout(refresh, ms);
}

async function renderParts(idx: number[]) {
  const n = ++partSeq;
  const now = chunksOf(props.text);
  const parts = idx.map((i) => ({ i, text: now[i] }));
  try {
    const r = await post<{ parts: { i: number; html: string }[] }>('/api/wikiedit/preview/parts', { wiki: props.wiki, title: props.title, parts });
    const doc = docOf();
    if (n !== partSeq || !doc) return;
    const cur = chunksOf(props.text);
    const root = doc.getElementById('wi-root');
    if (!root || cur.length !== chunkTexts.length) return;
    const nodes = root.querySelectorAll<HTMLElement>('.wi-chunk');
    if (nodes.length !== cur.length) return;
    const scroller = doc.scrollingElement || doc.documentElement;
    const top = scroller.scrollTop;
    for (const p of r.parts) {
      const asked = parts.find((x) => x.i === p.i);
      if (!asked || cur[p.i] !== asked.text) continue;
      if (nodes[p.i].innerHTML === p.html) { chunkTexts[p.i] = asked.text; continue; }
      nodes[p.i].innerHTML = p.html;
      markHeadings(nodes[p.i]);
      chunkTexts[p.i] = asked.text;
    }
    scroller.scrollTop = top;
    error.value = '';
  } catch {}
}

const MARKUP = /[[\]{}<>'|=*#:;\n&~_]/;
function quickPatch(node: HTMLElement, before: string, after: string): boolean {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const removed = before.slice(p, before.length - q);
  const added = after.slice(p, after.length - q);
  if (MARKUP.test(removed) || MARKUP.test(added)) return false;
  let left = before.slice(Math.max(0, p - 24), p);
  const cut = Math.max(left.lastIndexOf('\n'), ...Array.from(left).map((c, i) => (MARKUP.test(c) ? i : -1)));
  left = left.slice(cut + 1);
  let right = before.slice(before.length - q, before.length - q + 24);
  const stop = right.search(MARKUP);
  if (stop >= 0) right = right.slice(0, stop);
  if (left.length + right.length < 4) return false;
  const doc = node.ownerDocument;
  const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const needle = left + removed + right;
  let hit: Text | null = null;
  let at = -1;
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const i = n.data.indexOf(needle);
    if (i >= 0) {
      if (hit) return false;
      hit = n;
      at = i;
    }
  }
  if (!hit) return false;
  hit.data = hit.data.slice(0, at + left.length) + added + hit.data.slice(at + left.length + removed.length);
  return true;
}

function quick(changed: number[], now: string[]) {
  const doc = docOf();
  const root = doc?.getElementById('wi-root');
  if (!root) return;
  const nodes = root.querySelectorAll<HTMLElement>('.wi-chunk');
  for (const i of changed) if (nodes[i] && quickPatch(nodes[i], chunkTexts[i], now[i])) chunkTexts[i] = now[i];
}

function onText() {
  if (!props.wiki || !props.title || empty.value) { schedule(150); return; }
  const now = chunksOf(props.text);
  if (!chunkable || !ready.value || now.length !== chunkTexts.length) { schedule(300); return; }
  const changed: number[] = [];
  now.forEach((c, i) => { if (c !== chunkTexts[i]) changed.push(i); });
  if (!changed.length) return;
  if (changed.length > 6) { schedule(300); return; }
  quick(changed, now);
  clearTimeout(partTimer);
  partTimer = setTimeout(() => { void renderParts(changed); }, 250);
  schedule();
}

function scrollToSection(i: number) {
  const doc = docOf();
  if (!doc) return;
  const scroller = doc.scrollingElement || doc.documentElement;
  if (i <= 0) { scroller.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const s = data.value?.sections.find((x) => x.index === i);
  if (!s) return;
  const el = doc.getElementById(s.anchor);
  const target = el?.closest('.mw-heading') || el?.closest('h1, h2, h3, h4, h5, h6') || el;
  if (target) { target.scrollIntoView({ block: 'start', behavior: 'smooth' }); flash(target); }
}

let media: MediaQueryList | null = null;
let observer: MutationObserver | null = null;

function readTheme() {
  const root = document.documentElement.classList;
  dark.value = root.contains('z-theme-dark') || (!root.contains('z-theme-light') && !!media?.matches);
}

watch(() => props.text, onText);
watch(() => [props.wiki, props.title], () => { fullFor = ''; chunkable = false; schedule(0); });
watch(dark, applyTheme);
watch(head, () => { ready.value = false; shown = ''; });

onMounted(() => {
  media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', readTheme);
  observer = new MutationObserver(readTheme);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  readTheme();
  refresh();
});

onBeforeUnmount(() => {
  clearTimeout(timer);
  clearTimeout(partTimer);
  seq++;
  partSeq++;
  media?.removeEventListener('change', readTheme);
  observer?.disconnect();
});

defineExpose({ scrollToSection, refresh });
</script>

<template>
  <section class="we-sp" :class="{ dark }" :aria-label="t('Preview')" :aria-busy="busy">
    <div class="we-sp-status" role="status" aria-live="polite">
      <span v-if="error" class="we-sp-chip is-error" :title="error"><i class="ti ti-alert-circle" aria-hidden="true"></i>{{ t('Preview failed') }}</span>
      <span v-else-if="busy" class="we-sp-chip is-busy"><i class="ti ti-loader-2 we-sp-spin" aria-hidden="true"></i>{{ t('Updating…') }}</span>
    </div>
    <div v-if="error && !data" class="we-sp-empty is-error">
      <i class="ti ti-alert-circle" aria-hidden="true"></i>
      <strong>{{ t('Preview failed') }}</strong>
      <span>{{ error }}</span>
      <button type="button" class="btn btn-sm" @click="refresh"><i class="ti ti-refresh" aria-hidden="true"></i>{{ t('Try again') }}</button>
    </div>
    <div v-else-if="empty || (!data && !busy)" class="we-sp-empty">
      <i class="ti ti-eye" aria-hidden="true"></i>
      <span>{{ t('Nothing to preview yet') }}</span>
    </div>
    <div v-else-if="!data" class="we-sp-empty">
      <i class="ti ti-loader-2 we-sp-spin" aria-hidden="true"></i>
      <span>{{ t('Loading…') }}</span>
    </div>
    <iframe
      v-show="data && !empty"
      ref="frame"
      class="we-sp-frame"
      :class="{ stale: !!error }"
      :title="t('Preview')"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
      :srcdoc="srcdoc"
      @load="onLoad"
    ></iframe>
  </section>
</template>

<style>
.we-sp { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 240px; background: #fff; border-radius: 12px; overflow: hidden; }
.we-sp.dark { background: #101418; }
.we-sp-frame { flex: 1 1 auto; width: 100%; min-height: 0; border: 0; background: transparent; }
.we-sp-frame.stale { opacity: .75; }
.we-sp-status { position: absolute; top: .5rem; inset-inline-end: .75rem; z-index: 2; pointer-events: none; }
.we-sp-chip { display: inline-flex; align-items: center; gap: .35rem; padding: .25rem .65rem; border-radius: 999px; font-size: .8rem; font-weight: 600; box-shadow: var(--z-shadow-sm); pointer-events: auto; }
.we-sp-chip.is-busy { background: var(--z-brand-soft); color: var(--z-brand); }
.we-sp-chip.is-error { background: var(--z-red-soft, #fde8e8); color: var(--z-danger, #b42318); }
.we-sp-empty { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .5rem; padding: 2rem 1rem; color: var(--z-fg-muted); text-align: center; font-size: .95rem; }
.we-sp-empty > .ti { font-size: 2rem; opacity: .7; }
.we-sp-empty.is-error { color: var(--z-danger, #b42318); }
.we-sp-empty.is-error span { color: var(--z-fg-muted); max-width: 32rem; }
.we-sp-empty .btn { display: inline-flex; align-items: center; gap: .3rem; }
.we-sp-spin { animation: we-sp-spin 1s linear infinite; }
@keyframes we-sp-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .we-sp-spin { animation: none; } .we-sp-frame { transition: none; } }
</style>
