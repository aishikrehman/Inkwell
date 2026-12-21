<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, readStore, writeStore } from '@/lib/store';
import { csv, downloadText } from '@/lib/settings';
import { diffUrl, pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import FindingCard from '@/components/health/FindingCard.vue';
import HealthTable from '@/components/health/HealthTable.vue';
import { countBy, scoreLook, SEVERITY, type Finding, type FixPreview, type Report, type Row, type Severity } from '@/components/health/shared';
import { useRun } from '@/components/recipes/shared';

interface Settings { title: string; titles: string; mode: 'one' | 'list'; stubChars: number }
const KEY = 'wi-health:settings';
const s = reactive<Settings>({ title: '', titles: '', mode: 'one', stubChars: 1500, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const route = useRoute();
const checking = ref(false);
const error = ref('');
const report = ref<Report | null>(null);
const rows = ref<Row[]>([]);
const run = useRun();

const body = (title: string) => ({ wiki: target.value, source: sourceWiki.value ? source.value : undefined, title, stubChars: s.stubChars });

async function checkOne(title = s.title.trim()) {
  if (!title || !targetWiki.value) return;
  checking.value = true;
  error.value = '';
  preview.value = null;
  saved.value = null;
  try {
    report.value = await post<Report>('/api/health/check', body(title));
  } catch (e) {
    error.value = errText(e);
    report.value = null;
  } finally {
    checking.value = false;
  }
}

onMounted(() => {
  if (typeof route.query.wiki === 'string' && route.query.wiki) target.value = route.query.wiki;
  if (typeof route.query.title === 'string' && route.query.title) {
    s.title = route.query.title;
    s.mode = 'one';
    if (targetWiki.value) void checkOne();
    else { const stop = watch(targetWiki, (w) => { if (w) { stop(); void checkOne(); } }); }
  }
});

const titleList = computed(() => lines(s.titles));
function addTitles(list: string[], replace = false) {
  s.titles = (replace ? list : [...titleList.value, ...list]).join('\n');
}
async function checkList() {
  if (!targetWiki.value || run.state.running) return;
  rows.value = titleList.value.map((title) => ({ title, state: 'waiting', report: null, error: '' }));
  run.begin(rows.value.length);
  for (const r of rows.value) {
    if (!(await run.gate())) break;
    run.state.current = r.title;
    try {
      r.report = await post<Report>('/api/health/check', body(r.title));
      r.state = 'done';
    } catch (e) {
      r.state = 'error';
      r.error = errText(e);
    }
    run.state.done++;
  }
  rows.value = rows.value.filter((r) => r.state !== 'waiting');
  run.end();
}
function openRow(title: string) {
  report.value = rows.value.find((r) => r.title === title)?.report || null;
  preview.value = null;
  saved.value = null;
}
function exportCsv() {
  const head = ['title', 'score', 'high', 'medium', 'low', 'findings'];
  const data = rows.value.map((r) => [r.title, r.report?.score ?? '', countBy(r.report, 'high'), countBy(r.report, 'medium'), countBy(r.report, 'low'), r.report ? r.report.findings.map((f) => f.id).join(' ') : r.error]);
  downloadText('page-health.csv', csv([head, ...data]), 'text/csv');
}

const fixing = ref('');
const preview = ref<(FixPreview & { finding: Finding }) | null>(null);
const saving = ref(false);
const saved = ref<{ revid: number | null; nochange: boolean; title: string } | null>(null);

async function fix(f: Finding) {
  const r = report.value;
  if (!r || !f.fix?.transform) return;
  fixing.value = f.id;
  error.value = '';
  preview.value = null;
  try {
    const p = await post<FixPreview>('/api/health/fix', { wiki: r.wiki, source: sourceWiki.value ? source.value : undefined, title: r.title, transform: f.fix.transform, options: f.fix.options || {} });
    preview.value = { ...p, finding: f };
  } catch (e) {
    error.value = errText(e);
  } finally {
    fixing.value = '';
  }
}

async function save() {
  const p = preview.value;
  if (!p || !p.changed || !boot.user) return;
  saving.value = true;
  error.value = '';
  try {
    saved.value = await post<{ revid: number | null; nochange: boolean; title: string }>('/api/health/save', { wiki: target.value, title: p.title, text: p.text, baseRevid: p.revid, summary: p.summary, changes: p.changes.length });
    preview.value = null;
    const title = p.title;
    const keep = saved.value;
    await checkOne(title);
    saved.value = keep;
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

const look = computed(() => (report.value ? scoreLook(report.value.score) : null));
const SEVS: Severity[] = ['high', 'medium', 'low'];
</script>

<template>
  <div class="wi-tool wi-health" data-wm="red">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'one' }" @click="s.mode = 'one'"><i class="ti ti-file me-1"></i>{{ t('One page') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'list' }" @click="s.mode = 'list'"><i class="ti ti-list me-1"></i>{{ t('Page list') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <div v-if="s.mode === 'one'" class="input-group">
              <input v-model="s.title" class="form-control" :placeholder="t('Page title')" :aria-label="t('Page title')" @keydown.enter.prevent="checkOne()" />
              <button type="button" class="btn btn-primary" :disabled="!s.title.trim() || !targetWiki || checking" @click="checkOne()"><i class="ti ti-stethoscope me-1"></i>{{ checking ? t('Checking…') : t('Check') }}</button>
            </div>
            <template v-else>
              <PageListPicker :wiki="target" @add="addTitles" @replace="(l) => addTitles(l, true)" />
              <textarea v-model="s.titles" class="form-control mt-2" rows="6" :placeholder="t('One title per line')" :aria-label="t('Page titles')"></textarea>
              <div class="wi-actions">
                <span class="wi-hint">{{ t('{n} pages', { n: titleList.length }) }}</span>
                <template v-if="run.state.running">
                  <span class="badge bg-blue-lt"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ run.state.done }} / {{ run.state.total }}</span>
                  <button v-if="!run.state.paused" type="button" class="btn" @click="run.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                  <button v-else type="button" class="btn" @click="run.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                  <button type="button" class="btn btn-outline-danger" @click="run.stop()"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
                </template>
                <button v-else type="button" class="btn btn-primary ms-auto" :disabled="!titleList.length || !targetWiki" @click="checkList"><i class="ti ti-stethoscope me-1"></i>{{ t('Check') }}</button>
              </div>
            </template>
            <details class="wi-health-opts">
              <summary><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</summary>
              <ZField :label="t('Short page below (characters)')" :help="t('Text only, without templates, tables and references.')"><input v-model.number="s.stubChars" class="form-control" type="number" min="100" max="100000" /></ZField>
            </details>
            <p v-if="!sourceWiki" class="wi-msg is-notice mt-2"><i class="ti ti-info-circle"></i><span>{{ t('Choose a source wiki to also find links Link Fixer can fix.') }}</span></p>
          </div>
        </div>

        <div v-if="s.mode === 'list' && rows.length" class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-table me-1"></i>{{ t('Results') }}</h3>
            <div class="card-actions"><button type="button" class="btn btn-sm" :disabled="run.state.running" @click="exportCsv"><i class="ti ti-download me-1"></i>CSV</button></div>
          </div>
          <HealthTable :rows="rows" :selected="report?.title || ''" @open="openRow" />
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div v-if="saved" class="alert alert-success wi-alert">
          <i class="ti ti-circle-check"></i>
          <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }}</span>
          <a v-if="saved.revid && targetWiki" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
        </div>

        <div v-if="preview" class="card" data-wm="green">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-wand me-1"></i>{{ t(preview.finding.message, { n: preview.finding.count }) }}</h3></div>
          <div class="card-body">
            <template v-if="preview.changed">
              <p class="wi-hint"><i class="ti ti-message me-1"></i>{{ preview.summary }}</p>
              <DiffTable :html="preview.diff" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || saving" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save') }}</button>
                <button type="button" class="btn" @click="preview = null">{{ t('Cancel') }}</button>
              </div>
              <LoginCard v-if="!boot.user" />
            </template>
            <ZEmpty v-else icon="circle-check" :title="t('Nothing to change automatically')" wm="blue" />
            <p v-for="n in preview.notes" :key="n" class="wi-hint small m-0">{{ n }}</p>
          </div>
        </div>

        <div v-if="report && look" class="card">
          <div class="card-body wi-health-top">
            <div class="wi-health-score wm-tint" :data-wm="look.wm">
              <span class="wi-health-n">{{ report.score }}</span>
              <span class="wi-health-word"><i :class="`ti ti-${look.icon}`" aria-hidden="true"></i>{{ t(look.word) }}</span>
            </div>
            <div class="wi-health-meta">
              <a v-if="targetWiki" :href="pageUrl(targetWiki, report.title)" target="_blank" rel="noopener" class="wi-health-title">{{ report.title }}</a>
              <div class="wi-health-counts">
                <span v-for="sv in SEVS" :key="sv" class="badge" :class="SEVERITY[sv].badge"><i :class="`ti ti-${SEVERITY[sv].icon} me-1`"></i>{{ t(SEVERITY[sv].label) }}: {{ countBy(report, sv) }}</span>
              </div>
              <span v-if="report.exists" class="wi-hint small">{{ t('{n} bytes', { n: report.length }) }} · {{ t('{n} characters of text', { n: report.prose }) }}<template v-if="report.qid"> · {{ report.qid }}</template></span>
            </div>
            <router-link :to="`/tool/wikiedit?wiki=${encodeURIComponent(report.wiki)}&title=${encodeURIComponent(report.title)}`" class="btn ms-auto"><i class="ti ti-edit me-1"></i>{{ t('Open in WikiEdit') }}</router-link>
          </div>
        </div>

        <div v-if="report" class="wi-health-list">
          <FindingCard v-for="f in report.findings" :key="f.id" :finding="f" :busy="!!fixing" @fix="fix(f)" />
          <ZEmpty v-if="!report.findings.length" icon="heart" :title="t('No problems found')" wm="green" />
          <p v-for="n in report.notes" :key="n" class="wi-hint small m-0">{{ t(n) }}</p>
        </div>
        <ZEmpty v-else-if="!checking" icon="stethoscope" :title="t('Check a page')" wm="red" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-health-opts { margin-top: 1rem; }
.wi-health-opts summary { cursor: pointer; color: var(--z-fg-muted); font-size: .875rem; min-height: 40px; display: flex; align-items: center; }
.wi-health-top { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; }
.wi-health-score { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 6rem; height: 6rem; border-radius: 50%; flex: none; }
.wi-health-n { font-size: 2rem; font-weight: 700; line-height: 1; }
.wi-health-word { display: inline-flex; align-items: center; gap: .2rem; font-size: .85rem; font-weight: 600; }
.wi-health-meta { display: flex; flex-direction: column; gap: .35rem; min-width: 0; flex: 1 1 12rem; }
.wi-health-title { font-weight: 600; font-size: 1.05rem; overflow-wrap: anywhere; }
.wi-health-counts { display: flex; flex-wrap: wrap; gap: .35rem; }
.wi-health-list { display: flex; flex-direction: column; gap: .75rem; }
@media (prefers-reduced-motion: reduce) { .wi-spin { animation: none; } }
</style>
