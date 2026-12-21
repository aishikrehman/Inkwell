<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { usePrefill } from '@/lib/prefill';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import TypoRules from '@/components/typos/TypoRules.vue';
import TypoHits from '@/components/typos/TypoHits.vue';
import SpellingGroups from '@/components/typos/SpellingGroups.vue';
import LocalizeRules from '@/components/typos/LocalizeRules.vue';
import type { Check, Hit, ListSource, LocalRule, Group, PerWiki } from '@/components/typos/types';

interface Preview { text: string; typos: number; spelling: number; localized: number; skipped: number; diff: string; summary: string }
interface Saved { title: string; revid: number | null; nochange: boolean; typos?: number; spelling?: number; localized?: number }
interface Settings { note: string; nukta: boolean; aggressive: boolean; localizeOn: boolean }

const KEY = 'wi-settings:typos';
const s = reactive<Settings>({ note: '', nukta: true, aggressive: false, localizeOn: true, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const WKEY = 'wi-typos-wiki';
const perWiki = reactive<Record<string, PerWiki>>(readStore<Record<string, PerWiki>>(WKEY, {}));
watch(perWiki, (v) => writeStore(WKEY, v), { deep: true });
const mine = computed<PerWiki>(() => {
  const w = target.value || '-';
  if (!perWiki[w]) perWiki[w] = { lists: [], rules: '', ignore: [], localize: [] };
  return perWiki[w];
});

const pre = usePrefill();
const title = ref(pre.title);
const queue = ref<string[]>([]);
const checking = ref(false);
const check = ref<Check | null>(null);
const hits = ref<(Hit & { on: boolean })[]>([]);
const picks = reactive<Record<string, string>>({});
const localOn = reactive<Record<string, boolean>>({});
const error = ref('');
const preview = ref<Preview | null>(null);
const previewing = ref(false);
const saving = ref(false);
const saved = ref<Saved | null>(null);

watch(target, () => { check.value = null; hits.value = []; preview.value = null; saved.value = null; error.value = ''; });

const isBn = computed(() => targetWiki.value?.lang === 'bn');

function lists(): ListSource[] {
  return mine.value.lists.length ? mine.value.lists : [{ wiki: target.value, page: null }];
}

async function runCheck() {
  const tt = title.value.trim();
  if (!tt || !target.value) return;
  checking.value = true;
  error.value = '';
  check.value = null;
  preview.value = null;
  saved.value = null;
  try {
    const r = await post<Check>('/api/typos/check', {
      wiki: target.value, title: tt, lists: lists(), rules: mine.value.rules, ignore: mine.value.ignore,
      fold: { nukta: s.nukta, aggressive: s.aggressive }, localize: s.localizeOn || isBn.value ? 'all' : 'none',
    });
    check.value = r;
    hits.value = r.hits.map((h) => ({ ...h, on: true }));
    for (const k of Object.keys(picks)) delete picks[k];
    for (const k of Object.keys(localOn)) delete localOn[k];
    const kept = mine.value.localize;
    for (const rule of r.localize?.rules || []) localOn[rule.id] = rule.count > 0 && (kept.length ? kept.includes(rule.id) : true);
  } catch (e) {
    error.value = errText(e);
  } finally {
    checking.value = false;
  }
}

watch(localOn, (v) => {
  if (!check.value?.localize) return;
  mine.value.localize = Object.keys(v).filter((k) => v[k]);
});

const chosenHits = computed(() => hits.value.filter((h) => h.on));
const chosenGroups = computed(() => (check.value?.groups || []).filter((g) => picks[g.key]));
const chosenLocal = computed(() => (check.value?.localize?.rules || []).filter((r) => localOn[r.id] && r.count > 0));
const total = computed(() => chosenHits.value.length + chosenGroups.value.length + chosenLocal.value.length);

function plan() {
  return {
    typos: chosenHits.value.map((h) => ({ start: h.start, end: h.end, from: h.from, to: h.to })),
    spelling: chosenGroups.value.map((g: Group) => ({ forms: g.forms.map((f) => f.text), to: picks[g.key] })),
    localize: chosenLocal.value.map((r: LocalRule) => r.id),
  };
}

watch(() => [chosenHits.value.length, JSON.stringify(picks), JSON.stringify(localOn)], () => { preview.value = null; });

async function showChanges() {
  const c = check.value;
  if (!c || !total.value) return;
  previewing.value = true;
  error.value = '';
  try {
    preview.value = await post<Preview>('/api/typos/preview', { wiki: target.value, title: c.title, text: c.text, plan: plan() });
  } catch (e) {
    error.value = errText(e);
  } finally {
    previewing.value = false;
  }
}

async function save() {
  const c = check.value;
  if (!c?.title || !preview.value || !boot.user) return;
  saving.value = true;
  error.value = '';
  try {
    saved.value = await post<Saved>('/api/typos/save', { wiki: target.value, title: c.title, baseRevid: c.revid, plan: plan(), note: s.note });
    preview.value = null;
    check.value = null;
    hits.value = [];
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function ignore(h: Hit) {
  const k = `${h.from}\u0000${h.to}`;
  if (!mine.value.ignore.includes(k)) mine.value.ignore = [...mine.value.ignore, k].slice(-2000);
  hits.value = hits.value.filter((x) => !(x.from === h.from && x.to === h.to));
}

function addQueue(list: string[]) {
  queue.value = [...new Set([...queue.value, ...list])];
  if (!title.value.trim() && queue.value.length) next();
}
function next() {
  const n = queue.value.shift();
  if (n) { title.value = n; void runCheck(); }
}

const listInfo = ref<{ page: string | null; rules: number } | null>(null);
watch(target, async (w) => {
  listInfo.value = null;
  if (!w) return;
  try {
    const r = await get<{ page: string | null; rules: number }>(`/api/typos/list?wiki=${encodeURIComponent(w)}`);
    if (target.value === w) listInfo.value = r;
  } catch {
    listInfo.value = { page: null, rules: 0 };
  }
}, { immediate: true });

if (pre.title) void runCheck();
</script>

<template>
  <div class="wi-tool wi-typos">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-1"></i>{{ t('Page') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page title')">
              <input v-model="title" class="form-control" @keydown.enter.prevent="runCheck" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!title.trim() || !targetWiki || checking" @click="runCheck"><i class="ti ti-spell-check me-1"></i>{{ checking ? t('Checking…') : t('Check spelling') }}</button>
            </div>
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <details class="wi-typos-queue">
              <summary>{{ t('Queue of pages') }} <span v-if="queue.length" class="badge bg-blue-lt">{{ queue.length }}</span></summary>
              <PageListPicker v-if="targetWiki" :wiki="targetWiki.dbname" @add="addQueue" @replace="(l) => { queue = []; addQueue(l); }" />
              <ol v-if="queue.length" class="wi-typos-qlist">
                <li v-for="q in queue.slice(0, 50)" :key="q">{{ q }}</li>
              </ol>
            </details>
          </div>
        </div>

        <TypoRules
          v-if="targetWiki"
          v-model:lists="mine.lists"
          v-model:rules="mine.rules"
          v-model:nukta="s.nukta"
          v-model:aggressive="s.aggressive"
          v-model:localize-on="s.localizeOn"
          :wiki="targetWiki.dbname"
          :is-bn="isBn"
          :default-list="listInfo"
          :status="check?.lists || []"
          :ignored="mine.ignore.length"
          @clear-ignored="mine.ignore = []"
        />

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-message me-1"></i>{{ t('Edit summary note') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Note')" :help="t('Optional, added after the summary.')">
              <input v-model="s.note" class="form-control" maxlength="200" />
            </ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div v-if="saved" class="alert alert-success wi-alert">
          <i class="ti ti-circle-check"></i>
          <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }} <a v-if="targetWiki" :href="pageUrl(targetWiki, saved.title)" target="_blank" rel="noopener">{{ saved.title }}</a></span>
          <a v-if="saved.revid && targetWiki && !saved.nochange" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
          <button v-if="queue.length" type="button" class="btn btn-sm btn-primary" @click="next"><i class="ti ti-player-track-next me-1"></i>{{ t('Next page') }}</button>
        </div>

        <template v-if="check">
          <div class="wi-typos-head">
            <h2 class="wi-typos-title"><a v-if="targetWiki && check.title" :href="pageUrl(targetWiki, check.title)" target="_blank" rel="noopener">{{ check.title }}</a></h2>
            <span class="badge" :class="total ? 'bg-blue-lt' : 'bg-green-lt'"><i class="ti me-1" :class="total ? 'ti-pencil' : 'ti-circle-check'"></i>{{ total ? t('{n} changes chosen', { n: total }) : t('Nothing chosen') }}</span>
            <button v-if="queue.length" type="button" class="btn btn-sm" @click="next"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
          </div>

          <TypoHits :hits="hits" @ignore="ignore" />
          <SpellingGroups :groups="check.groups" :picks="picks" />
          <LocalizeRules v-if="check.localize" :rules="check.localize.rules" :on="localOn" />

          <div class="wi-actions wi-typos-go">
            <button type="button" class="btn btn-primary" :disabled="!total || previewing" @click="showChanges"><i class="ti ti-arrows-diff me-1"></i>{{ previewing ? t('Loading…') : t('Show changes ({n})', { n: total }) }}</button>
          </div>
        </template>

        <div v-if="preview" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-diff me-1"></i>{{ t('Changes') }}</h3></div>
          <div class="card-body">
            <p class="wi-hint">{{ preview.summary }}</p>
            <p v-if="preview.skipped" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('{n} fixes overlap and were left out.', { n: preview.skipped }) }}</span></p>
            <DiffTable v-if="preview.diff" :html="preview.diff" />
            <p v-else class="wi-hint">{{ t('No change needed') }}</p>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user || saving || !preview.diff" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save') }}</button>
            </div>
            <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
          </div>
        </div>

        <div v-if="!check && !saved" class="card">
          <div class="card-body">
            <p class="wi-hint"><i class="ti ti-info-circle me-1"></i>{{ t('Check a page, pick the fixes you agree with, then save once.') }}</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-typos-queue { margin-top: 1rem; }
.wi-typos-queue summary { cursor: pointer; min-height: 40px; display: flex; align-items: center; gap: 0.5rem; }
.wi-typos-qlist { max-height: 12rem; overflow: auto; margin: 0.5rem 0 0; padding-left: 1.5rem; overflow-wrap: anywhere; }
.wi-typos-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin-bottom: 1rem; }
.wi-typos-title { font-size: 1.15rem; margin: 0; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.wi-typos-go { margin-bottom: 1rem; }
</style>
