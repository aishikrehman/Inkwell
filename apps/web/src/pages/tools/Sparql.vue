<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, locale, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import CodeBox from '@/components/devdata/CodeBox.vue';
import SendList from '@/components/devdata/SendList.vue';
import { download } from '@/components/devdata/handoff';
import ResultMap from '@/components/sparql/ResultMap.vue';
import ResultChart from '@/components/sparql/ResultChart.vue';
import { articleOf, entityOf, examples, fileOf, numberOf, PREFIXES, pointOf, runQuery, toCsv, usedPrefixes, type Cell, type Result } from '@/components/sparql/sparql';

type View = 'table' | 'map' | 'chart';
const KEY = 'wi-sparql:query';
const HISTORY = 'wi-sparql:history';
const PER = 100;

const query = ref(readStore<string>(KEY, ''));
watch(query, (v) => writeStore(KEY, v));
const history = ref<string[]>(readStore<string[]>(HISTORY, []));
const result = ref<Result | null>(null);
const error = ref('');
const running = ref(false);
const ms = ref(0);
const view = ref<View>('table');
const page = ref(0);
const editor = ref<InstanceType<typeof CodeBox> | null>(null);
const send = reactive({ column: '', titles: [] as string[], missing: 0, busy: false, error: '' });
let controller: AbortController | null = null;

const lang = computed(() => targetWiki.value?.lang || 'en');
const siteUrl = computed(() => (targetWiki.value?.url || 'https://en.wikipedia.org').replace(/^http:/, 'https:'));
const host = computed(() => siteUrl.value.replace(/^https?:\/\//, ''));
const list = computed(() => examples(lang.value, siteUrl.value));
if (!query.value) query.value = list.value[0].query;

const words = computed(() => [
  ...PREFIXES.map(([p]) => ({ label: `${p}:`, type: 'namespace' })),
  ...['SELECT', 'DISTINCT', 'WHERE', 'OPTIONAL', 'FILTER', 'FILTER NOT EXISTS', 'MINUS', 'UNION', 'SERVICE wikibase:label { bd:serviceParam wikibase:language "' + lang.value + ',en". }', 'ORDER BY', 'GROUP BY', 'LIMIT', 'COUNT', 'VALUES', 'BIND'].map((label) => ({ label, type: 'keyword' })),
]);

const rows = computed(() => result.value?.rows || []);
const shown = computed(() => rows.value.slice(page.value * PER, page.value * PER + PER));
const pages = computed(() => Math.max(1, Math.ceil(rows.value.length / PER)));
const pins = computed(() => {
  const r = result.value;
  if (!r) return [];
  const pv = r.vars.find((v) => r.rows.some((x) => pointOf(x[v])));
  if (!pv) return [];
  const lv = r.vars.find((v) => v.endsWith('Label')) || r.vars.find((v) => v !== pv) || pv;
  const ev = r.vars.find((v) => r.rows.some((x) => entityOf(x[v])));
  return r.rows.flatMap((x) => {
    const p = pointOf(x[pv]);
    if (!p) return [];
    const id = ev ? entityOf(x[ev]) : null;
    return [{ ...p, label: x[lv]?.value || '', href: id ? `https://www.wikidata.org/wiki/${id}` : null }];
  });
});
const bars = computed(() => {
  const r = result.value;
  if (!r) return [];
  const nv = r.vars.find((v) => r.rows.some((x) => numberOf(x[v]) !== null));
  if (!nv) return [];
  const lv = r.vars.find((v) => v !== nv && r.rows.some((x) => x[v]?.type === 'literal')) || r.vars.find((v) => v !== nv) || nv;
  return r.rows.flatMap((x) => {
    const n = numberOf(x[nv]);
    return n === null ? [] : [{ label: x[lv] ? entityOf(x[lv]) || x[lv].value : '', value: n }];
  });
});
const listColumns = computed(() => {
  const r = result.value;
  if (!r) return [];
  return r.vars.filter((v) => r.rows.some((x) => entityOf(x[v])?.startsWith('Q') || articleOf(x[v])?.host === host.value || fileOf(x[v])));
});
const isFiles = computed(() => !!result.value && !!send.column && result.value.rows.some((x) => fileOf(x[send.column])));
const fmt = computed(() => new Intl.NumberFormat(locale()));

watch(listColumns, (c) => { if (!c.includes(send.column)) send.column = c[0] || ''; send.titles = []; });
watch(() => send.column, () => { send.titles = []; send.missing = 0; send.error = ''; });
watch(target, () => { send.titles = []; });

function pick(id: string) {
  const e = list.value.find((x) => x.id === id);
  if (e && (!query.value.trim() || window.confirm(t('Replace the query in the editor?')))) query.value = e.query;
}

function addPrefixes() {
  const p = usedPrefixes(query.value);
  if (p) query.value = `${p}\n${query.value}`;
}

async function run() {
  if (!query.value.trim()) return;
  controller?.abort();
  controller = new AbortController();
  running.value = true;
  error.value = '';
  const start = performance.now();
  try {
    result.value = await runQuery(query.value, controller.signal);
    page.value = 0;
    view.value = pins.value.length ? 'map' : bars.value.length && result.value.vars.length <= 3 ? 'chart' : 'table';
    history.value = [query.value, ...history.value.filter((q) => q !== query.value)].slice(0, 15);
    writeStore(HISTORY, history.value);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') error.value = (e as Error).message || String(e);
  } finally {
    running.value = false;
    ms.value = Math.round(performance.now() - start);
  }
}

function stop() { controller?.abort(); running.value = false; }

async function makeList() {
  const r = result.value;
  if (!r || !send.column) return;
  send.error = '';
  const v = send.column;
  const files = [...new Set(r.rows.map((x) => fileOf(x[v])).filter((x): x is string => !!x))];
  if (files.length) { send.titles = files.map((f) => `File:${f}`); return; }
  const local = [...new Set(r.rows.map((x) => articleOf(x[v])).filter((a) => a?.host === host.value).map((a) => a!.title))];
  if (local.length) { send.titles = local; return; }
  const ids = [...new Set(r.rows.map((x) => entityOf(x[v])).filter((x): x is string => !!x && x.startsWith('Q')))];
  send.busy = true;
  try {
    const m = await post<{ titles: string[]; missing: string[] }>('/api/sparql/titles', { wiki: target.value, ids: ids.slice(0, 5000) });
    send.titles = m.titles;
    send.missing = m.missing.length;
  } catch (e) {
    send.error = errText(e);
  } finally {
    send.busy = false;
  }
}

function cell(c: Cell | undefined): { text: string; href?: string; img?: string } {
  if (!c) return { text: '' };
  const id = entityOf(c);
  if (id) return { text: id, href: `https://www.wikidata.org/wiki/${id.startsWith('P') ? `Property:${id}` : id.startsWith('L') ? `Lexeme:${id.replace(/-.*/, '')}` : id}` };
  const f = fileOf(c);
  if (f) return { text: f, href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(f.replace(/ /g, '_'))}`, img: `${c.value}?width=96` };
  const a = articleOf(c);
  if (a) return { text: a.title, href: c.value };
  if (c.type === 'uri') return { text: c.value, href: c.value };
  const n = numberOf(c);
  return { text: n !== null ? fmt.value.format(n) : c.value };
}

const csv = () => result.value && download('query.csv', toCsv(result.value), 'text/csv');
const json = () => result.value && download('query.json', JSON.stringify({ head: { vars: result.value.vars }, results: { bindings: result.value.rows } }, null, 1), 'application/json');
const wdqs = () => `https://query.wikidata.org/#${encodeURIComponent(query.value)}`;
</script>

<template>
  <div class="wi-tool wi-sparql" data-wm="green">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-code me-1"></i>{{ t('Query') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Examples')">
              <select class="form-select" value="" @change="pick(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
                <option value="" disabled>{{ t('Pick an example…') }}</option>
                <option v-for="e in list" :key="e.id" :value="e.id">{{ t(e.label) }}</option>
              </select>
            </ZField>
            <CodeBox ref="editor" v-model="query" lang="sparql" :label="t('SPARQL query')" min-height="16rem" :words="words" @run="run" />
            <div class="wi-sq-tools">
              <button type="button" class="btn btn-sm" @click="addPrefixes"><i class="ti ti-at me-1"></i>{{ t('Add prefixes') }}</button>
              <details class="wi-sq-prefixes">
                <summary class="btn btn-sm">{{ t('Prefixes') }}</summary>
                <ul>
                  <li v-for="[p, iri] in PREFIXES" :key="p"><button type="button" class="btn btn-sm btn-ghost-secondary" @click="editor?.insert(`${p}:`)"><code>{{ p }}:</code></button> <small class="text-secondary">{{ iri }}</small></li>
                </ul>
              </details>
              <a class="btn btn-sm" :href="wdqs()" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>query.wikidata.org</a>
            </div>
            <div class="wi-actions">
              <button v-if="!running" type="button" class="btn btn-primary" :disabled="!query.trim()" @click="run"><i class="ti ti-player-play me-1"></i>{{ t('Run') }} <kbd class="ms-2">Ctrl+Enter</kbd></button>
              <button v-else type="button" class="btn btn-danger" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            </div>
          </div>
        </div>

        <div v-if="history.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-1"></i>{{ t('Recent queries') }}</h3></div>
          <div class="list-group list-group-flush">
            <button v-for="(q, i) in history" :key="i" type="button" class="list-group-item list-group-item-action wi-sq-hist" @click="query = q"><code>{{ q.replace(/\s+/g, ' ').slice(0, 140) }}</code></button>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span class="wi-mono">{{ error }}</span></div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-table me-1"></i>{{ t('Results') }}</h3>
            <div v-if="result" class="card-actions">
              <span class="badge bg-green-lt me-2"><i class="ti ti-check me-1"></i>{{ t('{n} rows', { n: rows.length }) }} · {{ (ms / 1000).toFixed(1) }} s</span>
              <button type="button" class="btn btn-sm me-1" @click="csv"><i class="ti ti-file-spreadsheet me-1"></i>CSV</button>
              <button type="button" class="btn btn-sm" @click="json"><i class="ti ti-braces me-1"></i>JSON</button>
            </div>
          </div>
          <div v-if="running" class="card-body text-secondary"><i class="ti ti-loader-2 me-1"></i>{{ t('Running…') }}</div>
          <div v-else-if="!result" class="card-body"><ZEmpty icon="database-search" :text="t('Write a query or pick an example, then run it.')" wm="green" /></div>
          <div v-else-if="!rows.length" class="card-body text-secondary">{{ t('No results.') }}</div>
          <template v-else>
            <div class="card-header">
              <ul class="nav nav-tabs card-header-tabs" role="tablist">
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: view === 'table' }" role="tab" :aria-selected="view === 'table'" @click="view = 'table'"><i class="ti ti-table me-1"></i>{{ t('Table') }}</button></li>
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: view === 'map' }" role="tab" :aria-selected="view === 'map'" :disabled="!pins.length" @click="view = 'map'"><i class="ti ti-map-pin me-1"></i>{{ t('Map') }}</button></li>
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: view === 'chart' }" role="tab" :aria-selected="view === 'chart'" :disabled="!bars.length" @click="view = 'chart'"><i class="ti ti-chart-bar me-1"></i>{{ t('Chart') }}</button></li>
              </ul>
            </div>
            <div v-if="view === 'table'" class="table-responsive wi-sq-scroll">
              <table class="table card-table table-vcenter table-sm">
                <thead><tr><th v-for="v in result.vars" :key="v">{{ v }}</th></tr></thead>
                <tbody>
                  <tr v-for="(row, i) in shown" :key="i">
                    <td v-for="v in result.vars" :key="v" class="wi-sq-td">
                      <template v-for="c in [cell(row[v])]" :key="v">
                        <img v-if="c.img" :src="c.img" alt="" class="wi-sq-thumb" loading="lazy" />
                        <a v-if="c.href" :href="c.href" target="_blank" rel="noopener">{{ c.text }}</a>
                        <span v-else>{{ c.text }}</span>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="view === 'table' && pages > 1" class="card-body wi-sq-pager">
              <button type="button" class="btn btn-sm" :disabled="page === 0" @click="page--"><i class="ti ti-chevron-left"></i><span class="visually-hidden">{{ t('Previous') }}</span></button>
              <span>{{ page + 1 }} / {{ pages }}</span>
              <button type="button" class="btn btn-sm" :disabled="page >= pages - 1" @click="page++"><i class="ti ti-chevron-right"></i><span class="visually-hidden">{{ t('Next') }}</span></button>
            </div>
            <div v-else-if="view === 'map'" class="card-body"><ResultMap :pins="pins" /></div>
            <div v-else-if="view === 'chart'" class="card-body"><ResultChart :bars="bars" /></div>
          </template>
        </div>

        <div v-if="result && listColumns.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Use as a page list') }}</h3></div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('Column')" :help="t('Items become the pages linked to them on the chosen wiki. Commons files and article links are used as they are.')">
                <select v-model="send.column" class="form-select">
                  <option v-for="v in listColumns" :key="v" :value="v">?{{ v }}</option>
                </select>
              </ZField>
              <ZField :label="'\u00a0'">
                <button type="button" class="btn btn-primary w-100" :disabled="send.busy || !target" @click="makeList"><i class="ti ti-list me-1"></i>{{ t('Make the list') }}</button>
              </ZField>
            </div>
            <div v-if="send.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ send.error }}</span></div>
            <p v-if="send.missing" class="form-hint"><i class="ti ti-info-circle me-1"></i>{{ t('{n} items have no page on {wiki}.', { n: send.missing, wiki: target }) }}</p>
            <SendList v-if="send.titles.length" :titles="send.titles" :wiki="isFiles ? 'commonswiki' : target" from="sparql" :files="isFiles" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-sq-tools { display: flex; flex-wrap: wrap; gap: .5rem; align-items: flex-start; margin-top: .75rem; }
.wi-sq-prefixes { position: relative; }
.wi-sq-prefixes summary { list-style: none; cursor: pointer; }
.wi-sq-prefixes ul { list-style: none; margin: .5rem 0 0; padding: .5rem; max-height: 16rem; overflow: auto; border: 1px solid var(--z-border-color, #ddd); border-radius: 8px; background: var(--z-surface, #fff); }
.wi-sq-prefixes li { overflow-wrap: anywhere; }
.wi-sq-scroll { max-height: 65vh; overflow: auto; }
.wi-sq-td { overflow-wrap: anywhere; min-width: 6rem; vertical-align: top; }
.wi-sq-thumb { display: block; max-width: 96px; max-height: 72px; border-radius: 4px; margin-bottom: .25rem; }
.wi-sq-hist code { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 13px; }
.wi-sq-pager { display: flex; gap: .75rem; align-items: center; justify-content: center; }
kbd { font-size: 11px; opacity: .8; }
@media (max-width: 575px) { kbd { display: none; } }
</style>
