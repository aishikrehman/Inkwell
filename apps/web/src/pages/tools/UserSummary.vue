<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { boot, get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { target, targetWiki } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import BarList from '@/components/usersummary/BarList.vue';
import MonthBars from '@/components/usersummary/MonthBars.vue';
import Timecard from '@/components/usersummary/Timecard.vue';
import { diffLink, hostOf, num, pageLink, shortDate } from '@/components/me/shared';

interface LogRow { at: string; by: string; action: string; comment: string; params: Record<string, unknown> }
interface Summary {
  wiki: string; url: string; name: string; id: number; editcount: number; registration: string | null; gender: string;
  groups: string[]; block: { by: string; reason: string; expiry: string; partial: boolean } | null;
  sample: { edits: number; complete: boolean; first: string | null; latest: string | null };
  namespaces: Record<string, number>; nsSource: 'xtools' | 'sample'; live: number | null; deleted: number | null;
  topPages: { title: string; ns: number; count: number }[]; timecard: number[][]; months: Record<string, number>;
  created: number; minor: number; withSummary: number; reverted: number; uniquePages: number; bytesAdded: number; bytesRemoved: number;
  rights: LogRow[]; blocks: LogRow[];
}
interface Account { wiki: string; url: string; editcount: number; registration: string | null; groups: string[]; blocked: boolean }
interface Global { name: string; home: string | null; registration: string | null; editcount: number; groups: string[]; locked: boolean; accounts: Account[] }
interface GlobalEdit { wiki: string; url: string; title: string; at: string; revid: number; comment: string; delta: number | null }

const route = useRoute();
const router = useRouter();
const user = ref(String(route.query.user || boot.user?.username || ''));
const data = ref<Summary | null>(null);
const global = ref<Global | null>(null);
const nsNames = ref<Record<string, string>>({});
const loading = ref(false);
const error = ref('');
const gtab = ref<'accounts' | 'edits'>('accounts');
const gfilter = ref('');
const gedits = ref<GlobalEdit[] | null>(null);
const gloading = ref(false);
const gerror = ref('');

async function load() {
  const u = user.value.trim();
  if (!u || !target.value) return;
  loading.value = true;
  error.value = '';
  gedits.value = null;
  try {
    const r = await get<{ summary: Summary; global: Global | null; nsNames: Record<string, string> }>(`/api/usersummary?wiki=${encodeURIComponent(target.value)}&user=${encodeURIComponent(u)}`);
    data.value = r.summary;
    global.value = r.global;
    nsNames.value = r.nsNames;
    if (route.query.user !== r.summary.name) void router.replace({ query: { ...route.query, user: r.summary.name } });
  } catch (e) {
    data.value = null;
    global.value = null;
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function loadGlobal() {
  if (!data.value || gedits.value || gloading.value) return;
  gloading.value = true;
  gerror.value = '';
  try {
    gedits.value = (await get<{ edits: GlobalEdit[] }>(`/api/usersummary/global?user=${encodeURIComponent(data.value.name)}`)).edits;
  } catch (e) {
    gerror.value = errText(e);
  } finally {
    gloading.value = false;
  }
}

const s = computed(() => data.value);
const ageDays = computed(() => (s.value?.registration ? Math.max(1, Math.round((Date.now() - Date.parse(s.value.registration)) / 86_400_000)) : null));
const nsLabel = (id: string) => (id === '0' ? t('Article') : nsNames.value[id] || `${t('Namespace')} ${id}`);
const nsRows = computed(() => Object.entries(s.value?.namespaces || {}).map(([k, n]) => ({ key: k, label: nsLabel(k), n })).sort((a, b) => b.n - a.n));
const topRows = computed(() => (s.value?.topPages || []).slice(0, 15).map((p) => ({ key: p.title, label: p.title, n: p.count, href: pageLink(s.value!.url, p.title) })));
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
const facts = computed(() => {
  const x = s.value;
  if (!x) return [];
  return [
    { icon: 'pencil', wm: 'blue', value: num(x.editcount), label: 'edits on this wiki' },
    { icon: 'trash', wm: 'red', value: x.deleted === null ? '—' : num(x.deleted), label: 'deleted edits' },
    { icon: 'world', wm: 'green', value: global.value ? num(global.value.editcount) : '—', label: 'edits on all wikis' },
    { icon: 'calendar', wm: 'blue', value: ageDays.value ? num(ageDays.value) : '—', label: 'days since joining' },
    { icon: 'chart-line', wm: 'green', value: ageDays.value ? (x.editcount / ageDays.value).toFixed(1) : '—', label: 'edits per day' },
    { icon: 'file-plus', wm: 'green', value: num(x.created), label: 'pages created' },
  ] as const;
});
const sampleFacts = computed(() => {
  const x = s.value;
  if (!x) return [];
  const n = x.sample.edits;
  return [
    { label: 'Pages edited', value: num(x.uniquePages) },
    { label: 'With edit summary', value: `${pct(x.withSummary, n)}%` },
    { label: 'Minor edits', value: `${pct(x.minor, n)}%` },
    { label: 'Reverted', value: num(x.reverted) },
    { label: 'Bytes added', value: `+${num(x.bytesAdded)}` },
    { label: 'Bytes removed', value: `−${num(x.bytesRemoved)}` },
  ];
});
const accountRows = computed(() => {
  const f = gfilter.value.trim().toLowerCase();
  return (global.value?.accounts || []).filter((a) => !f || a.wiki.includes(f) || a.url.includes(f));
});
const logText = (l: LogRow) => {
  const p = l.params as { oldgroups?: string[]; newgroups?: string[]; duration?: string; expiry?: string };
  if (p.newgroups || p.oldgroups) {
    const add = (p.newgroups || []).filter((g) => !(p.oldgroups || []).includes(g));
    const rm = (p.oldgroups || []).filter((g) => !(p.newgroups || []).includes(g));
    return [add.length ? `+ ${add.join(', ')}` : '', rm.length ? `− ${rm.join(', ')}` : ''].filter(Boolean).join(' · ');
  }
  return [l.action, p.duration || ''].filter(Boolean).join(' · ');
};

function submit() {
  void load();
}

onMounted(() => { if (user.value) void load(); });
watch(target, () => { if (data.value || user.value) void load(); });
watch(gtab, (v) => { if (v === 'edits') void loadGlobal(); });
</script>

<template>
  <div class="wi-tool wi-us" data-wm="red">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <form class="card" @submit.prevent="submit">
          <div class="card-body">
            <label class="form-label" for="wi-us-user">{{ t('User name') }}</label>
            <div class="input-group">
              <input id="wi-us-user" v-model="user" class="form-control" autocomplete="off" :placeholder="t('User name')" />
              <button type="submit" class="btn btn-primary" :disabled="!user.trim() || !targetWiki || loading"><i class="ti ti-search me-1"></i>{{ loading ? t('Loading…') : t('Show') }}</button>
            </div>
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></p>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </form>

        <template v-if="s">
          <div class="card">
            <div class="card-body wi-us-who">
              <span class="wi-us-avatar wm-tint" aria-hidden="true">{{ s.name.charAt(0).toUpperCase() }}</span>
              <div class="wi-us-id">
                <a :href="pageLink(s.url, `User:${s.name}`)" target="_blank" rel="noopener" class="wi-us-name">{{ s.name }}</a>
                <span class="wi-hint small">{{ hostOf(s.url) }} · {{ s.registration ? t('joined {date}', { date: shortDate(s.registration, true) }) : t('joined before 2006') }}</span>
              </div>
            </div>
            <div class="card-body pt-0 wi-us-badges">
              <span v-if="s.block" class="badge bg-red-lt"><i class="ti ti-ban me-1"></i>{{ s.block.partial ? t('Partly blocked') : t('Blocked') }}</span>
              <span v-else class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Not blocked') }}</span>
              <span v-if="global?.locked" class="badge bg-red-lt"><i class="ti ti-lock me-1"></i>{{ t('Globally locked') }}</span>
              <span v-for="g in s.groups" :key="g" class="badge bg-blue-lt"><i class="ti ti-shield me-1"></i>{{ g }}</span>
              <span v-for="g in global?.groups || []" :key="`g${g}`" class="badge bg-green-lt"><i class="ti ti-world me-1"></i>{{ g }}</span>
            </div>
            <div v-if="s.block" class="card-body pt-0">
              <p class="wi-msg is-error m-0"><i class="ti ti-ban"></i><span>{{ s.block.by }} · {{ s.block.expiry === 'infinite' || s.block.expiry === 'infinity' ? t('indefinite') : shortDate(s.block.expiry, true) }}<template v-if="s.block.reason"> · {{ s.block.reason }}</template></span></p>
            </div>
            <div class="wi-us-facts">
              <div v-for="f in facts" :key="f.label" class="wi-us-fact">
                <span class="wi-us-fact-ico wm-tint" :data-wm="f.wm" aria-hidden="true"><i :class="`ti ti-${f.icon}`"></i></span>
                <span><b>{{ f.value }}</b><small>{{ t(f.label) }}</small></span>
              </div>
            </div>
            <div class="card-footer wi-hint small">
              <a :href="pageLink(s.url, `Special:Contributions/${s.name}`)" target="_blank" rel="noopener"><i class="ti ti-list me-1"></i>{{ t('Contributions') }}</a>
              · <a :href="`https://xtools.wmcloud.org/ec/${hostOf(s.url)}/${encodeURIComponent(s.name)}`" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>XTools</a>
            </div>
          </div>

          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-shield me-2"></i>{{ t('Rights and blocks') }}</h3></div>
            <div v-if="!s.rights.length && !s.blocks.length" class="card-body"><p class="wi-hint">{{ t('No rights changes or blocks.') }}</p></div>
            <ul v-else class="list-group list-group-flush">
              <li v-for="(l, i) in [...s.rights.map((r) => ({ ...r, kind: 'rights' })), ...s.blocks.map((r) => ({ ...r, kind: 'block' }))].sort((a, b) => (a.at < b.at ? 1 : -1))" :key="i" class="list-group-item wi-us-log">
                <i :class="`ti ti-${l.kind === 'block' ? 'ban' : 'shield'}`" :data-wm="l.kind === 'block' ? 'red' : 'blue'" aria-hidden="true"></i>
                <div class="wi-grow">
                  <div><b>{{ logText(l) }}</b></div>
                  <div class="wi-hint small">{{ shortDate(l.at, true) }} · {{ l.by }}<template v-if="l.comment"> · {{ l.comment }}</template></div>
                </div>
              </li>
            </ul>
          </div>
        </template>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <ZEmpty v-if="!s && !loading" icon="user-search" :title="t('Pick a user to see a summary.')" wm="red" />
        <template v-if="s">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title"><i class="ti ti-chart-bar me-2"></i>{{ t('Edits by namespace') }}</h3>
              <span class="badge ms-auto" :class="s.nsSource === 'xtools' ? 'bg-green-lt' : 'bg-secondary-lt'">
                <i :class="`ti ti-${s.nsSource === 'xtools' ? 'circle-check' : 'info-circle'} me-1`"></i>{{ s.nsSource === 'xtools' ? t('All edits (XTools)') : t('Latest {n} edits', { n: num(s.sample.edits) }) }}
              </span>
            </div>
            <div class="card-body"><BarList :rows="nsRows" percent /></div>
          </div>

          <div class="row g-3">
            <div class="col-12 col-lg-6 wi-col">
              <div class="card h-100">
                <div class="card-header"><h3 class="card-title"><i class="ti ti-clock-hour-4 me-2"></i>{{ t('Timecard') }}</h3></div>
                <div class="card-body"><Timecard :grid="s.timecard" /></div>
              </div>
            </div>
            <div class="col-12 col-lg-6 wi-col">
              <div class="card h-100">
                <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-histogram me-2"></i>{{ t('Edits per month') }}</h3></div>
                <div class="card-body">
                  <MonthBars :months="s.months" />
                  <dl class="wi-us-dl">
                    <div v-for="f in sampleFacts" :key="f.label"><dt>{{ t(f.label) }}</dt><dd>{{ f.value }}</dd></div>
                  </dl>
                </div>
              </div>
            </div>
          </div>
          <p v-if="!s.sample.complete" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Timecard, months and top pages use the latest {n} edits.', { n: num(s.sample.edits) }) }}</span></p>

          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ t('Most edited pages') }}</h3></div>
            <div class="card-body"><BarList :rows="topRows" wm="green" /></div>
          </div>

          <div v-if="global" class="card" data-wm="green">
            <div class="card-header">
              <ul class="nav nav-tabs card-header-tabs">
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: gtab === 'accounts' }" @click="gtab = 'accounts'"><i class="ti ti-world me-1"></i>{{ t('Global accounts') }} <span class="badge bg-secondary-lt ms-1">{{ num(global.accounts.length) }}</span></button></li>
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: gtab === 'edits' }" @click="gtab = 'edits'"><i class="ti ti-history me-1"></i>{{ t('Recent edits on all wikis') }}</button></li>
              </ul>
            </div>
            <template v-if="gtab === 'accounts'">
              <div class="card-body pb-0">
                <input v-model="gfilter" type="search" class="form-control" :placeholder="t('Filter wikis')" :aria-label="t('Filter wikis')" />
              </div>
              <div class="table-responsive wi-us-table">
                <table class="table table-vcenter card-table">
                  <thead><tr><th>{{ t('Wiki') }}</th><th class="text-end">{{ t('Edits') }}</th><th>{{ t('Groups') }}</th></tr></thead>
                  <tbody>
                    <tr v-for="a in accountRows.slice(0, 200)" :key="a.wiki">
                      <td><a :href="pageLink(a.url, `Special:Contributions/${global.name}`)" target="_blank" rel="noopener">{{ hostOf(a.url) }}</a><span v-if="a.wiki === global.home" class="badge bg-blue-lt ms-1"><i class="ti ti-home"></i></span></td>
                      <td class="text-end">{{ num(a.editcount) }}</td>
                      <td>
                        <span v-if="a.blocked" class="badge bg-red-lt me-1"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span>
                        <span v-for="g in a.groups" :key="g" class="badge bg-secondary-lt me-1">{{ g }}</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
            <div v-else class="card-body">
              <p v-if="gloading" class="wi-hint"><i class="ti ti-loader-2 me-1"></i>{{ t('Loading…') }}</p>
              <p v-else-if="gerror" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ gerror }}</span></p>
              <p v-else-if="gedits && !gedits.length" class="wi-hint">{{ t('No edits yet.') }}</p>
              <ul v-else-if="gedits" class="wi-us-gedits">
                <li v-for="e in gedits" :key="`${e.wiki}${e.revid}`">
                  <span class="badge bg-secondary-lt">{{ e.wiki }}</span>
                  <a :href="diffLink(e.url, e.revid)" target="_blank" rel="noopener" class="wi-us-gtitle">{{ e.title }}</a>
                  <span v-if="e.delta !== null" :class="e.delta > 0 ? 'wi-us-plus' : e.delta < 0 ? 'wi-us-minus' : 'wi-hint'">{{ e.delta > 0 ? '+' : '' }}{{ num(e.delta) }}</span>
                  <span class="wi-hint small">{{ shortDate(e.at, true) }}</span>
                  <span v-if="e.comment" class="wi-hint small wi-us-gcomment">{{ e.comment }}</span>
                </li>
              </ul>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-us-who { display: flex; align-items: center; gap: .85rem; }
.wi-us-avatar { width: 3rem; height: 3rem; border-radius: 50%; display: grid; place-items: center; font-size: 1.3rem; font-weight: 700; flex: none; }
.wi-us-id { display: flex; flex-direction: column; min-width: 0; }
.wi-us-name { font-weight: 700; font-size: 1.15rem; overflow-wrap: anywhere; }
.wi-us-badges { display: flex; flex-wrap: wrap; gap: .35rem; }
.wi-us-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--z-border); }
.wi-us-fact { display: flex; align-items: center; gap: .6rem; padding: .75rem 1rem; border-bottom: 1px solid var(--z-border); min-width: 0; }
.wi-us-fact:nth-child(odd) { border-inline-end: 1px solid var(--z-border); }
.wi-us-fact-ico { width: 2rem; height: 2rem; border-radius: .5rem; display: grid; place-items: center; flex: none; }
.wi-us-fact b { display: block; font-size: 1.05rem; line-height: 1.2; }
.wi-us-fact small { color: var(--z-fg-muted); font-size: .78rem; }
.wi-us-log { display: flex; gap: .6rem; align-items: flex-start; overflow-wrap: anywhere; }
.wi-us-log > .ti { color: var(--wm); font-size: 1.15rem; margin-top: .15rem; }
.wi-us-dl { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: .5rem 1rem; margin: 1rem 0 0; }
.wi-us-dl dt { font-weight: 400; color: var(--z-fg-muted); font-size: .8rem; }
.wi-us-dl dd { margin: 0; font-weight: 600; }
.wi-us-table { max-height: 28rem; overflow-y: auto; }
.wi-us-gedits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.wi-us-gedits li { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .6rem; padding: .5rem 0; border-top: 1px solid var(--z-border); }
.wi-us-gedits li:first-child { border-top: 0; }
.wi-us-gtitle { font-weight: 600; overflow-wrap: anywhere; }
.wi-us-gcomment { flex-basis: 100%; overflow-wrap: anywhere; }
.wi-us-plus { color: var(--wm-green); font-weight: 600; }
.wi-us-minus { color: var(--wm-red); font-weight: 600; }
</style>
