<script setup lang="ts">
import { computed, onActivated, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { boot, get, loginHref, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { TOOLS } from '@/lib/tools';
import { diffUrl, pageUrl, target, targetWiki, wikiByName, wikis } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZModal from '@/components/z/ZModal.vue';

type ItemStatus = 'open' | 'claimed' | 'done' | 'skipped';
interface Summary { id: number; wiki: string; name: string; task: string; tool: string | null; status: string; owner: string; mine: boolean; startsAt: string | null; endsAt: string | null; createdAt: string; total: number; done: number; skipped: number }
interface Item { id: number; pos: number; title: string; status: ItemStatus; claimedBy: string | null; claimExpires: string | null; doneBy: string | null; doneAt: string | null; revid: number | null; mine: boolean }
interface Full {
  list: Omit<Summary, 'total' | 'done' | 'skipped'> & { updatedAt: string };
  claimMinutes: number;
  items: Item[];
  counts: { total: number; open: number; claimed: number; done: number; skipped: number };
  people: { user: string; done: number; skipped: number; claimed: number }[];
  leaderboard: { user: string; edits: number; pages: number }[];
}

const route = useRoute();
const router = useRouter();
const view = computed<'index' | 'list' | 'form'>(() => (route.query.new || route.query.edit ? 'form' : route.query.id ? 'list' : 'index'));
const listId = computed(() => Number(route.query.id || route.query.edit) || 0);

const error = ref('');
const busy = ref(false);

const scope = ref<'open' | 'mine' | 'all'>('open');
const onlyTarget = ref(false);
const lists = ref<Summary[]>([]);

const full = ref<Full | null>(null);
const filter = ref<'all' | ItemStatus | 'mine'>('all');
const search = ref('');
const confirmDelete = ref(false);

const form = reactive({ name: '', wiki: '', task: '', tool: '', recipe: '', startsAt: '', endsAt: '', titles: '' });
let formOriginal: Item[] = [];

const tools = computed(() => TOOLS.filter((x) => x.category !== 'lists' && x.id !== 'worklists'));
const toolName = (id: string | null) => {
  if (!id) return t('WikiEdit');
  if (id.startsWith('recipe:')) return t('Recipe: {id}', { id: id.slice(7) });
  const hit = TOOLS.find((x) => x.id === id);
  return hit ? t(hit.name) : id;
};
const percent = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

function toolLink(list: { id: number; wiki: string; tool: string | null }, title: string): string {
  const q = new URLSearchParams({ wiki: list.wiki, title, worklist: String(list.id) });
  const tool = list.tool || 'wikiedit';
  if (tool.startsWith('recipe:')) {
    q.set('recipe', tool.slice(7));
    return `/tool/wikiedit?${q}`;
  }
  return `${TOOLS.find((x) => x.id === tool)?.path || '/tool/wikiedit'}?${q}`;
}

async function loadIndex() {
  error.value = '';
  busy.value = true;
  try {
    const q = new URLSearchParams({ scope: scope.value });
    if (onlyTarget.value && targetWiki.value) q.set('wiki', targetWiki.value.dbname);
    lists.value = (await get<{ lists: Summary[] }>(`/api/worklists?${q}`)).lists;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function loadList(id = listId.value) {
  if (!id) return;
  error.value = '';
  busy.value = true;
  try {
    full.value = await get<Full>(`/api/worklists/${id}`);
  } catch (e) {
    full.value = null;
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function openForm() {
  error.value = '';
  Object.assign(form, { name: '', wiki: targetWiki.value?.dbname || '', task: '', tool: '', recipe: '', startsAt: '', endsAt: '', titles: '' });
  formOriginal = [];
  if (!route.query.edit) return;
  await loadList(listId.value);
  const f = full.value;
  if (!f) return;
  const tool = f.list.tool || '';
  Object.assign(form, {
    name: f.list.name, wiki: f.list.wiki, task: f.list.task,
    tool: tool.startsWith('recipe:') ? '' : tool, recipe: tool.startsWith('recipe:') ? tool.slice(7) : '',
    startsAt: day(f.list.startsAt), endsAt: day(f.list.endsAt), titles: f.items.map((i) => i.title).join('\n'),
  });
  formOriginal = f.items;
}

function refresh() {
  if (view.value === 'index') void loadIndex();
  else if (view.value === 'list') void loadList();
  else void openForm();
}

watch(() => [route.query.id, route.query.edit, route.query.new], () => { if (route.name === 'worklists' || route.path === '/tool/worklists') refresh(); }, { immediate: true });
watch([scope, onlyTarget], () => { if (view.value === 'index') void loadIndex(); });
watch(() => boot.user, () => refresh());
onActivated(() => { if (view.value === 'list') void loadList(); });

const formTitles = computed(() => [...new Set(form.titles.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const formWikiOk = computed(() => !!wikiByName(form.wiki) || !wikis.value.length);
const canSave = computed(() => !!form.name.trim() && !!form.wiki.trim() && formWikiOk.value && (!!route.query.edit || formTitles.value.length > 0));

function addTitles(list: string[]) {
  form.titles = [...new Set([...formTitles.value, ...list])].join('\n');
}
function replaceTitles(list: string[]) {
  form.titles = list.join('\n');
}

async function save() {
  if (!canSave.value || busy.value) return;
  error.value = '';
  busy.value = true;
  const tool = form.recipe.trim() ? `recipe:${form.recipe.trim()}` : form.tool;
  const base = { name: form.name, task: form.task, tool, startsAt: form.startsAt || null, endsAt: form.endsAt || null };
  try {
    if (route.query.edit) {
      const now = new Set(formTitles.value);
      const had = new Set(formOriginal.map((i) => i.title));
      await post(`/api/worklists/${listId.value}/update`, { ...base, add: formTitles.value.filter((x) => !had.has(x)), remove: formOriginal.filter((i) => !now.has(i.title)).map((i) => i.id) });
      await router.push({ query: { id: String(listId.value) } });
    } else {
      const r = await post<{ id: number }>('/api/worklists', { ...base, wiki: form.wiki.trim(), titles: formTitles.value });
      await router.push({ query: { id: String(r.id) } });
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

const shown = computed(() => {
  const f = full.value;
  if (!f) return [];
  const q = search.value.trim().toLowerCase();
  return f.items.filter((i) => (filter.value === 'all' || (filter.value === 'mine' ? i.mine : i.status === filter.value)) && (!q || i.title.toLowerCase().includes(q)));
});
const filters = computed(() => {
  const c = full.value?.counts;
  return [
    { id: 'all', label: 'All', n: c?.total ?? 0 },
    { id: 'open', label: 'Open', n: c?.open ?? 0 },
    { id: 'claimed', label: 'Claimed', n: c?.claimed ?? 0 },
    { id: 'done', label: 'Done', n: c?.done ?? 0 },
    { id: 'skipped', label: 'Skipped', n: c?.skipped ?? 0 },
    ...(boot.user ? [{ id: 'mine', label: 'Mine', n: full.value?.items.filter((i) => i.mine).length ?? 0 }] : []),
  ] as { id: typeof filter.value; label: string; n: number }[];
});
const isOpen = computed(() => full.value?.list.status === 'open');
const owner = computed(() => !!full.value?.list.mine);

async function act(path: string, payload: Record<string, unknown>) {
  const f = full.value;
  if (!f || busy.value) return null;
  error.value = '';
  busy.value = true;
  try {
    return await post<{ id?: number; title?: string; wiki?: string }>(`/api/worklists/${f.list.id}/${path}`, payload);
  } catch (e) {
    error.value = errText(e);
    return null;
  } finally {
    busy.value = false;
  }
}

async function claim(item: Item | null) {
  const f = full.value;
  if (!f) return;
  const r = await act('claim', item ? { item: item.id } : { next: true });
  if (!r?.title) { await loadList(f.list.id); return; }
  if (wikiByName(f.list.wiki)) target.value = f.list.wiki;
  await router.push(toolLink(f.list, r.title));
}

async function mark(item: Item, status: 'done' | 'skipped' | 'open') {
  const f = full.value;
  if (!f) return;
  await act('mark', { item: item.id, status });
  await loadList(f.list.id);
}

async function setStatus(status: 'open' | 'closed') {
  const f = full.value;
  if (!f) return;
  await act('update', { status });
  await loadList(f.list.id);
}

async function remove() {
  confirmDelete.value = false;
  const r = await act('delete', {});
  if (r) await router.push({ query: {} });
}

const STATE: Record<ItemStatus, { cls: string; icon: string; label: string }> = {
  open: { cls: 'bg-secondary-lt', icon: 'circle-dashed', label: 'Open' },
  claimed: { cls: 'bg-blue-lt', icon: 'hand-grab', label: 'Claimed' },
  done: { cls: 'bg-green-lt', icon: 'circle-check', label: 'Done' },
  skipped: { cls: 'bg-yellow-lt', icon: 'player-skip-forward', label: 'Skipped' },
};
</script>

<template>
  <div class="wi-worklists" data-wm="red">
    <div v-if="error" class="alert alert-danger wi-alert-row" role="alert"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

    <template v-if="view === 'index'">
      <div class="card">
        <div class="card-header d-flex flex-wrap align-items-center gap-2">
          <div class="btn-list">
            <button v-for="s in (['open', 'mine', 'all'] as const)" :key="s" type="button" class="btn btn-sm wi-wl-btn" :class="scope === s ? 'btn-primary' : ''" :disabled="s === 'mine' && !boot.user" @click="scope = s">
              {{ t(s === 'open' ? 'Open lists' : s === 'mine' ? 'My lists' : 'All lists') }}
            </button>
          </div>
          <label v-if="targetWiki" class="form-check m-0"><input v-model="onlyTarget" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only {wiki}', { wiki: targetWiki.dbname }) }}</span></label>
          <router-link v-if="boot.user" class="btn btn-sm wi-wl-btn btn-primary ms-auto" :to="{ query: { new: '1' } }"><i class="ti ti-plus me-1"></i>{{ t('New worklist') }}</router-link>
          <a v-else class="btn btn-sm wi-wl-btn ms-auto" :href="loginHref('/tool/worklists?new=1')"><i class="ti ti-login-2 me-1"></i>{{ t('Log in to make a worklist') }}</a>
        </div>
        <div v-if="!busy && !lists.length" class="empty">
          <div class="empty-icon"><i class="ti ti-clipboard-list"></i></div>
          <p class="empty-title">{{ t('No worklists yet.') }}</p>
        </div>
        <div v-else class="list-group list-group-flush">
          <router-link v-for="l in lists" :key="l.id" class="list-group-item list-group-item-action" :to="{ query: { id: String(l.id) } }">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <strong class="wi-wl-name">{{ l.name }}</strong>
              <span class="badge bg-secondary-lt">{{ l.wiki }}</span>
              <span v-if="l.status !== 'open'" class="badge bg-red-lt">{{ t('Closed') }}</span>
              <span class="text-secondary small ms-auto">{{ t('by {user}', { user: l.owner }) }}<template v-if="l.startsAt || l.endsAt"> · {{ day(l.startsAt) }} – {{ day(l.endsAt) }}</template></span>
            </div>
            <div class="d-flex align-items-center gap-2 mt-2">
              <div class="progress flex-fill" role="progressbar" :aria-valuenow="percent(l.done + l.skipped, l.total)" aria-valuemin="0" aria-valuemax="100">
                <div class="progress-bar bg-success" :style="{ width: percent(l.done, l.total) + '%' }"></div>
                <div class="progress-bar bg-warning" :style="{ width: percent(l.skipped, l.total) + '%' }"></div>
              </div>
              <span class="text-secondary small text-nowrap">{{ t('{done} of {total} done', { done: l.done, total: l.total }) }}</span>
            </div>
          </router-link>
        </div>
      </div>
    </template>

    <template v-else-if="view === 'form'">
      <LoginCard v-if="!boot.user" :what="t('Log in to make or change a worklist.')" />
      <form v-else class="row g-3" @submit.prevent="save">
        <div class="col-12 col-xl-5">
          <div class="card">
            <div class="card-header"><h3 class="card-title m-0"><i class="ti ti-clipboard-list me-2"></i>{{ route.query.edit ? t('Change worklist') : t('New worklist') }}</h3></div>
            <div class="card-body">
              <ZField :label="t('Name')"><input v-model="form.name" class="form-control" maxlength="255" required /></ZField>
              <ZField :label="t('Wiki')" :help="t('Database name, e.g. the code of the wiki')" :error="form.wiki && !formWikiOk ? t('Unknown wiki') : ''">
                <input v-model="form.wiki" class="form-control" list="wi-wl-wikis" :disabled="!!route.query.edit" spellcheck="false" required />
                <datalist id="wi-wl-wikis"><option v-for="w in wikis.slice(0, 2000)" :key="w.dbname" :value="w.dbname">{{ w.name }}</option></datalist>
              </ZField>
              <ZField :label="t('Task')" :help="t('What each person should do on a page.')"><textarea v-model="form.task" class="form-control" rows="4" maxlength="5000"></textarea></ZField>
              <ZField :label="t('Suggested tool')">
                <select v-model="form.tool" class="form-select">
                  <option value="">{{ t('WikiEdit') }}</option>
                  <option v-for="x in tools" :key="x.id" :value="x.id">{{ t(x.name) }}</option>
                </select>
              </ZField>
              <ZField :label="t('Recipe (optional)')" :help="t('A WikiEdit recipe id; when given it is used instead of the tool.')"><input v-model="form.recipe" class="form-control" maxlength="56" spellcheck="false" /></ZField>
              <div class="row g-2">
                <div class="col-6"><ZField :label="t('Starts')" :help="t('Edits made with {site} on these pages between these dates count on the leaderboard.')"><input v-model="form.startsAt" type="date" class="form-control" /></ZField></div>
                <div class="col-6"><ZField :label="t('Ends')"><input v-model="form.endsAt" type="date" class="form-control" /></ZField></div>
              </div>
            </div>
          </div>
        </div>
        <div class="col-12 col-xl-7">
          <PageListPicker v-if="wikiByName(form.wiki)" :wiki="form.wiki.trim()" @add="addTitles" @replace="replaceTitles" />
          <div class="card mt-3">
            <div class="card-header"><h3 class="card-title m-0"><i class="ti ti-files me-2"></i>{{ t('Pages ({n})', { n: formTitles.length }) }}</h3></div>
            <div class="card-body">
              <ZField :help="route.query.edit ? t('Pages you take out of the list lose their claims and marks.') : t('One title per line')">
                <textarea v-model="form.titles" class="form-control wi-wl-titles" rows="12" spellcheck="false" :placeholder="t('One title per line')" :aria-label="t('Pages')"></textarea>
              </ZField>
            </div>
            <div class="card-footer d-flex flex-wrap gap-2">
              <button type="submit" class="btn btn-primary" :disabled="!canSave || busy"><i class="ti ti-device-floppy me-1"></i>{{ route.query.edit ? t('Save changes') : t('Make worklist') }}</button>
              <router-link class="btn" :to="{ query: route.query.edit ? { id: String(listId) } : {} }">{{ t('Cancel') }}</router-link>
            </div>
          </div>
        </div>
      </form>
    </template>

    <template v-else>
      <div class="mb-3"><router-link class="btn btn-sm wi-wl-btn" :to="{ query: {} }"><i class="ti ti-arrow-left me-1"></i>{{ t('All worklists') }}</router-link></div>
      <div v-if="full" class="row g-3">
        <div class="col-12 col-xl-4 order-xl-2">
          <div class="card">
            <div class="card-header d-flex flex-wrap align-items-center gap-2">
              <h3 class="card-title m-0 wi-wl-name"><i class="ti ti-clipboard-list me-2"></i>{{ full.list.name }}</h3>
              <span class="badge bg-secondary-lt">{{ full.list.wiki }}</span>
              <span v-if="!isOpen" class="badge bg-red-lt">{{ t('Closed') }}</span>
            </div>
            <div class="card-body">
              <p v-if="full.list.task" class="wi-wl-task">{{ full.list.task }}</p>
              <p class="text-secondary small mb-1"><i class="ti ti-tool me-1"></i>{{ toolName(full.list.tool) }}</p>
              <p class="text-secondary small mb-1"><i class="ti ti-user me-1"></i>{{ t('by {user}', { user: full.list.owner }) }}</p>
              <p class="text-secondary small mb-1"><i class="ti ti-clock me-1"></i>{{ t('Claims last {n} min', { n: full.claimMinutes }) }}</p>
              <p v-if="full.list.startsAt || full.list.endsAt" class="text-secondary small mb-1"><i class="ti ti-calendar me-1"></i>{{ day(full.list.startsAt) }} – {{ day(full.list.endsAt) }}</p>
              <div class="progress mt-3" role="progressbar" :aria-valuenow="percent(full.counts.done + full.counts.skipped, full.counts.total)" aria-valuemin="0" aria-valuemax="100">
                <div class="progress-bar bg-success" :style="{ width: percent(full.counts.done, full.counts.total) + '%' }"></div>
                <div class="progress-bar bg-warning" :style="{ width: percent(full.counts.skipped, full.counts.total) + '%' }"></div>
                <div class="progress-bar bg-blue" :style="{ width: percent(full.counts.claimed, full.counts.total) + '%' }"></div>
              </div>
              <p class="text-secondary small mt-2 mb-0">{{ t('{done} done, {skipped} skipped, {claimed} claimed, {open} open', full.counts) }}</p>
            </div>
            <div class="card-footer d-flex flex-wrap gap-2">
              <template v-if="isOpen">
                <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="busy || !full.counts.open" @click="claim(null)"><i class="ti ti-hand-grab me-1"></i>{{ t('Claim the next page') }}</button>
                <a v-else class="btn btn-primary" :href="loginHref(route.fullPath)"><i class="ti ti-login-2 me-1"></i>{{ t('Log in to take part') }}</a>
              </template>
              <template v-if="owner">
                <router-link class="btn" :to="{ query: { edit: String(full.list.id) } }"><i class="ti ti-pencil me-1"></i>{{ t('Change') }}</router-link>
                <button type="button" class="btn" :disabled="busy" @click="setStatus(isOpen ? 'closed' : 'open')"><i :class="`ti ti-${isOpen ? 'lock' : 'lock-open'} me-1`"></i>{{ isOpen ? t('Close') : t('Reopen') }}</button>
                <button type="button" class="btn btn-outline-danger" :disabled="busy" @click="confirmDelete = true"><i class="ti ti-trash me-1"></i>{{ t('Delete') }}</button>
              </template>
            </div>
          </div>

          <div class="card mt-3">
            <div class="card-header"><h3 class="card-title m-0"><i class="ti ti-users me-2"></i>{{ t('Participants') }}</h3></div>
            <div v-if="!full.people.length" class="card-body"><p class="wi-hint">{{ t('Nobody has finished a page yet.') }}</p></div>
            <table v-else class="table table-vcenter card-table">
              <thead><tr><th>{{ t('User') }}</th><th class="text-end">{{ t('Done') }}</th><th class="text-end">{{ t('Skipped') }}</th><th class="text-end">{{ t('Claimed') }}</th></tr></thead>
              <tbody><tr v-for="p in full.people" :key="p.user"><td>{{ p.user }}</td><td class="text-end">{{ p.done }}</td><td class="text-end">{{ p.skipped }}</td><td class="text-end">{{ p.claimed }}</td></tr></tbody>
            </table>
          </div>

          <div class="card mt-3">
            <div class="card-header"><h3 class="card-title m-0"><i class="ti ti-trophy me-2"></i>{{ t('Leaderboard') }}</h3></div>
            <div v-if="!full.leaderboard.length" class="card-body"><p class="wi-hint">{{ t('No {site} edits on these pages in this period yet.') }}</p></div>
            <table v-else class="table table-vcenter card-table">
              <thead><tr><th>#</th><th>{{ t('User') }}</th><th class="text-end">{{ t('Pages') }}</th><th class="text-end">{{ t('Edits') }}</th></tr></thead>
              <tbody><tr v-for="(p, i) in full.leaderboard" :key="p.user"><td>{{ i + 1 }}</td><td>{{ p.user }}</td><td class="text-end">{{ p.pages }}</td><td class="text-end">{{ p.edits }}</td></tr></tbody>
            </table>
          </div>
        </div>

        <div class="col-12 col-xl-8 order-xl-1">
          <div class="card">
            <div class="card-header d-flex flex-wrap align-items-center gap-2">
              <div class="btn-list">
                <button v-for="f in filters" :key="f.id" type="button" class="btn btn-sm wi-wl-btn" :class="filter === f.id ? 'btn-primary' : ''" @click="filter = f.id">{{ t(f.label) }} <span class="badge ms-1">{{ f.n }}</span></button>
              </div>
              <input v-model="search" type="search" class="form-control form-control-sm wi-wl-search ms-auto" :placeholder="t('Find a page')" />
            </div>
            <div v-if="!shown.length" class="card-body"><p class="wi-hint">{{ t('No pages here.') }}</p></div>
            <div v-else class="table-responsive">
              <table class="table table-vcenter card-table">
                <tbody>
                  <tr v-for="it in shown" :key="it.id">
                    <td class="wi-wl-title">
                      <a v-if="wikiByName(full.list.wiki)" :href="pageUrl(wikiByName(full.list.wiki)!, it.title)" target="_blank" rel="noopener">{{ it.title }}</a>
                      <span v-else>{{ it.title }}</span>
                      <div class="small text-secondary">
                        <span class="badge me-1" :class="STATE[it.status].cls"><i :class="`ti ti-${STATE[it.status].icon} me-1`"></i>{{ t(STATE[it.status].label) }}</span>
                        <template v-if="it.status === 'claimed'">{{ t('{user} until {time}', { user: it.claimedBy || '?', time: time(it.claimExpires) }) }}</template>
                        <template v-else-if="it.doneBy">{{ it.doneBy }}<template v-if="it.doneAt"> · {{ formatDate(it.doneAt) }}</template></template>
                        <a v-if="it.revid && wikiByName(full.list.wiki)" class="ms-1" :href="diffUrl(wikiByName(full.list.wiki)!, it.revid)" target="_blank" rel="noopener">{{ t('diff') }}</a>
                      </div>
                    </td>
                    <td class="text-end text-nowrap">
                      <template v-if="boot.user && isOpen">
                        <button v-if="it.status === 'open'" type="button" class="btn btn-sm wi-wl-btn" :disabled="busy" @click="claim(it)"><i class="ti ti-hand-grab me-1"></i>{{ t('Claim') }}</button>
                        <template v-else-if="it.status === 'claimed' && it.mine">
                          <router-link class="btn btn-sm wi-wl-btn btn-primary" :to="toolLink(full.list, it.title)"><i class="ti ti-pencil me-1"></i>{{ t('Work on it') }}</router-link>
                          <button type="button" class="btn btn-sm wi-wl-btn ms-1" :disabled="busy" :title="t('Done')" @click="mark(it, 'done')"><i class="ti ti-check"></i></button>
                          <button type="button" class="btn btn-sm wi-wl-btn ms-1" :disabled="busy" :title="t('Skip')" @click="mark(it, 'skipped')"><i class="ti ti-player-skip-forward"></i></button>
                          <button type="button" class="btn btn-sm wi-wl-btn ms-1" :disabled="busy" :title="t('Release')" @click="mark(it, 'open')"><i class="ti ti-hand-off"></i></button>
                        </template>
                        <button v-else-if="it.status === 'claimed' && owner" type="button" class="btn btn-sm wi-wl-btn" :disabled="busy" @click="mark(it, 'open')"><i class="ti ti-hand-off me-1"></i>{{ t('Release') }}</button>
                        <button v-else-if="(it.status === 'done' || it.status === 'skipped') && (it.mine || owner)" type="button" class="btn btn-sm wi-wl-btn" :disabled="busy" @click="mark(it, 'open')"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reopen') }}</button>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
      <ZModal v-model:open="confirmDelete" :title="t('Delete this worklist?')" :primary="t('Delete')" danger @primary="remove">
        <p class="mb-0">{{ t('The list, its claims and its marks are removed from {site}. Nothing changes on the wiki.') }}</p>
      </ZModal>
    </template>
  </div>
</template>

<style scoped>
.wi-wl-name, .wi-wl-title { overflow-wrap: anywhere; }
.wi-wl-title { min-width: 12rem; }
.wi-wl-task { white-space: pre-wrap; overflow-wrap: anywhere; }
.wi-wl-search { max-width: 14rem; }
.wi-wl-titles { font-family: var(--z-font-mono, monospace); }
.progress { height: .5rem; }
.wi-wl-btn { min-height: 2.5rem; min-width: 2.5rem; }
.wi-wl-name { line-height: 1.5; }
@media (max-width: 575.98px) { .wi-wl-search { max-width: none; } }
</style>
