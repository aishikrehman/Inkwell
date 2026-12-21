<script setup lang="ts">
import { SITE_NAME } from '@wi/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { TOOLS, colorOf, type WmColor } from '@/lib/tools';
import { pinned, recent } from '@/lib/toolprefs';
import { recentPages } from '@/lib/recent';
import { target } from '@/lib/wikis';
import { UI_LANGUAGES, lang, switchLang, t } from '@/lib/i18n';
import { closePalette, openPalette, paletteOpen, paletteQuery } from '@/lib/palette';
import { theme, wide } from './theme';
import './palette.css';

interface Item {
  key: string;
  group: string;
  icon: string;
  label: string;
  hint?: string;
  wm?: WmColor;
  badge?: string;
  score: number;
  run: () => void;
}

const GROUPS = ['Pinned tools', 'Recent tools', 'Tools', 'Recent pages', 'Pages', 'Actions'];
const PAGES = [
  { path: '/tools', label: 'All tools', hint: 'Every tool, with filters', icon: 'apps' },
  { path: '/wiki/Help:Contents', label: 'Help', hint: 'How the tools work', icon: 'help-circle' },
  { path: '/wiki/Special:Preferences', label: 'Preferences', hint: 'Appearance and tool defaults', icon: 'settings' },
  { path: '/wiki/Special:MyEdits', label: 'My edits', hint: 'Edits saved with these tools', icon: 'history' },
  { path: '/wiki/Special:Gadget', label: 'Install on a wiki', hint: 'Use the tools on any wiki as a gadget', icon: 'puzzle' },
  { path: '/wiki/Help:API', label: 'API documentation', hint: 'The public API, with examples', icon: 'api' },
  { path: '/wiki/Special:SpecialPages', label: 'Special pages', hint: 'All tools and pages', icon: 'list-details' },
  { path: '/', label: 'Main Page', hint: SITE_NAME, icon: 'home' },
];

const route = useRoute();
const router = useRouter();
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const at = ref(0);
let opener: HTMLElement | null = null;

const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();

function match(q: string, text: string): number {
  const s = fold(text);
  if (!q || !s) return 0;
  if (s === q) return 100;
  if (s.startsWith(q)) return 90;
  const i = s.indexOf(q);
  if (i > 0) return /[\s\-_/:(]/.test(s[i - 1]) ? 75 : 60;
  let pos = 0;
  let gaps = 0;
  for (const ch of q) {
    const n = s.indexOf(ch, pos);
    if (n < 0) return 0;
    gaps += n - pos;
    pos = n + 1;
  }
  return Math.max(5, 40 - gaps);
}

const best = (q: string, texts: string[]) => texts.reduce((m, x) => Math.max(m, match(q, x)), 0);
const go = (path: string) => () => { void router.push(path); };
const darkNow = () => theme.value === 'dark' || (theme.value === 'auto' && typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
const wikiOf = () => target.value || recentPages.value[0]?.wiki || '';
const withQuery = (path: string, q: Record<string, string>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  return s ? `${path}?${s}` : path;
};

const items = computed<Item[]>(() => {
  const raw = paletteQuery.value.trim();
  const q = fold(raw);
  const out: Item[] = [];

  for (const x of TOOLS) {
    const pin = pinned.value.indexOf(x.id);
    const rec = recent.value.indexOf(x.id);
    const s = q ? best(q, [x.name, t(x.name), x.id, x.short, t(x.short), ...x.tags, ...x.tags.map((g) => t(g))]) : 0;
    if (q && !s) continue;
    if (!q && pin < 0 && rec < 0) continue;
    const boost = (pin >= 0 ? 30 - pin : 0) + (rec >= 0 ? 15 - rec : 0);
    out.push({
      key: `tool:${x.id}`,
      group: q ? 'Tools' : pin >= 0 ? 'Pinned tools' : 'Recent tools',
      icon: x.icon,
      label: t(x.name),
      hint: t(x.short),
      wm: colorOf(x.category),
      badge: pin >= 0 ? 'pin' : rec >= 0 ? 'history' : undefined,
      score: q ? s + boost / 3 : 100 + boost,
      run: go(x.path),
    });
  }

  for (const p of recentPages.value.slice(0, q ? 20 : 5)) {
    const s = q ? best(q, [p.title]) : 50;
    if (!s) continue;
    out.push({
      key: `page:${p.wiki}:${p.title}`,
      group: 'Recent pages',
      icon: 'file-text',
      label: p.title,
      hint: p.wiki,
      score: s,
      run: go(withQuery('/tool/wikiedit', { wiki: p.wiki, title: p.title })),
    });
  }

  PAGES.forEach((p, n) => {
    const s = q ? best(q, [p.label, t(p.label), p.hint, t(p.hint), p.path]) : 40 - n;
    if (!s) return;
    out.push({ key: `site:${p.path}`, group: 'Pages', icon: p.icon, label: t(p.label), hint: t(p.hint), score: s, run: go(p.path) });
  });

  const actions: Omit<Item, 'group' | 'score'>[] = [];
  if (raw) {
    const wiki = wikiOf();
    actions.push(
      { key: 'act:edit', icon: 'edit', label: t('Open “{title}” in WikiEdit', { title: raw }), hint: wiki, run: go(withQuery('/tool/wikiedit', { wiki, title: raw })) },
      { key: 'act:health', icon: 'heartbeat', label: t('Check health of “{title}”', { title: raw }), hint: wiki, run: go(withQuery('/tool/health', { wiki, title: raw })) },
    );
  }
  const dark = darkNow();
  actions.push(
    { key: 'act:theme', icon: dark ? 'sun' : 'moon', label: t(dark ? 'Light mode' : 'Dark mode'), hint: t('Mode'), run: () => { theme.value = dark ? 'light' : 'dark'; } },
    { key: 'act:width', icon: wide.value ? 'layout-distribute-vertical' : 'arrows-horizontal', label: t(wide.value ? 'Standard width' : 'Wide width'), hint: t('Width'), run: () => { wide.value = !wide.value; } },
  );
  for (const l of UI_LANGUAGES) {
    if (l.code === lang.value) continue;
    actions.push({ key: `act:lang:${l.code}`, icon: 'language', label: l.native, hint: t('Language'), run: () => { void switchLang(l.code); } });
  }
  actions.forEach((a, n) => {
    const fixed = a.key === 'act:edit' || a.key === 'act:health';
    const s = !q ? (a.key.startsWith('act:lang') ? 0 : 30 - n) : fixed ? 1 : best(q, [a.label, a.hint || '', a.key.slice(4)]);
    if (!s) return;
    out.push({ ...a, group: 'Actions', score: s });
  });

  const order = (g: string) => GROUPS.indexOf(g);
  if (q) {
    const top = new Map<string, number>();
    for (const x of out) top.set(x.group, Math.max(top.get(x.group) || 0, x.score));
    out.sort((a, b) => (a.group === b.group ? b.score - a.score : a.group === 'Actions' ? 1 : b.group === 'Actions' ? -1 : (top.get(b.group)! - top.get(a.group)!) || order(a.group) - order(b.group)));
  } else out.sort((a, b) => order(a.group) - order(b.group) || b.score - a.score);
  const perGroup = new Map<string, number>();
  return out.filter((x) => {
    const n = (perGroup.get(x.group) || 0) + 1;
    perGroup.set(x.group, n);
    return n <= (q ? 8 : 6);
  });
});

const groups = computed(() => {
  const res: { name: string; items: { item: Item; index: number }[] }[] = [];
  items.value.forEach((item, index) => {
    const last = res[res.length - 1];
    if (last && last.name === item.group) last.items.push({ item, index });
    else res.push({ name: item.group, items: [{ item, index }] });
  });
  return res;
});

watch(paletteQuery, () => { at.value = 0; });
watch(() => items.value.length, (n) => { if (at.value >= n) at.value = Math.max(0, n - 1); });

watch(paletteOpen, async (v) => {
  if (v) {
    opener = document.activeElement as HTMLElement | null;
    at.value = 0;
    document.documentElement.classList.add('wi-cmdk-lock');
    await nextTick();
    input.value?.focus();
    input.value?.select();
  } else {
    document.documentElement.classList.remove('wi-cmdk-lock');
    opener?.focus?.();
    opener = null;
  }
});

watch(() => route.fullPath, () => { if (paletteOpen.value) closePalette(); });

function choose(item: Item | undefined) {
  if (!item) return;
  const keep = item.key.startsWith('act:theme') || item.key.startsWith('act:width');
  item.run();
  if (!keep) closePalette();
}

function scrollTo() {
  void nextTick(() => list.value?.querySelector<HTMLElement>(`#wi-cmdk-${at.value}`)?.scrollIntoView({ block: 'nearest' }));
}

function key(e: KeyboardEvent) {
  const n = items.value.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); at.value = (at.value + 1) % n; scrollTo(); }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); at.value = (at.value - 1 + n) % n; scrollTo(); }
  else if (e.key === 'Home' && n && e.ctrlKey) { e.preventDefault(); at.value = 0; scrollTo(); }
  else if (e.key === 'End' && n && e.ctrlKey) { e.preventDefault(); at.value = n - 1; scrollTo(); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(items.value[at.value]); }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  else if (e.key === 'Tab') e.preventDefault();
}

function onGlobal(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (paletteOpen.value) closePalette();
    else openPalette();
  }
}

onMounted(() => document.addEventListener('keydown', onGlobal));
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobal);
  document.documentElement.classList.remove('wi-cmdk-lock');
});
</script>

<template>
  <Teleport to="body">
    <div v-if="paletteOpen" class="wi-cmdk-back" @mousedown.self="closePalette()">
      <div class="wi-cmdk card" role="dialog" aria-modal="true" :aria-label="t('Search {site}')">
        <div class="wi-cmdk-head">
          <i class="ti ti-search"></i>
          <input
            ref="input"
            v-model="paletteQuery"
            type="text"
            autocomplete="off"
            spellcheck="false"
            role="combobox"
            aria-expanded="true"
            aria-controls="wi-cmdk-list"
            aria-autocomplete="list"
            :aria-activedescendant="items.length ? `wi-cmdk-${at}` : undefined"
            :placeholder="t('Search tools, pages and actions')"
            :aria-label="t('Search')"
            @keydown="key"
          >
          <button type="button" class="wi-cmdk-close" :aria-label="t('Close')" @click="closePalette()"><i class="ti ti-x"></i></button>
        </div>
        <div id="wi-cmdk-list" ref="list" class="wi-cmdk-list" role="listbox" :aria-label="t('Results')">
          <template v-for="g in groups" :key="g.name">
            <div class="wi-cmdk-group" role="presentation">{{ t(g.name) }}</div>
            <div
              v-for="{ item, index } in g.items"
              :id="`wi-cmdk-${index}`"
              :key="item.key"
              role="option"
              :aria-selected="index === at"
              :class="['wi-cmdk-item', { 'is-on': index === at }]"
              :data-wm="item.wm"
              @mousemove="at = index"
              @click="choose(item)"
            >
              <span :class="['wi-cmdk-ico', item.wm ? 'wm-tint' : '']"><i :class="`ti ti-${item.icon}`"></i></span>
              <span class="wi-cmdk-txt"><b>{{ item.label }}</b><small v-if="item.hint">{{ item.hint }}</small></span>
              <i v-if="item.badge" :class="`ti ti-${item.badge} wi-cmdk-badge`" aria-hidden="true"></i>
              <i class="ti ti-corner-down-left wi-cmdk-enter" aria-hidden="true"></i>
            </div>
          </template>
          <p v-if="!items.length" class="wi-cmdk-empty">{{ t('Nothing found.') }}</p>
        </div>
        <div class="wi-cmdk-foot" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd>{{ t('to move') }}</span>
          <span><kbd>↵</kbd>{{ t('to open') }}</span>
          <span><kbd>Esc</kbd>{{ t('to close') }}</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>
