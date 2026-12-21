<script setup lang="ts">
import { SITE_NAME } from '@wi/shared';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { editHref, noteRead, pageTools, readHref, recentReads, titleFromParam, type ReaderHit, type ReaderPage } from '@/lib/reader';
import ZEmpty from '@/components/z/ZEmpty.vue';
import WikiContent from '@/components/reader/WikiContent.vue';
import ReaderHistory from '@/components/reader/ReaderHistory.vue';
import ReaderDiff from '@/components/reader/ReaderDiff.vue';
import PageSearch from '@/components/search/PageSearch.vue';
import ReaderChanges from '@/components/reader/ReaderChanges.vue';

const route = useRoute();
const router = useRouter();
const mine = computed(() => route.name === 'reader');

const host = ref('');
const title = ref('');
const query = ref<Record<string, string>>({});
const data = shallowRef<ReaderPage | null>(null);
const busy = ref(false);
const error = ref('');
const missing = ref(false);
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
const content = ref<InstanceType<typeof WikiContent> | null>(null);
const hits = ref<ReaderHit[]>([]);
const search = ref('');
const suggestions = ref<string[]>([]);
const langFilter = ref('');
const diffTitle = ref('');
let ctrl = 0;
interface MirrorInfo { special: { name: string; arg: string } | null; talk: { talk: string; subject: string; isTalk: boolean } | null }
const info = ref<MirrorInfo | null>(null);
const infoFor = ref('');
const INFO = new Map<string, MirrorInfo>();
async function loadInfo(h: string, tt: string): Promise<MirrorInfo | null> {
  const k = `${h}|${tt}`;
  let r = INFO.get(k) || null;
  if (!r) {
    try { r = await get<MirrorInfo>(`/api/mirror/page?${new URLSearchParams({ host: h, title: tt })}`); INFO.set(k, r); } catch { r = null; }
  }
  if (h === host.value && tt === title.value) { info.value = r; infoFor.value = k; }
  return r;
}
const special = computed(() => {
  const sp = infoFor.value === `${host.value}|${title.value}` ? info.value?.special || null : null;
  if (!sp) return null;
  const known = ['RecentChanges', 'NewPages', 'Contributions', 'Random', 'Search'].find((n) => n.toLowerCase() === sp.name.toLowerCase() || (n === 'Random' && sp.name.toLowerCase() === 'randompage'));
  return { name: known || sp.name, arg: sp.arg };
});
const talk = computed(() => (infoFor.value === `${host.value}|${title.value}` ? info.value?.talk || null : null));
const SPECIAL_LABEL: Record<string, string> = { RecentChanges: 'Recent changes', NewPages: 'New pages', Contributions: 'Contributions' };
async function openSpecial(raw: { name: string; arg: string }) {
  const sp = special.value || raw;
  if (sp.name === 'Random' || sp.name.toLowerCase() === 'randompage') {
    busy.value = true;
    try {
      const r = await get<{ title: string | null }>(`/api/mirror/random?${new URLSearchParams({ host: host.value })}`);
      if (r.title) void router.replace(readHref(host.value, r.title));
    } catch (e) { error.value = errText(e); } finally { busy.value = false; }
  } else if (sp.name === 'Search') void router.replace(readHref(host.value, 'Special:Search', { search: sp.arg || '' }));
}

const CACHE = new Map<string, ReaderPage>();
function remember(key: string, p: ReaderPage) {
  CACHE.delete(key);
  CACHE.set(key, p);
  if (CACHE.size > 30) CACHE.delete(CACHE.keys().next().value as string);
}

const mode = computed<'read' | 'history' | 'diff' | 'search' | 'special'>(() => {
  const q = query.value;
  if (q.search !== undefined) return 'search';
  if (special.value) return 'special';
  if (q.action === 'history') return 'history';
  if (q.diff) return 'diff';
  return 'read';
});
const oldid = computed(() => (/^\d+$/.test(query.value.oldid || '') ? Number(query.value.oldid) : 0));
const diffTo = computed(() => {
  const d = query.value.diff || '';
  if (/^\d+$/.test(d)) return Number(d);
  return oldid.value;
});
const diffFrom = computed(() => (/^\d+$/.test(query.value.diff || '') && oldid.value ? oldid.value : undefined));
const shownTitle = computed(() => data.value?.title || diffTitle.value || title.value);
const wikiDb = ref<{ host: string; dbname: string } | null>(null);
const dbname = computed(() => data.value?.dbname || (wikiDb.value?.host === host.value ? wikiDb.value.dbname : ''));
const tools = computed(() => (data.value ? pageTools(data.value) : []));
const cats = computed(() => (data.value?.categories || []).filter((c) => !c.hidden));
const langs = computed(() => {
  const f = langFilter.value.trim().toLowerCase();
  const all = data.value?.langlinks || [];
  return f ? all.filter((l) => `${l.autonym} ${l.name} ${l.lang} ${l.title}`.toLowerCase().includes(f)) : all;
});
const wikiUrl = computed(() => `https://${host.value}/wiki/${encodeURIComponent(shownTitle.value.replace(/ /g, '_'))}`);
const recent = computed(() => recentReads().slice(0, 8));

function readRoute() {
  host.value = String(route.params.domain || '').toLowerCase();
  title.value = titleFromParam(route.params.title);
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(route.query)) if (typeof v === 'string') q[k] = v;
  query.value = q;
}

async function loadPage(force = false) {
  const id = ++ctrl;
  error.value = '';
  missing.value = false;
  const q = new URLSearchParams({ host: host.value, title: title.value });
  if (oldid.value) q.set('oldid', String(oldid.value));
  const key = q.toString();
  const hit = CACHE.get(key);
  if (hit && !force) {
    show(hit);
    return;
  }
  busy.value = true;
  try {
    const p = await get<ReaderPage>(`/api/reader/page?${key}`);
    if (id !== ctrl) return;
    remember(key, p);
    show(p);
  } catch (e) {
    if (id !== ctrl) return;
    data.value = null;
    if (e instanceof ApiError && e.status === 404) {
      missing.value = true;
      void lookupDb();
    }
    else error.value = !online.value ? t('You are offline and this page is not saved on this device.') : errText(e);
  } finally {
    if (id === ctrl) busy.value = false;
  }
}

async function lookupDb() {
  if (wikiDb.value?.host === host.value) return;
  const h = host.value;
  try {
    const r = await get<{ dbname: string }>(`/api/reader/wiki?${new URLSearchParams({ host: h })}`);
    wikiDb.value = { host: h, dbname: r.dbname };
  } catch {
    wikiDb.value = null;
  }
}

function show(p: ReaderPage) {
  data.value = p;
  if (!p.oldid) noteRead(p.host, p.title);
  document.title = `${p.title} - ${SITE_NAME}`;
  if (p.title !== title.value && !oldid.value && p.redirectedFrom) {
    remember(new URLSearchParams({ host: p.host, title: p.title }).toString(), p);
    void router.replace({ path: readHref(p.host, p.title), query: route.query, hash: route.hash });
  }
}

async function loadSearch() {
  const id = ++ctrl;
  busy.value = true;
  error.value = '';
  search.value = query.value.search || '';
  try {
    const r = await get<{ hits: ReaderHit[] }>(`/api/reader/search?${new URLSearchParams({ host: host.value, q: search.value })}`);
    if (id === ctrl) hits.value = r.hits;
  } catch (e) {
    if (id === ctrl) error.value = errText(e);
  } finally {
    if (id === ctrl) busy.value = false;
  }
}

function load(force = false) {
  readRoute();
  if (!host.value) return;
  if (mode.value === 'search') { search.value = query.value.search || ''; void lookupDb().then(() => { if (!dbname.value) void loadSearch(); }); }
  else if (mode.value === 'read' || mode.value === 'special') {
    const h = host.value;
    const tt = title.value;
    if (/^[^:]+:/.test(tt)) {
      void loadInfo(h, tt).then((r) => {
        if (h !== host.value || tt !== title.value) return;
        if (r?.special) { data.value = null; void lookupDb(); void openSpecial(r.special); }
        else void loadPage(force);
      });
    } else { void loadInfo(h, tt); void loadPage(force); }
  }
  else if (!data.value || data.value.host !== host.value || data.value.title !== title.value) void loadPage();
}

function go(href: string) {
  void router.push(href);
}

function onRendered() {
  if (route.hash) setTimeout(() => content.value?.scrollToId(decodeURIComponent(route.hash.slice(1))), 50);
}

let suggestTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, (v) => {
  clearTimeout(suggestTimer);
  if (!v.trim() || !host.value) { suggestions.value = []; return; }
  suggestTimer = setTimeout(async () => {
    try {
      suggestions.value = (await get<{ titles: string[] }>(`/api/reader/suggest?${new URLSearchParams({ host: host.value, q: v })}`)).titles;
    } catch {
      suggestions.value = [];
    }
  }, 250);
});

function submitSearch() {
  const v = search.value.trim();
  if (!v) return;
  const exact = suggestions.value.find((s) => s.toLowerCase() === v.toLowerCase());
  go(exact ? readHref(host.value, exact) : readHref(host.value, 'Special:Search', { search: v }));
  suggestions.value = [];
}

const setOnline = () => { online.value = navigator.onLine; if (online.value && error.value) load(true); };

watch(() => route.fullPath, () => { if (mine.value) load(); }, { immediate: true });
let robots: HTMLMetaElement | null = null;
onMounted(() => {
  robots = document.createElement('meta');
  robots.name = 'robots';
  robots.content = 'noindex, follow';
  document.head.append(robots);
  window.addEventListener('online', setOnline);
  window.addEventListener('offline', setOnline);
});
onBeforeUnmount(() => {
  robots?.remove();
  window.removeEventListener('online', setOnline);
  window.removeEventListener('offline', setOnline);
});
</script>

<template>
  <div class="rd" data-wm="blue">
    <div class="card rd-head">
      <div class="card-body">
        <form class="rd-search" role="search" @submit.prevent="submitSearch">
          <span class="badge bg-blue-lt rd-host" :title="host"><i class="ti ti-world me-1"></i>{{ host }}</span>
          <input v-model="search" class="form-control" type="search" list="rd-suggest" :placeholder="t('Search this wiki')" :aria-label="t('Search this wiki')" />
          <datalist id="rd-suggest"><option v-for="s in suggestions" :key="s" :value="s"></option></datalist>
          <button type="submit" class="btn btn-icon" :aria-label="t('Search')"><i class="ti ti-search"></i></button>
        </form>
        <nav class="rd-quick" :aria-label="t('This wiki')">
          <router-link :to="readHref(host, '')" class="rd-qlink"><i class="ti ti-home" aria-hidden="true"></i>{{ t('Main Page') }}</router-link>
          <router-link :to="readHref(host, 'Special:RecentChanges')" class="rd-qlink"><i class="ti ti-activity" aria-hidden="true"></i>{{ t('Recent changes') }}</router-link>
          <router-link :to="readHref(host, 'Special:NewPages')" class="rd-qlink"><i class="ti ti-file-plus" aria-hidden="true"></i>{{ t('New pages') }}</router-link>
          <router-link :to="readHref(host, 'Special:Random')" class="rd-qlink"><i class="ti ti-arrows-shuffle" aria-hidden="true"></i>{{ t('Random page') }}</router-link>
          <router-link :to="readHref(host, 'Special:Search', { search: '' })" class="rd-qlink"><i class="ti ti-adjustments-search" aria-hidden="true"></i>{{ t('Advanced search') }}</router-link>
        </nav>

        <h2 v-if="data && mode !== 'search'" class="rd-title" :lang="data.lang" :dir="data.dir" v-html="data.displaytitle"></h2>
        <h2 v-else class="rd-title">{{ mode === 'search' ? t('Search results') : special ? t(SPECIAL_LABEL[special.name] || special.name) + (special.arg ? ': ' + special.arg : '') : shownTitle || t('Main Page') }}</h2>
        <div class="wi-row rd-sub">
          <span v-if="data?.redirectedFrom" class="wi-hint"><i class="ti ti-corner-down-right me-1"></i>{{ t('Redirected from {title}', { title: data.redirectedFrom }) }}</span>
          <span v-if="oldid && mode === 'read'" class="badge bg-orange-lt"><i class="ti ti-clock me-1"></i>{{ t('Old revision {id}', { id: oldid }) }}</span>
          <router-link v-if="oldid && mode === 'read'" :to="readHref(host, shownTitle)" class="wi-hint">{{ t('Go to the current version') }}</router-link>
        </div>

        <div v-if="mode !== 'search' && mode !== 'special' && shownTitle" class="rd-bar">
          <nav class="rd-tabs" :aria-label="t('Views')">
            <router-link v-if="!talk" :to="readHref(host, shownTitle)" class="rd-tab" :class="{ 'is-on': mode === 'read' && !oldid }"><i class="ti ti-book-2"></i><span>{{ t('Read') }}</span></router-link>
            <router-link v-if="talk" :to="readHref(host, talk.subject)" class="rd-tab" :class="{ 'is-on': mode === 'read' && !oldid && !talk.isTalk }"><i class="ti ti-file-text"></i><span>{{ t('Page') }}</span></router-link>
            <router-link v-if="talk" :to="readHref(host, talk.talk)" class="rd-tab" :class="{ 'is-on': mode === 'read' && !oldid && talk.isTalk }"><i class="ti ti-messages"></i><span>{{ t('Talk') }}</span></router-link>
            <router-link :to="readHref(host, shownTitle, { action: 'history' })" class="rd-tab" :class="{ 'is-on': mode === 'history' || mode === 'diff' }"><i class="ti ti-history"></i><span>{{ t('History') }}</span></router-link>
          </nav>
          <span class="wi-grow"></span>
          <div v-if="data && data.langlinks.length" class="dropdown">
            <button type="button" class="btn" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false">
              <i class="ti ti-language me-1"></i>{{ t('{n} languages', { n: data.langlinks.length }) }}
            </button>
            <div class="dropdown-menu dropdown-menu-end rd-langs">
              <div class="px-2 pb-2"><input v-model="langFilter" class="form-control form-control-sm" type="search" :placeholder="t('Find a language')" :aria-label="t('Find a language')" /></div>
              <router-link v-for="l in langs" :key="l.lang" :to="l.href" class="dropdown-item rd-lang" :lang="l.lang">
                <span>{{ l.autonym }}</span><small class="wi-hint">{{ l.title }}</small>
              </router-link>
              <p v-if="!langs.length" class="wi-hint px-3 py-2">{{ t('No match') }}</p>
            </div>
          </div>
          <div v-if="data" class="dropdown">
            <button type="button" class="btn" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-tools me-1"></i>{{ t('Tools') }}</button>
            <div class="dropdown-menu dropdown-menu-end">
              <router-link v-for="x in tools" :key="x.id" :to="x.href" class="dropdown-item"><i :class="`ti ti-${x.icon} me-2`"></i>{{ t(x.label) }}</router-link>
              <div v-if="tools.length" class="dropdown-divider"></div>
              <router-link v-if="data.item" :to="readHref('www.wikidata.org', data.item)" class="dropdown-item"><i class="ti ti-database me-2"></i>{{ t('Wikidata item') }}</router-link>
              <button type="button" class="dropdown-item" @click="load(true)"><i class="ti ti-refresh me-2"></i>{{ t('Reload') }}</button>
              <a :href="wikiUrl" target="_blank" rel="noopener" class="dropdown-item"><i class="ti ti-external-link me-2"></i>{{ t('Open on the wiki') }}</a>
            </div>
          </div>
          <router-link v-if="dbname" :to="editHref(dbname, shownTitle)" class="btn btn-primary"><i class="ti ti-pencil me-1"></i>{{ t('Edit') }}</router-link>
        </div>
      </div>
    </div>

    <div v-if="error" class="alert alert-danger wi-alert" role="alert">
      <i class="ti" :class="online ? 'ti-alert-circle' : 'ti-cloud-off'"></i><span class="wi-grow">{{ error }}</span>
      <button type="button" class="btn btn-sm" @click="load(true)"><i class="ti ti-refresh me-1"></i>{{ t('Try again') }}</button>
    </div>

    <template v-if="mode === 'special' && special">
      <ReaderChanges v-if="special.name === 'RecentChanges'" :host="host" kind="recent" />
      <ReaderChanges v-else-if="special.name === 'NewPages'" :host="host" kind="new" />
      <ReaderChanges v-else-if="special.name === 'Contributions'" :host="host" kind="contribs" :user="special.arg" />
      <div v-else-if="busy" class="card"><div class="card-body wi-hint"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Loading…') }}</div></div>
      <ZEmpty v-else icon="external-link" :title="t('This special page opens on the wiki')">
        <a :href="wikiUrl" target="_blank" rel="noopener" class="btn btn-primary mt-2"><i class="ti ti-external-link me-1"></i>{{ t('Open on the wiki') }}</a>
      </ZEmpty>
    </template>
    <div v-else-if="mode === 'search' && dbname" class="card rd-psearch">
      <PageSearch inline :wiki="dbname" :query="query.search || ''" @pick="(t) => go(readHref(host, t))" @item="(id) => go(readHref('www.wikidata.org', id))" />
    </div>
    <template v-else-if="mode === 'search'">
      <ZEmpty v-if="!busy && !hits.length && !error" icon="search-off" :title="t('No results')" />
      <div v-else-if="hits.length" class="card">
        <ul class="list-group list-group-flush">
          <li v-for="h in hits" :key="h.title" class="list-group-item">
            <router-link :to="h.href" class="fw-medium">{{ h.title }}</router-link>
            <p class="wi-hint mt-1 rd-snippet" v-html="h.snippet"></p>
          </li>
        </ul>
      </div>
    </template>

    <ReaderHistory v-else-if="mode === 'history'" :host="host" :title="shownTitle" user-ns="User" />

    <ReaderDiff v-else-if="mode === 'diff' && diffTo" :host="host" :to="diffTo" :from="diffFrom" user-ns="User" :lang="data?.lang || 'en'" :dir="data?.dir || 'ltr'" @navigate="go" @title="diffTitle = $event" />

    <template v-else>
      <div v-if="busy && !data" class="card"><div class="card-body wi-hint" aria-busy="true"><i class="ti ti-loader-2 me-1"></i>{{ t('Loading…') }}</div></div>
      <div v-else-if="missing" class="card">
        <ZEmpty icon="file-off" :title="t('This page does not exist yet.')">
          <router-link v-if="dbname" :to="editHref(dbname, title)" class="btn btn-primary mt-2"><i class="ti ti-file-plus me-1"></i>{{ t('Create it in WikiEdit') }}</router-link>
        </ZEmpty>
      </div>
      <template v-else-if="data">
        <WikiContent ref="content" :html="data.html" :styles="data.styles" :lang="data.lang" :dir="data.dir" @navigate="go" @rendered="onRendered" />
        <div v-if="cats.length" class="card mt-3">
          <div class="card-body wi-row">
            <i class="ti ti-folders" :title="t('Categories')" aria-hidden="true"></i><span class="visually-hidden">{{ t('Categories') }}</span>
            <router-link v-for="c in cats" :key="c.title" :to="c.href" class="badge bg-blue-lt rd-cat">{{ c.name }}</router-link>
          </div>
        </div>
        <footer class="rd-credit">
          <i class="ti ti-license" aria-hidden="true"></i>
          <span>{{ t('From {wiki}. Text is available under CC BY-SA 4.0; see the page history for its authors.', { wiki: host }) }}</span>
          <a :href="wikiUrl" target="_blank" rel="noopener">{{ t('View on the wiki') }}</a>
          <router-link :to="readHref(host, shownTitle, { action: 'history' })">{{ t('Authors') }}</router-link>
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener license">CC BY-SA 4.0</a>
        </footer>
      </template>
    </template>

    <div v-if="(error || missing) && recent.length" class="card mt-3">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-clock me-2"></i>{{ t('Recently read') }}</h3></div>
      <div class="list-group list-group-flush">
        <router-link v-for="r in recent" :key="`${r.host}|${r.title}`" :to="readHref(r.host, r.title)" class="list-group-item list-group-item-action">
          {{ r.title }} <small class="wi-hint ms-1">{{ r.host }}</small>
        </router-link>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rd { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
.rd-head .card-body { display: flex; flex-direction: column; gap: .75rem; }
.rd-psearch { overflow: hidden; }
.rd-credit { display: flex; align-items: center; gap: .4rem .8rem; flex-wrap: wrap; margin-top: 1rem; padding: .75rem 1rem; border-radius: 12px; background: var(--z-surface-2); color: var(--z-fg-muted); font-size: .85rem; }
.rd-credit > span { flex: 1 1 18rem; }
.rd-quick { display: flex; gap: .35rem; flex-wrap: wrap; margin-top: .6rem; }
.rd-qlink { display: inline-flex; align-items: center; gap: .3rem; height: 30px; padding: 0 .7rem; border-radius: 999px; border: 1px solid var(--z-border); color: var(--z-fg); font-size: .85rem; text-decoration: none; }
.rd-qlink:hover { background: var(--z-hover); text-decoration: none; }
.rd-qlink.router-link-exact-active { background: var(--z-brand-soft); border-color: color-mix(in srgb, var(--z-brand) 35%, transparent); color: var(--z-brand); }
.rd-qlink .ti { color: var(--z-fg-muted); }
.rd-search { display: flex; align-items: center; gap: .5rem; }
.rd-search .form-control { flex: 1 1 auto; min-width: 0; }
.rd-search .btn-icon { min-width: 40px; min-height: 40px; }
.rd-host { max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-title { margin: 0; font-size: 1.6rem; line-height: 1.3; font-weight: 500; overflow-wrap: anywhere; }
.rd-sub:empty { display: none; }
.rd-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; border-top: 1px solid var(--z-border); padding-top: .75rem; }
.rd-bar .btn { min-height: 40px; }
.rd-tabs { display: flex; gap: .25rem; }
.rd-tab { display: inline-flex; align-items: center; gap: .35rem; min-height: 40px; padding: 0 .85rem; border-radius: .5rem; color: var(--z-fg-muted); text-decoration: none; }
.rd-tab:hover { background: var(--z-hover); color: var(--z-fg); }
.rd-tab.is-on { background: var(--z-brand-soft); color: var(--z-brand-ink); font-weight: 600; }
.rd-langs { min-width: 16rem; }
.rd-lang { display: flex; flex-direction: column; gap: 0; white-space: normal; }
.rd-cat { font-size: .875rem; padding: .4rem .6rem; }
.rd-snippet :deep(.searchmatch) { font-weight: 600; color: var(--z-fg); }
@media (max-width: 575.98px) {
  .rd-title { font-size: 1.3rem; }
  .rd-bar > .btn-primary { flex: 1 1 100%; }
}
</style>
