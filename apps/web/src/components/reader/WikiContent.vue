<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';

const props = defineProps<{ html: string; styles: string; lang: string; dir: 'ltr' | 'rtl'; wrap?: 'page' | 'diff' }>();
const emit = defineEmits<{ navigate: [href: string]; rendered: [] }>();
const host = ref<HTMLElement | null>(null);
let root: ShadowRoot | null = null;

const BASE = `
:host { display: block; }
.wk-paper { color-scheme: light; background: #fff; color: #202122; padding: 1rem 1.25rem 1.5rem; border-radius: .75rem; font-size: 1rem; line-height: 1.6; overflow-wrap: break-word; }
.wk-paper img, .wk-paper video { max-width: 100%; height: auto; }
.wk-paper .mw-editsection { font-size: .8125rem; margin-inline-start: .5em; white-space: nowrap; }
.wk-paper a:focus-visible { outline: 2px solid #36c; outline-offset: 2px; border-radius: 2px; }
.wk-scroll { overflow-x: auto; max-width: 100%; }
.wk-diff table.diff { width: 100%; border-collapse: separate; table-layout: fixed; }
@media (max-width: 720px) {
  .wk-paper { padding: .75rem .85rem 1rem; }
  .wk-paper .infobox, .wk-paper .wikitable, .wk-paper .navbox, .wk-paper table.sidebar { display: block; float: none !important; width: auto !important; max-width: 100%; overflow-x: auto; margin-inline: 0 !important; }
  .wk-paper figure, .wk-paper .thumb { float: none !important; margin-inline: auto !important; }
}
@media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; } }
`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function body(): string {
  if (props.wrap === 'diff') {
    return `<div class="wk-scroll wk-diff"><table class="diff diff-type-table diff-contentalign-left" data-mw="interface"><colgroup><col class="diff-marker"><col class="diff-content"><col class="diff-marker"><col class="diff-content"></colgroup><tbody>${props.html}</tbody></table></div>`;
  }
  return props.html;
}

function render() {
  if (!host.value) return;
  root ||= host.value.attachShadow({ mode: 'open' });
  root.innerHTML = `${props.styles ? `<link rel="stylesheet" href="${esc(props.styles)}">` : ''}<style>${BASE}</style><div class="wk-paper vector-body mw-body-content" lang="${esc(props.lang)}" dir="${props.dir}">${body()}</div>`;
  emit('rendered');
}

function scrollToId(id: string): boolean {
  const el = root?.getElementById(id) || root?.querySelector(`[name="${CSS.escape(id)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return true;
}

function onClick(e: Event) {
  const me = e as MouseEvent;
  if (me.defaultPrevented || me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
  const a = me.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement);
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (!href) return;
  if (href.startsWith('#')) {
    me.preventDefault();
    const id = decodeURIComponent(href.slice(1));
    if (scrollToId(id)) history.replaceState(history.state, '', `${location.pathname}${location.search}#${encodeURIComponent(id)}`);
    return;
  }
  if (href.startsWith('/read/') || href.startsWith('/tool/')) {
    me.preventDefault();
    emit('navigate', href);
    return;
  }
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
}

onMounted(() => {
  render();
  root?.addEventListener('click', onClick);
});
watch(() => [props.html, props.styles, props.lang, props.dir, props.wrap], render);

defineExpose({ scrollToId, root: () => root });
</script>

<template>
  <div ref="host" class="rd-content"></div>
</template>
