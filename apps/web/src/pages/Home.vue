<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { boot, loginHref } from '@/lib/api';
import { lang, t } from '@/lib/i18n';
import { openPalette } from '@/lib/palette';
import { CATEGORIES, TOOLS, colorOf, statusInfo, type ToolCategory } from '@/lib/tools';
import { compact, loadToolStats, pinned, recent, toolStats } from '@/lib/toolprefs';
import ExternalTools from '@/components/external/ExternalTools.vue';
import './home.css';

const tools = TOOLS.filter((x) => x.category !== 'lists');
const byId = (ids: string[]) => ids.map((id) => TOOLS.find((x) => x.id === id)).filter((x): x is (typeof TOOLS)[number] => !!x);
const mine = computed(() => byId([...new Set([...pinned.value, ...recent.value])]).slice(0, 8));
const MAIN = ['wikiedit', 'linkfixer', 'kitcat', 'importer'];
const main = computed(() => byId(MAIN));
const CAT_ICON: Record<string, string> = { links: 'link', import: 'download', categories: 'category', lists: 'list-details', maintenance: 'tool', wikidata: 'database', editing: 'pencil', files: 'photo' };
const cats = computed(() => CATEGORIES.map((c) => ({ ...c, n: TOOLS.filter((x) => x.category === c.id).length })).filter((c) => c.n));
const totals = computed(() => {
  const all = Object.values(toolStats.value);
  return { edits: all.reduce((a, s) => a + s.edits, 0), changes: all.reduce((a, s) => a + s.changes, 0) };
});
const num = (n: number) => compact(n, lang.value);
const WAYS = [
  { icon: 'world-www', wm: 'blue', title: 'On this site', text: 'Every tool, with batch runs.', to: '/tools' },
  { icon: 'file-pencil', wm: 'green', title: 'In WikiEdit', text: 'All tools inside one editor.', to: '/tool/wikiedit' },
  { icon: 'puzzle', wm: 'red', title: 'On your wiki', text: 'Add the tools you want to your wiki.', to: '/wiki/Special:Gadget' },
];
function catLink(id: ToolCategory) {
  return { path: '/tools', query: { cat: id } };
}
onMounted(loadToolStats);
</script>

<template>
  <section class="wi-home-hero">
    <div class="container-xl">
      <div class="wi-home-hero-in">
        <div class="wi-home-hero-text">
          <h1 class="wi-home-title">{{ t('Tools for every Wikimedia wiki') }}</h1>
          <button type="button" class="wi-home-search" @click="openPalette()">
            <i class="ti ti-search" aria-hidden="true"></i>
            <span>{{ t('Search tools, pages and actions') }}</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div class="btn-list">
            <router-link to="/tools" class="btn btn-primary"><i class="ti ti-apps me-1"></i>{{ t('All tools') }}</router-link>
            <a v-if="!boot.user" :href="loginHref('/')" class="btn"><i class="ti ti-login-2 me-1"></i>{{ t('Log in') }}</a>
          </div>
        </div>
        <div class="wi-home-hero-art" aria-hidden="true">
          <span v-for="(x, i) in main" :key="x.id" class="wi-home-float wm-tint" :data-wm="colorOf(x.category)" :style="{ '--i': i }"><i :class="`ti ti-${x.icon}`"></i></span>
        </div>
      </div>
      <dl class="wi-home-stats">
        <div><dt>{{ t('Tools') }}</dt><dd>{{ TOOLS.length }}</dd></div>
        <div><dt>{{ t('Wikis') }}</dt><dd>{{ t('All') }}</dd></div>
        <div v-if="totals.edits"><dt>{{ t('Edits') }}</dt><dd>{{ num(totals.edits) }}</dd></div>
        <div v-if="totals.changes"><dt>{{ t('Changes made') }}</dt><dd>{{ num(totals.changes) }}</dd></div>
      </dl>
    </div>
  </section>

  <div class="container-xl wi-home-body">
    <section v-if="mine.length" class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-history"></i>{{ t('Continue') }}</h2>
      <div class="wi-home-row">
        <router-link v-for="x in mine" :key="x.id" :to="x.path" class="wi-home-chip">
          <span class="wi-home-chip-ico wm-tint" :data-wm="colorOf(x.category)"><i :class="`ti ti-${x.icon}`"></i></span>
          <span>{{ t(x.name) }}</span>
        </router-link>
      </div>
    </section>

    <section class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-star"></i>{{ t('Start here') }}</h2>
      <div class="wi-home-main">
        <router-link v-for="x in main" :key="x.id" :to="x.path" class="wi-home-big" :data-wm="colorOf(x.category)">
          <span class="wi-home-big-ico"><i :class="`ti ti-${x.icon}`"></i></span>
          <span class="wi-home-big-name">{{ t(x.name) }}</span>
          <span class="wi-home-big-short">{{ t(x.short) }}</span>
          <span class="wi-home-big-go">{{ t('Open') }}<i class="ti ti-arrow-right"></i></span>
        </router-link>
      </div>
    </section>

    <section class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-route"></i>{{ t('Three ways to use them') }}</h2>
      <div class="wi-home-ways">
        <router-link v-for="w in WAYS" :key="w.title" :to="w.to" class="wi-home-way" :data-wm="w.wm">
          <span class="wi-home-way-ico wm-tint"><i :class="`ti ti-${w.icon}`"></i></span>
          <span class="wi-home-way-title">{{ t(w.title) }}</span>
          <span class="wi-home-way-text">{{ t(w.text) }}</span>
        </router-link>
      </div>
    </section>

    <section class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-category"></i>{{ t('Browse by category') }}</h2>
      <div class="wi-home-cats">
        <router-link v-for="c in cats" :key="c.id" :to="catLink(c.id)" class="wi-home-cat wm-tint" :data-wm="c.color">
          <i :class="`ti ti-${CAT_ICON[c.id] || 'folder'}`"></i>
          <span class="wi-home-cat-name">{{ t(c.label) }}</span>
          <span class="wi-home-cat-n">{{ c.n }}</span>
        </router-link>
      </div>
    </section>

    <section class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-external-link"></i>{{ t('Other tools') }}</h2>
      <ExternalTools />
    </section>

    <section class="wi-home-sec">
      <h2 class="wi-home-h"><i class="ti ti-apps"></i>{{ t('All tools') }}</h2>
      <div class="wi-app-grid">
        <router-link v-for="x in tools" :key="x.id" :to="x.path" class="wi-app">
          <span class="wi-app-ico wm-tint" :data-wm="colorOf(x.category)"><i :class="`ti ti-${x.icon}`"></i></span>
          <span class="wi-app-text">
            <span class="wi-app-name">{{ t(x.name) }}</span>
            <span class="wi-app-short">{{ t(x.short) }}</span>
          </span>
          <span v-if="x.status !== 'stable'" :class="`badge bg-${statusInfo(x.status).color}-lt wi-app-badge`">{{ t(statusInfo(x.status).label) }}</span>
        </router-link>
      </div>
    </section>
  </div>
</template>
