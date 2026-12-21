<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import MdStatus from './MdStatus.vue';
import { fileUrl, useWikiStore } from './shared';

interface Candidate { file: string; source: string; thumb: string | null; url: string | null; width: number; height: number }
interface Card { title: string; qid: string | null; lastrevid?: number; candidates: Candidate[]; chosen: string; plan: Plan | null; state: '' | 'busy' | 'done' | 'failed'; message: string }
interface Plan { mode: 'param' | 'editor'; title: string; revid: number | null; text: string; param: string | null; file: string; diff: string }
interface Result { pages?: Card[]; proposals?: Card[]; withImage?: string[]; hasImage?: string[]; missing: string[]; noItem: string[]; noCandidates: string[] }

const mode = ref<'pages' | 'p18'>('pages');
const listText = ref('');
const params = useWikiStore<string>(target, 'wi-media-imgparams', '');
const cards = ref<Card[]>([]);
const skipped = reactive({ withImage: 0, noItem: 0, missing: 0, noCandidates: 0 });
const error = ref('');
const busy = ref(false);
const ran = ref(false);

const titles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.trim()).filter(Boolean))]);
watch([target, mode], () => { cards.value = []; ran.value = false; });

const SOURCE: Record<string, string> = { P18: 'Image', P154: 'Logo', P41: 'Flag', P94: 'Coat of arms', P242: 'Map', P1766: 'Place name sign', P2716: 'Collage', P3451: 'Nighttime view', category: 'Commons category', lead: 'Lead image' };

function addTitles(list: string[], replace = false) {
  const now = replace ? [] : titles.value;
  listText.value = [...new Set([...now, ...list])].join('\n');
}

async function run() {
  if (!target.value || !titles.value.length || busy.value) return;
  busy.value = true;
  error.value = '';
  cards.value = [];
  try {
    const out: Card[] = [];
    Object.assign(skipped, { withImage: 0, noItem: 0, missing: 0, noCandidates: 0 });
    for (let n = 0; n < titles.value.length; n += 100) {
      const r = await post<Result>('/api/media/find', { wiki: target.value, titles: titles.value.slice(n, n + 100), mode: mode.value });
      for (const c of r.pages || r.proposals || []) out.push({ ...c, chosen: '', plan: null, state: '', message: '' });
      skipped.withImage += (r.withImage || r.hasImage || []).length;
      skipped.noItem += r.noItem.length;
      skipped.missing += r.missing.length;
      skipped.noCandidates += r.noCandidates.length;
    }
    cards.value = out;
    ran.value = true;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function choose(c: Card, file: string) {
  c.chosen = file;
  c.plan = null;
  c.message = '';
  c.state = '';
  if (mode.value === 'p18') return;
  c.state = 'busy';
  try {
    c.plan = await post<Plan>('/api/media/find/plan', { wiki: target.value, title: c.title, file, params: params.value.split(',').map((x) => x.trim()).filter(Boolean) });
    c.state = '';
  } catch (e) {
    c.state = 'failed';
    c.message = errText(e);
  }
}

async function save(c: Card) {
  if (!c.chosen) return;
  c.state = 'busy';
  try {
    if (mode.value === 'p18') {
      await post('/api/media/find/claim', { qid: c.qid, property: 'P18', file: c.chosen, baseRevid: c.lastrevid, lang: targetWiki.value?.lang });
    } else {
      if (!c.plan || c.plan.mode !== 'param') return;
      await post('/api/media/find/save', { wiki: target.value, title: c.plan.title, text: c.plan.text, baseRevid: c.plan.revid, file: c.chosen });
    }
    c.state = 'done';
  } catch (e) {
    c.state = 'failed';
    c.message = errText(e);
  }
}

const editorLink = (c: Card) => `/tool/wikiedit?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(c.title)}`;
const snippet = (file: string) => `[[File:${file}|thumb]]`;
const copy = (s: string) => navigator.clipboard?.writeText(s).catch(() => undefined);
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-4 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-list me-2"></i>{{ t('Pages') }}</h3></div>
        <div class="card-body">
          <div class="btn-group w-100 mb-3" role="group">
            <button type="button" class="btn" :class="mode === 'pages' ? 'btn-primary' : 'btn-outline-secondary'" :aria-pressed="mode === 'pages'" @click="mode = 'pages'"><i class="ti ti-article me-1"></i>{{ t('Articles') }}</button>
            <button type="button" class="btn" :class="mode === 'p18' ? 'btn-primary' : 'btn-outline-secondary'" :aria-pressed="mode === 'p18'" @click="mode = 'p18'"><i class="ti ti-database me-1"></i>{{ t('Wikidata items') }}</button>
          </div>
          <p class="wi-hint mb-3">{{ mode === 'pages' ? t('Finds pictures for articles that have none, from their Wikidata item and Commons category.') : t('Finds a picture (P18) for the Wikidata items of these pages.') }}</p>
          <PageListPicker v-if="target" :wiki="target" @add="addTitles" @replace="(l) => addTitles(l, true)" />
          <ZField :label="t('Titles')" for-id="mdf-list" :help="t('One per line.')"><textarea id="mdf-list" v-model="listText" class="form-control" rows="6"></textarea></ZField>
          <ZField v-if="mode === 'pages'" :label="t('Image fields')" for-id="mdf-params" :help="t('Infobox fields that take an image, separated by commas. Empty uses common names.')"><input id="mdf-params" v-model="params" class="form-control" autocomplete="off" /></ZField>
          <div class="wi-actions"><button type="button" class="btn btn-primary" :disabled="!target || !titles.length || busy" @click="run"><i class="ti ti-photo-search me-1"></i>{{ busy ? t('Searching…') : t('Find images for {n} pages', { n: titles.length }) }}</button></div>
        </div>
      </div>
    </div>
    <div class="col-xl-8 wi-col">
      <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div v-if="ran" class="wi-row">
        <MdStatus kind="ok" :text="t('{n} with ideas', { n: cards.length })" />
        <MdStatus v-if="skipped.withImage" kind="wait" :text="t('{n} already have an image', { n: skipped.withImage })" />
        <MdStatus v-if="skipped.noItem" kind="warn" :text="t('{n} without a Wikidata item', { n: skipped.noItem })" />
        <MdStatus v-if="skipped.noCandidates" kind="info" :text="t('{n} without ideas', { n: skipped.noCandidates })" />
        <MdStatus v-if="skipped.missing" kind="bad" :text="t('{n} missing', { n: skipped.missing })" />
      </div>
      <ZEmpty v-if="!cards.length" icon="photo-search" :title="ran ? t('No images found') : t('Find images for articles')" :text="ran ? '' : t('Add pages on the left.')" />
      <div v-for="c in cards" :key="c.title" class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><a v-if="targetWiki" :href="pageUrl(targetWiki, c.title)" target="_blank" rel="noopener">{{ c.title }}</a></h3>
          <a v-if="c.qid" :href="`https://www.wikidata.org/wiki/${c.qid}`" target="_blank" rel="noopener" class="badge bg-blue-lt">{{ c.qid }}</a>
          <MdStatus v-if="c.state === 'done'" kind="ok" :text="t('Saved')" />
        </div>
        <div class="card-body">
          <div class="md-cands" role="radiogroup" :aria-label="t('Pick an image')">
            <button v-for="x in c.candidates" :key="x.file" type="button" class="md-cand" :class="{ 'is-on': c.chosen === x.file }" role="radio" :aria-checked="c.chosen === x.file" :disabled="c.state === 'done'" @click="choose(c, x.file)">
              <img v-if="x.thumb" :src="x.thumb" :alt="x.file" loading="lazy" />
              <span class="md-cand-name">{{ x.file }}</span>
              <span class="badge bg-secondary-lt">{{ t(SOURCE[x.source] || x.source) }}</span>
            </button>
          </div>
          <template v-if="c.chosen && c.state !== 'done'">
            <p class="wi-hint mt-2"><a :href="fileUrl('https://commons.wikimedia.org', 'File', c.chosen)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ c.chosen }}</a></p>
            <MdStatus v-if="c.state === 'busy'" kind="busy" :text="t('Working…')" />
            <MdStatus v-if="c.state === 'failed'" kind="bad" :text="c.message" />
            <template v-if="mode === 'pages' && c.plan">
              <template v-if="c.plan.mode === 'param'">
                <p class="wi-hint mb-2">{{ t('Fills the “{p}” field.', { p: c.plan.param || '' }) }}</p>
                <DiffTable :html="c.plan.diff" />
                <div class="wi-actions"><button type="button" class="btn btn-primary" :disabled="!boot.user" @click="save(c)"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
              </template>
              <div v-else class="mt-2">
                <MdStatus kind="info" :text="t('No empty image field; add it in the editor.')" />
                <div class="wi-actions">
                  <button type="button" class="btn btn-outline-secondary" @click="copy(snippet(c.chosen))"><i class="ti ti-copy me-1"></i>{{ t('Copy the code') }}</button>
                  <RouterLink :to="editorLink(c)" class="btn btn-primary"><i class="ti ti-edit me-1"></i>{{ t('Open in WikiEdit') }}</RouterLink>
                </div>
              </div>
            </template>
            <div v-if="mode === 'p18' && c.state !== 'busy'" class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user" @click="save(c)"><i class="ti ti-database-plus me-1"></i>{{ t('Add to Wikidata') }}</button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.md-cands { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: .6rem; }
.md-cand { all: unset; box-sizing: border-box; display: flex; flex-direction: column; gap: .35rem; padding: .5rem; border: 1px solid var(--z-border); border-radius: .6rem; cursor: pointer; background: var(--z-surface); min-width: 0; }
.md-cand:hover { background: var(--z-hover); }
.md-cand:focus-visible { outline: 2px solid var(--z-brand); outline-offset: 2px; }
.md-cand.is-on { border-color: var(--z-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--z-brand) 35%, transparent); }
.md-cand img { width: 100%; height: 7rem; object-fit: contain; background: var(--z-hover); border-radius: .4rem; }
.md-cand-name { font-size: .8125rem; overflow-wrap: anywhere; line-height: 1.4; }
.md-cand .badge { align-self: flex-start; }
</style>
