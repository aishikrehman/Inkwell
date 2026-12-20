<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ApiError, boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { LIST_KEY, readStore, writeStore } from '@/lib/store';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';

type Kind = 'category' | 'intersection' | 'embeddedin' | 'backlinks' | 'linksfrom' | 'search' | 'prefix' | 'usercontribs' | 'newpages' | 'recentchanges' | 'random' | 'fileusage' | 'filesonpage' | 'templatesonpage' | 'categoriesonpage' | 'special' | 'petscan' | 'wanted' | 'watchlist';

const props = defineProps<{ wiki: string; mapTo?: string; foreignLinksPreset?: boolean; defaultKind?: Kind }>();
const emit = defineEmits<{ add: [titles: string[]]; replace: [titles: string[]] }>();

const GROUPS: { label: string; kinds: [Kind, string][] }[] = [
  { label: 'Categories and templates', kinds: [['category', 'Pages in a category'], ['intersection', 'Pages in all of several categories'], ['embeddedin', 'Pages using a template'], ['categoriesonpage', 'Categories of a page'], ['templatesonpage', 'Templates on a page']] },
  { label: 'Links and files', kinds: [['backlinks', 'Pages linking to a page'], ['linksfrom', 'Links on a page'], ['fileusage', 'Pages using a file'], ['filesonpage', 'Files on a page']] },
  { label: 'Search', kinds: [['search', 'Search results'], ['prefix', 'Pages starting with'], ['random', 'Random pages']] },
  { label: 'Activity', kinds: [['usercontribs', "A user's contributions"], ['newpages', 'New pages'], ['recentchanges', 'Recent changes'], ['watchlist', 'My watchlist']] },
  { label: 'Maintenance', kinds: [['special', 'Special page report'], ['wanted', 'Wanted pages'], ['petscan', 'PetScan query']] },
];
const TITLE_LABEL: Partial<Record<Kind, string>> = {
  category: 'Category', embeddedin: 'Template', fileusage: 'File', backlinks: 'Page', linksfrom: 'Page', prefix: 'Title starts with',
  filesonpage: 'Page', templatesonpage: 'Page', categoriesonpage: 'Page',
};
const FOREIGN_LINKS = 'insource:/\\[\\[[A-Za-z]/';

const saved = readStore<{ kind?: Kind; limit?: string; redirects?: 'any' | 'only' | 'none' }>(LIST_KEY, {});
const kind = ref<Kind>(props.defaultKind || saved.kind || 'category');
const p = reactive({ title: '', titles: '', query: '', user: '', depth: '0', days: '7', from: '', to: '', onlyNew: false, psid: '', wanted: 'templates', special: 'UnconnectedPages' });
const namespaces = ref<number[]>([]);
const include = ref('');
const exclude = ref('');
const redirects = ref<'any' | 'only' | 'none'>(saved.redirects || 'none');
const limit = ref(saved.limit || '500');
const specials = ref<string[]>([]);
const nsList = ref<{ id: number; name: string }[]>([]);
const loading = ref(false);
const error = ref('');
const result = ref<{ titles: string[]; truncated: boolean } | null>(null);
const open = ref(false);

watch([kind, limit, redirects], () => writeStore(LIST_KEY, { kind: kind.value, limit: limit.value, redirects: redirects.value }));
watch(() => props.defaultKind, (v) => { if (v) kind.value = v; });

const kindItems = computed(() => GROUPS.map((g) => ({ label: t(g.label), items: g.kinds.map(([value, label]) => ({ value, label: t(label) })) })));
const specialItems = computed(() => specials.value.map((s) => ({ value: s, label: `Special:${s}` })));
const wantedItems = [{ value: 'templates', label: 'Templates' }, { value: 'categories', label: 'Categories' }, { value: 'pages', label: 'Pages' }];
const titleLabel = computed(() => TITLE_LABEL[kind.value]);
const nsLabel = (n: { id: number; name: string }) => (n.id === 0 ? t('(Main)') : n.name);

async function loadMeta() {
  if (!open.value) return;
  if (!specials.value.length) {
    try { specials.value = (await get<{ kinds: string[]; special: string[] }>('/api/lists/kinds')).special; } catch {}
  }
  nsList.value = [];
  if (!props.wiki) return;
  try { nsList.value = (await get<{ namespaces: { id: number; name: string }[] }>(`/api/namespaces?wiki=${encodeURIComponent(props.wiki)}`)).namespaces; } catch {}
}
watch(() => [props.wiki, open.value], () => { result.value = null; void loadMeta(); });

const ready = computed(() => {
  if (!props.wiki || loading.value) return false;
  switch (kind.value) {
    case 'intersection': return p.titles.split('\n').filter((s) => s.trim()).length >= 2;
    case 'search': return !!p.query.trim();
    case 'usercontribs': return !!p.user.trim();
    case 'petscan': return /^\d+$/.test(p.psid.trim());
    case 'watchlist': return !!boot.user;
    case 'random': case 'newpages': case 'recentchanges': case 'special': case 'wanted': return true;
    default: return !!p.title.trim();
  }
});

function preset() {
  kind.value = 'search';
  p.query = FOREIGN_LINKS;
  namespaces.value = [0];
  open.value = true;
}

function toggleNs(id: number, on: boolean) {
  namespaces.value = on ? [...new Set([...namespaces.value, id])] : namespaces.value.filter((n) => n !== id);
}

async function fetchList() {
  if (!ready.value) return;
  loading.value = true;
  error.value = '';
  result.value = null;
  const params: Record<string, unknown> = { namespaces: namespaces.value, filter: { include: include.value.trim() || undefined, exclude: exclude.value.trim() || undefined, redirects: redirects.value } };
  const k = kind.value;
  if (TITLE_LABEL[k]) params.title = p.title.trim();
  if (k === 'category' || k === 'intersection') params.depth = Number(p.depth);
  if (k === 'intersection') params.titles = p.titles.split('\n').map((s) => s.trim()).filter(Boolean);
  if (k === 'search') params.query = p.query.trim();
  if (k === 'usercontribs') Object.assign(params, { user: p.user.trim(), from: p.from || undefined, to: p.to || undefined, onlyNew: p.onlyNew });
  if (k === 'recentchanges') Object.assign(params, { days: Number(p.days), user: p.user.trim() || undefined });
  if (k === 'newpages') params.days = Number(p.days);
  if (k === 'special') params.special = p.special;
  if (k === 'wanted') params.wanted = p.wanted;
  if (k === 'petscan') params.psid = p.psid.trim();
  try {
    const n = Math.min(5000, Math.max(1, Number(limit.value) || 500));
    result.value = await post<{ titles: string[]; truncated: boolean }>('/api/lists', { wiki: props.wiki, kind: k, params, limit: n, mapTo: props.mapTo || undefined });
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 401 ? t('Log in to use your watchlist.') : errText(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <ZFold v-model="open" class="wi-picker" icon="list-search" :title="t('Get pages automatically')" :description="t('Fill the list from a category, template, search, special page and more')">
    <div v-if="foreignLinksPreset" class="wi-actions wi-flush-top">
      <button type="button" class="btn btn-sm" @click="preset"><i class="ti ti-wand me-1"></i>{{ t('Preset: pages with foreign links') }}</button>
    </div>

    <ZField :label="t('Source of the list')">
      <select v-model="kind" class="form-select">
        <optgroup v-for="g in kindItems" :key="g.label" :label="g.label">
          <option v-for="i in g.items" :key="i.value" :value="i.value">{{ i.label }}</option>
        </optgroup>
      </select>
    </ZField>

    <ZField v-if="titleLabel" :label="t(titleLabel)">
      <input v-model="p.title" class="form-control" spellcheck="false" @keydown.enter="fetchList" />
    </ZField>
    <ZField v-if="kind === 'intersection'" :label="t('Categories')" :help="t('Two to five categories, one per line')">
      <textarea v-model="p.titles" class="form-control" rows="3" spellcheck="false"></textarea>
    </ZField>
    <ZField v-if="kind === 'category' || kind === 'intersection'" :label="t('Subcategory depth')">
      <div class="wi-inline-radios">
        <label v-for="d in ['0', '1', '2', '3']" :key="d" class="form-check form-check-inline"><input v-model="p.depth" class="form-check-input" type="radio" name="wi-depth" :value="d" /><span class="form-check-label">{{ d }}</span></label>
      </div>
    </ZField>
    <ZField v-if="kind === 'search'" :label="t('Search query')" :help="t('Search syntax works, including insource: and intitle:')">
      <input v-model="p.query" class="form-control" spellcheck="false" @keydown.enter="fetchList" />
    </ZField>
    <ZField v-if="kind === 'usercontribs' || kind === 'recentchanges'" :label="t('User')">
      <input v-model="p.user" class="form-control" spellcheck="false" />
    </ZField>
    <div v-if="kind === 'usercontribs'" class="wi-two">
      <ZField :label="t('From date')"><input v-model="p.from" class="form-control" type="date" /></ZField>
      <ZField :label="t('To date')"><input v-model="p.to" class="form-control" type="date" /></ZField>
    </div>
    <label v-if="kind === 'usercontribs'" class="form-check wi-flush-top"><input v-model="p.onlyNew" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only pages this user created') }}</span></label>
    <ZField v-if="kind === 'newpages' || kind === 'recentchanges'" :label="t('Days back')">
      <input v-model="p.days" class="form-control" type="number" min="1" max="30" />
    </ZField>
    <ZField v-if="kind === 'special'" :label="t('Special page')">
      <select v-model="p.special" class="form-select">
        <option v-if="!specialItems.some((i) => i.value === p.special)" :value="p.special">Special:{{ p.special }}</option>
        <option v-for="i in specialItems" :key="i.value" :value="i.value">{{ i.label }}</option>
      </select>
    </ZField>
    <ZField v-if="kind === 'wanted'" :label="t('Wanted')">
      <div class="wi-inline-radios">
        <label v-for="w in wantedItems" :key="w.value" class="form-check form-check-inline"><input v-model="p.wanted" class="form-check-input" type="radio" name="wi-wanted" :value="w.value" /><span class="form-check-label">{{ t(w.label) }}</span></label>
      </div>
    </ZField>
    <ZField v-if="kind === 'petscan'" :label="t('PetScan query ID')">
      <input v-model="p.psid" class="form-control" type="number" />
    </ZField>
    <p v-if="kind === 'watchlist' && !boot.user" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Log in to use your watchlist.') }}</span></p>

    <details class="wi-more">
      <summary>{{ t('Namespaces and filters') }}</summary>
      <ZField :label="t('Namespaces')" :help="t('Leave all unticked to include every namespace.')">
        <div class="wi-ns-grid">
          <label v-for="n in nsList" :key="n.id" class="form-check"><input class="form-check-input" type="checkbox" :checked="namespaces.includes(n.id)" @change="toggleNs(n.id, ($event.target as HTMLInputElement).checked)" /><span class="form-check-label">{{ nsLabel(n) }}</span></label>
        </div>
      </ZField>
      <div class="wi-two">
        <ZField :label="t('Only titles matching')" :help="t('Regular expression')"><input v-model="include" class="form-control" spellcheck="false" /></ZField>
        <ZField :label="t('Leave out titles matching')" :help="t('Regular expression')"><input v-model="exclude" class="form-control" spellcheck="false" /></ZField>
      </div>
      <ZField :label="t('Redirects')">
        <div class="wi-inline-radios">
          <label class="form-check form-check-inline"><input v-model="redirects" class="form-check-input" type="radio" name="wi-redirects" value="none" /><span class="form-check-label">{{ t('Leave out') }}</span></label>
          <label class="form-check form-check-inline"><input v-model="redirects" class="form-check-input" type="radio" name="wi-redirects" value="only" /><span class="form-check-label">{{ t('Only redirects') }}</span></label>
          <label class="form-check form-check-inline"><input v-model="redirects" class="form-check-input" type="radio" name="wi-redirects" value="any" /><span class="form-check-label">{{ t('Both') }}</span></label>
        </div>
      </ZField>
      <ZField :label="t('Most pages')" :help="t('Up to 5,000')">
        <input v-model="limit" class="form-control" type="number" min="1" max="5000" />
      </ZField>
    </details>

    <div class="wi-actions">
      <button type="button" class="btn btn-primary" :disabled="!ready" @click="fetchList"><i class="ti ti-download me-1"></i>{{ t('Fetch') }}</button>
    </div>
    <div v-if="loading" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="result">
      <p class="wi-msg" :class="result.titles.length ? 'is-success' : 'is-notice'"><i :class="result.titles.length ? 'ti ti-circle-check' : 'ti ti-info-circle'"></i><span>
        {{ t('{n} pages found', { n: result.titles.length }) }}<template v-if="result.truncated"> · {{ t('The list was cut at the limit.') }}</template>
      </span></p>
      <div v-if="result.titles.length" class="wi-actions">
        <button type="button" class="btn" @click="emit('add', result.titles)"><i class="ti ti-plus me-1"></i>{{ t('Add to list') }}</button>
        <button type="button" class="btn btn-ghost-secondary" @click="emit('replace', result.titles)"><i class="ti ti-refresh me-1"></i>{{ t('Replace list') }}</button>
      </div>
    </template>
  </ZFold>
</template>
