<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../lib/i18n';
import { compact, loadToolStats, pinned, recent, togglePin, toolStats } from '../lib/toolprefs';
import ToolDetails from '../components/alltools/ToolDetails.vue';
import { CATEGORIES, PROJECTS, STATUSES, TOOLS, categoryLabel, colorOf, forProject, statusInfo, type ToolCategory } from '../lib/tools';
import './alltools.css';

type Sort = 'name' | 'name-desc' | 'newest' | 'category' | 'popular';
type View = 'grid' | 'list';

const VIEW_KEY = 'wi-alltools-view';
const SORTS: Sort[] = ['name', 'name-desc', 'newest', 'category', 'popular'];
const FEATURED = ['wikiedit', 'linkfixer', 'kitcat', 'batchstatements', 'importer'];

const route = useRoute();
const router = useRouter();

function str(v: unknown): string {
  return typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
}

function storedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

const q = ref(str(route.query.q));
const cats = ref<ToolCategory[]>(
  str(route.query.cat)
    .split(',')
    .filter((c): c is ToolCategory => CATEGORIES.some((x) => x.id === c)),
);
const project = ref(PROJECTS.some((p) => p.id === str(route.query.project)) ? str(route.query.project) : 'all');
const status = ref(STATUSES.some((s) => s.id === str(route.query.status)) ? str(route.query.status) : 'all');
const sort = ref<Sort>(SORTS.includes(str(route.query.sort) as Sort) ? (str(route.query.sort) as Sort) : 'name');
const view = ref<View>(str(route.query.view) === 'list' || str(route.query.view) === 'grid' ? (str(route.query.view) as View) : storedView());

const statusItems = computed(() => [
  { value: 'all', label: t('All statuses') },
  ...STATUSES.map((s) => ({ value: s.id, label: t(s.label) })),
]);

const sortItems = computed(() => [
  { value: 'name', label: t('Name (A–Z)') },
  { value: 'name-desc', label: t('Name (Z–A)') },
  { value: 'popular', label: t('Most used') },
  { value: 'newest', label: t('Newest') },
  { value: 'category', label: t('Category') },
]);

function matchesQuery(tool: (typeof TOOLS)[number], needle: string): boolean {
  if (!needle) return true;
  const hay = [t(tool.name), tool.name, t(tool.short), t(tool.description), ...tool.tags, t(categoryLabel(tool.category))]
    .join(' ')
    .toLowerCase();
  return needle
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

const searched = computed(() =>
  TOOLS.filter((tool) => matchesQuery(tool, q.value.trim()) && (status.value === 'all' || tool.status === status.value) && (project.value === 'all' || forProject(tool, project.value))),
);

const counts = computed(() => {
  const out: Record<string, number> = {};
  for (const c of CATEGORIES) out[c.id] = searched.value.filter((tool) => tool.category === c.id).length;
  return out;
});

const visibleCategories = computed(() => CATEGORIES.filter((c) => TOOLS.some((tool) => tool.category === c.id)));

const results = computed(() => {
  const list = searched.value.filter((tool) => !cats.value.length || cats.value.includes(tool.category));
  const name = (x: (typeof TOOLS)[number]) => t(x.name);
  const order = (c: ToolCategory) => CATEGORIES.findIndex((x) => x.id === c);
  return [...list].sort((a, b) => {
    if (sort.value === 'name-desc') return name(b).localeCompare(name(a));
    if (sort.value === 'popular') return used(b.id) - used(a.id) || name(a).localeCompare(name(b));
    if (sort.value === 'newest') return b.added.localeCompare(a.added) || name(a).localeCompare(name(b));
    if (sort.value === 'category') return order(a.category) - order(b.category) || name(a).localeCompare(name(b));
    return name(a).localeCompare(name(b));
  });
});

const used = (id: string) => toolStats.value[id]?.edits || 0;
const byId = (ids: string[]) => ids.map((id) => TOOLS.find((x) => x.id === id)).filter((x): x is (typeof TOOLS)[number] => !!x);
const filtering = computed(() => !!q.value.trim() || cats.value.length > 0 || project.value !== 'all' || status.value !== 'all');
const featured = computed(() => byId(FEATURED));
const shelves = computed(() => {
  const out: { id: string; title: string; icon: string; tools: (typeof TOOLS)[number][]; more?: () => void }[] = [];
  if (pinned.value.length) out.push({ id: 'pinned', title: t('Your pinned tools'), icon: 'pinned', tools: byId(pinned.value) });
  if (recent.value.length) out.push({ id: 'recent', title: t('Recently opened'), icon: 'history', tools: byId(recent.value) });
  const popular = [...TOOLS].filter((x) => used(x.id) > 0).sort((a, b) => used(b.id) - used(a.id)).slice(0, 12);
  if (popular.length >= 3) out.push({ id: 'popular', title: t('Most used on ToolKIT'), icon: 'flame', tools: popular, more: () => { sort.value = 'popular'; jumpAll(); } });
  out.push({ id: 'new', title: t('New on ToolKIT'), icon: 'sparkles', tools: [...TOOLS].sort((a, b) => b.added.localeCompare(a.added)).slice(0, 12), more: () => { sort.value = 'newest'; jumpAll(); } });
  return out;
});
const num = (n: number) => compact(n, lang.value);
const CAT_ICON: Record<string, string> = { links: 'link', import: 'download', categories: 'category', lists: 'list-details', maintenance: 'tool', wikidata: 'database', editing: 'pencil', files: 'photo' };
function pickCat(id: ToolCategory) { cats.value = [id]; jumpAll(); }
function usage(id: string): string {
  const s = toolStats.value[id];
  if (!s || !s.edits) return '';
  return s.wikis === 1 ? t('{edits} edits · 1 wiki', { edits: num(s.edits) }) : t('{edits} edits · {wikis} wikis', { edits: num(s.edits), wikis: num(s.wikis) });
}

const slide = ref(0);
let timer: number | undefined;
function step(d: number) { slide.value = (slide.value + d + featured.value.length) % featured.value.length; }
function startAuto() { stopAuto(); timer = window.setInterval(() => step(1), 7000); }
function stopAuto() { if (timer) window.clearInterval(timer); timer = undefined; }
onMounted(() => { loadToolStats(); startAuto(); });
onBeforeUnmount(stopAuto);

function scrollShelf(e: Event, dir: number) {
  const row = (e.currentTarget as HTMLElement).closest('.wi-shelf')?.querySelector('.wi-shelf-row');
  row?.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: 'smooth' });
}
function jumpAll() { document.getElementById('wi-all')?.scrollIntoView({ behavior: 'smooth' }); }

const detail = ref(str(route.query.tool));
const detailTool = computed(() => TOOLS.find((x) => x.id === detail.value) || null);
function show(id: string) { detail.value = id; }

function toggleCat(id: ToolCategory): void {
  cats.value = cats.value.includes(id) ? cats.value.filter((c) => c !== id) : [...cats.value, id];
}

function resetFilters(): void {
  q.value = '';
  cats.value = [];
  project.value = 'all';
  status.value = 'all';
}

watch(view, (v) => {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {}
});

watch([q, cats, project, status, sort, view, detail], () => {
  const query: Record<string, string> = {};
  if (q.value.trim()) query.q = q.value.trim();
  if (cats.value.length) query.cat = cats.value.join(',');
  if (project.value !== 'all') query.project = project.value;
  if (status.value !== 'all') query.status = status.value;
  if (sort.value !== 'name') query.sort = sort.value;
  if (view.value !== 'grid') query.view = view.value;
  if (detail.value) query.tool = detail.value;
  router.replace({ query });
});

function open(path: string): void {
  router.push(path);
}
</script>

<template>
  <div class="wi-tools">
    <section v-if="!filtering && featured.length" class="wi-hero mb-4" :aria-label="t('Featured')" @mouseenter="stopAuto" @mouseleave="startAuto" @focusin="stopAuto">
      <div class="wi-hero-track" :style="{ transform: `translateX(-${slide * 100}%)` }">
        <article v-for="(f, i) in featured" :key="f.id" class="wi-hero-slide" :data-wm="colorOf(f.category)" :aria-hidden="i !== slide">
          <div class="wi-hero-text">
            <span class="wi-hero-kicker"><i class="ti ti-star"></i>{{ t('Featured') }} · {{ t(categoryLabel(f.category)) }}</span>
            <h2 class="wi-hero-name">{{ t(f.name) }}</h2>
            <p class="wi-hero-short">{{ t(f.description) }}</p>
            <ul class="wi-hero-feat"><li v-for="x in f.features.slice(0, 3)" :key="x"><i class="ti ti-check"></i>{{ t(x) }}</li></ul>
            <div class="d-flex gap-2 flex-wrap">
              <router-link :to="f.path" class="btn wi-hero-go" :tabindex="i === slide ? 0 : -1">{{ t('Open') }}</router-link>
              <button type="button" class="btn wi-hero-more" :tabindex="i === slide ? 0 : -1" @click="show(f.id)">{{ t('Details') }}</button>
            </div>
          </div>
          <span class="wi-hero-art" aria-hidden="true"><i :class="`ti ti-${f.icon}`"></i></span>
        </article>
      </div>
      <button type="button" class="wi-hero-nav is-prev" :aria-label="t('Previous')" @click="step(-1)"><i class="ti ti-chevron-left"></i></button>
      <button type="button" class="wi-hero-nav is-next" :aria-label="t('Next')" @click="step(1)"><i class="ti ti-chevron-right"></i></button>
      <div class="wi-hero-dots">
        <button v-for="(f, i) in featured" :key="f.id" type="button" :class="{ 'is-on': i === slide }" :aria-label="t(f.name)" :aria-current="i === slide" @click="slide = i"></button>
      </div>
    </section>

    <div class="card mb-3">
      <div class="card-body wi-tools-bar">
        <div class="input-icon wi-tools-search">
          <span class="input-icon-addon"><i class="ti ti-search"></i></span>
          <input v-model="q" type="search" class="form-control" :placeholder="t('Search tools')" :aria-label="t('Search tools')">
        </div>
        <select v-model="status" class="form-select wi-tools-sel" :aria-label="t('Status')">
          <option v-for="o in statusItems" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <select v-model="sort" class="form-select wi-tools-sel" :aria-label="t('Sort by')">
          <option v-for="o in sortItems" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <div class="btn-group" role="group">
          <button type="button" :class="['btn btn-icon', view === 'grid' ? 'active' : '']" :aria-pressed="view === 'grid'" :aria-label="t('Grid view')" :title="t('Grid view')" @click="view = 'grid'"><i class="ti ti-layout-grid"></i></button>
          <button type="button" :class="['btn btn-icon', view === 'list' ? 'active' : '']" :aria-pressed="view === 'list'" :aria-label="t('List view')" :title="t('List view')" @click="view = 'list'"><i class="ti ti-list"></i></button>
        </div>
      </div>
    </div>

    <div class="wi-projects mb-3" role="group" :aria-label="t('Projects')">
      <button type="button" :class="['wi-project', project === 'all' ? 'is-on' : '']" :aria-pressed="project === 'all'" @click="project = 'all'"><i class="ti ti-world"></i><span>{{ t('All projects') }}</span></button>
      <button v-for="p in PROJECTS" :key="p.id" type="button" :class="['wi-project', project === p.id ? 'is-on' : '']" :aria-pressed="project === p.id" @click="project = p.id"><i :class="`ti ti-${p.icon}`"></i><span>{{ t(p.label) }}</span></button>
    </div>

    <div class="d-flex flex-wrap gap-2 mb-3" role="group" :aria-label="t('Categories')">
      <button type="button" :class="['z-chip', !cats.length ? 'is-on' : '']" :aria-pressed="!cats.length" @click="cats = []">{{ t('All') }} <b>{{ searched.length }}</b></button>
      <button v-for="c in visibleCategories" :key="c.id" type="button" :class="['z-chip wm-chip', cats.includes(c.id) ? 'is-on' : '']" :data-wm="c.color" :aria-pressed="cats.includes(c.id)" @click="toggleCat(c.id)">{{ t(c.label) }} <b>{{ counts[c.id] }}</b></button>
    </div>

    <template v-if="!filtering">
      <section v-for="sh in shelves" :key="sh.id" class="wi-shelf mb-4">
        <div class="wi-shelf-head">
          <h2 class="wi-shelf-title"><i :class="`ti ti-${sh.icon}`"></i>{{ sh.title }}</h2>
          <div class="d-flex align-items-center gap-1">
            <button v-if="sh.more" type="button" class="btn btn-sm btn-ghost" @click="sh.more">{{ t('See all') }}<i class="ti ti-arrow-right ms-1"></i></button>
            <button v-if="sh.tools.length > 6" type="button" class="btn btn-sm btn-icon btn-ghost d-none d-md-inline-flex" :aria-label="t('Previous')" @click="scrollShelf($event, -1)"><i class="ti ti-chevron-left"></i></button>
            <button v-if="sh.tools.length > 6" type="button" class="btn btn-sm btn-icon btn-ghost d-none d-md-inline-flex" :aria-label="t('Next')" @click="scrollShelf($event, 1)"><i class="ti ti-chevron-right"></i></button>
          </div>
        </div>
        <div class="wi-shelf-row">
          <button v-for="tool in sh.tools" :key="tool.id" type="button" class="wi-app" @click="show(tool.id)">
            <span class="wi-app-ico wm-tint" :data-wm="colorOf(tool.category)" aria-hidden="true"><i :class="`ti ti-${tool.icon}`"></i></span>
            <span class="wi-app-name">{{ t(tool.name) }}</span>
            <span class="wi-app-sub">{{ usage(tool.id) || t(categoryLabel(tool.category)) }}</span>
          </button>
        </div>
      </section>
      <section class="mb-4">
        <h2 class="wi-shelf-title mb-2"><i class="ti ti-category"></i>{{ t('Browse by category') }}</h2>
        <div class="wi-cats">
          <button v-for="c in visibleCategories" :key="c.id" type="button" class="wi-cat wm-tint" :data-wm="c.color" @click="pickCat(c.id)">
            <i :class="`ti ti-${CAT_ICON[c.id] || 'folder'}`"></i>
            <span class="wi-cat-name">{{ t(c.label) }}</span>
            <span class="wi-cat-n">{{ t('{n} tools', { n: counts[c.id] }) }}</span>
          </button>
        </div>
      </section>
    </template>

    <h2 id="wi-all" class="wi-shelf-title mb-2"><i class="ti ti-layout-grid"></i>{{ filtering ? t('{n} tools', { n: results.length }) : t('All tools') }}</h2>

    <div v-if="results.length" :class="['wi-tools-grid', `is-${view}`]">
      <div v-for="tool in results" :key="tool.id" class="card wi-tools-card">
        <div class="card-body">
          <span class="wi-tools-ico wm-tint" :data-wm="colorOf(tool.category)" aria-hidden="true"><i :class="`ti ti-${tool.icon}`"></i></span>
          <div class="wi-tools-main">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <h2 class="card-title m-0"><a :href="`?tool=${tool.id}`" class="text-reset" @click.prevent="show(tool.id)">{{ t(tool.name) }}</a></h2>
              <span :class="`badge bg-${statusInfo(tool.status).color}-lt`">{{ t(statusInfo(tool.status).label) }}</span>
            </div>
            <p class="text-secondary mb-1 mt-1">{{ t(tool.short) }}</p>
            <p v-if="view === 'list'" class="mb-1">{{ t(tool.description) }}</p>
            <div class="wi-tools-meta">
              <span class="wm-text" :data-wm="colorOf(tool.category)"><i class="ti ti-folder"></i>{{ t(categoryLabel(tool.category)) }}</span>
              <span><i class="ti ti-world"></i>{{ tool.projects.includes('any') ? t('Any wiki') : tool.projects.map((p) => t(PROJECTS.find((x) => x.id === p)?.label || p)).join(', ') }}</span>
              <span v-if="tool.needsLogin"><i class="ti ti-lock"></i>{{ t('Needs login') }}</span>
              <span v-if="usage(tool.id)"><i class="ti ti-chart-bar"></i>{{ usage(tool.id) }}</span>
            </div>
          </div>
          <div class="wi-tools-btns">
            <button type="button" class="btn btn-primary" @click="open(tool.path)">{{ t('Open') }}</button>
            <button type="button" :class="['btn btn-icon', pinned.includes(tool.id) ? 'active' : '']" :aria-pressed="pinned.includes(tool.id)" :aria-label="pinned.includes(tool.id) ? t('Unpin') : t('Pin')" :title="pinned.includes(tool.id) ? t('Unpin') : t('Pin')" @click="togglePin(tool.id)"><i :class="`ti ti-${pinned.includes(tool.id) ? 'pinned-filled' : 'pin'}`"></i></button>
            <button type="button" class="btn btn-icon" :aria-label="t('Details')" :title="t('Details')" @click="show(tool.id)"><i class="ti ti-info-circle"></i></button>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="card">
      <div class="empty">
        <div class="empty-icon"><i class="ti ti-mood-empty"></i></div>
        <p class="empty-title">{{ t('No tools match these filters.') }}</p>
        <div class="empty-action"><button type="button" class="btn" @click="resetFilters"><i class="ti ti-filter-off me-1"></i>{{ t('Clear filters') }}</button></div>
      </div>
    </div>
    <ToolDetails :tool="detailTool" @close="detail = ''" @open="show" />
  </div>
</template>
