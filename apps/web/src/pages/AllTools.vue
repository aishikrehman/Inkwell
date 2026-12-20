<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../lib/i18n';
import { CATEGORIES, PROJECTS, STATUSES, TOOLS, categoryLabel, colorOf, forProject, statusInfo, type ToolCategory } from '../lib/tools';
import './alltools.css';

type Sort = 'name' | 'name-desc' | 'newest' | 'category';
type View = 'grid' | 'list';

const VIEW_KEY = 'wi-alltools-view';
const SORTS: Sort[] = ['name', 'name-desc', 'newest', 'category'];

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
    if (sort.value === 'newest') return b.added.localeCompare(a.added) || name(a).localeCompare(name(b));
    if (sort.value === 'category') return order(a.category) - order(b.category) || name(a).localeCompare(name(b));
    return name(a).localeCompare(name(b));
  });
});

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

watch([q, cats, project, status, sort, view], () => {
  const query: Record<string, string> = {};
  if (q.value.trim()) query.q = q.value.trim();
  if (cats.value.length) query.cat = cats.value.join(',');
  if (project.value !== 'all') query.project = project.value;
  if (status.value !== 'all') query.status = status.value;
  if (sort.value !== 'name') query.sort = sort.value;
  if (view.value !== 'grid') query.view = view.value;
  router.replace({ query });
});

function open(path: string): void {
  router.push(path);
}
</script>

<template>
  <div class="wi-tools">
    <p class="text-secondary">{{ t('Every tool on this site, with filters to find the one you need.') }}</p>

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

    <p class="text-secondary small mb-2">{{ t('{n} tools', { n: results.length }) }}</p>

    <div v-if="results.length" :class="['wi-tools-grid', `is-${view}`]">
      <div v-for="tool in results" :key="tool.id" class="card wi-tools-card">
        <div class="card-body">
          <span class="wi-tools-ico wm-tint" :data-wm="colorOf(tool.category)" aria-hidden="true"><i :class="`ti ti-${tool.icon}`"></i></span>
          <div class="wi-tools-main">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <h2 class="card-title m-0"><router-link :to="tool.path" class="text-reset">{{ t(tool.name) }}</router-link></h2>
              <span :class="`badge bg-${statusInfo(tool.status).color}-lt`">{{ t(statusInfo(tool.status).label) }}</span>
            </div>
            <p class="text-secondary mb-1 mt-1">{{ t(tool.short) }}</p>
            <p v-if="view === 'list'" class="mb-1">{{ t(tool.description) }}</p>
            <div class="wi-tools-meta">
              <span class="wm-text" :data-wm="colorOf(tool.category)"><i class="ti ti-folder"></i>{{ t(categoryLabel(tool.category)) }}</span>
              <span><i class="ti ti-world"></i>{{ tool.projects.includes('any') ? t('Any wiki') : tool.projects.map((p) => t(PROJECTS.find((x) => x.id === p)?.label || p)).join(', ') }}</span>
              <span v-if="tool.needsLogin"><i class="ti ti-lock"></i>{{ t('Needs login') }}</span>
            </div>
          </div>
          <button type="button" class="btn btn-primary wi-tools-open" @click="open(tool.path)">{{ t('Open') }}</button>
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
  </div>
</template>
