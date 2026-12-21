<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { ItemTerms } from '@/components/labels/terms';
import type { ItemCheck } from '@/components/sitelinks/types';

const props = defineProps<{ wiki: string; title: string; exists: boolean; lang: string; sourceLang: string }>();

interface Item { qid: string | null; label: string | null; description: string | null; sitelinks: { site: string; title: string; url: string | null }[] }

const busy = ref(false);
const error = ref('');
const item = ref<Item | null>(null);

const terms = ref<ItemTerms | null>(null);
const draft = reactive({ label: '', description: '' });
const termBusy = ref(false);
const termError = ref('');
const termSaved = ref('');

const check = ref<ItemCheck | null>(null);
const checkBusy = ref(false);
const checkError = ref('');

async function load() {
  if (!props.exists || !props.title) { item.value = null; return; }
  busy.value = true;
  error.value = '';
  try {
    item.value = await post<Item>('/api/wikiedit/item', { wiki: props.wiki, title: props.title });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
watch(() => [props.wiki, props.title, props.exists], () => { item.value = null; terms.value = null; check.value = null; termSaved.value = ''; });

const qid = computed(() => item.value?.qid || '');
const langs = computed(() => [...new Set([props.lang, props.sourceLang, 'en'].filter(Boolean))]);
const changed = computed(() => !!terms.value && (draft.label.trim() !== (terms.value.labels[props.lang] || '') || draft.description.trim() !== (terms.value.descriptions[props.lang] || '')));

async function loadTerms() {
  if (!qid.value) return;
  termBusy.value = true;
  termError.value = '';
  termSaved.value = '';
  try {
    const r = await post<{ items: ItemTerms[] }>('/api/labels/load', { ids: [qid.value], languages: langs.value });
    const it = r.items[0] || null;
    terms.value = it;
    if (it) {
      draft.label = it.labels[props.lang] || it.suggest[props.lang] || props.title.replace(/\s*\([^)]*\)$/, '');
      draft.description = it.descriptions[props.lang] || '';
    }
  } catch (e) {
    termError.value = errText(e);
  } finally {
    termBusy.value = false;
  }
}

async function translateDescription() {
  const it = terms.value;
  const from = [props.sourceLang, 'en'].find((l) => l && l !== props.lang && it?.descriptions[l]);
  if (!it || !from) return;
  termBusy.value = true;
  termError.value = '';
  try {
    const r = await post<{ texts: string[] }>('/api/labels/translate', { from, to: props.lang, texts: [it.descriptions[from]] });
    if (r.texts[0]) draft.description = r.texts[0];
  } catch (e) {
    termError.value = errText(e);
  } finally {
    termBusy.value = false;
  }
}
const canTranslate = computed(() => !!terms.value && [props.sourceLang, 'en'].some((l) => l && l !== props.lang && terms.value!.descriptions[l]));

async function saveTerms() {
  const it = terms.value;
  if (!it || !changed.value || !boot.user) return;
  termBusy.value = true;
  termError.value = '';
  try {
    const body: Record<string, unknown> = { id: it.id, baserevid: it.revid };
    if (draft.label.trim() !== (it.labels[props.lang] || '')) body.labels = { [props.lang]: draft.label.trim() };
    if (draft.description.trim() !== (it.descriptions[props.lang] || '')) body.descriptions = { [props.lang]: draft.description.trim() };
    const r = await post<{ revid: number | null; nochange: boolean }>('/api/labels/save', body);
    termSaved.value = r.nochange ? t('No change needed') : t('Saved.');
    await loadTerms();
  } catch (e) {
    termError.value = errText(e);
  } finally {
    termBusy.value = false;
  }
}

async function runCheck() {
  if (!qid.value) return;
  checkBusy.value = true;
  checkError.value = '';
  try {
    check.value = await post<ItemCheck>('/api/sitelinks/check', { qid: qid.value, lang: props.lang });
  } catch (e) {
    checkError.value = errText(e);
  } finally {
    checkBusy.value = false;
  }
}
const problems = computed(() => check.value?.links.filter((l) => l.state !== 'ok') || []);
</script>

<template>
  <div class="we-panel">
    <p v-if="!exists" class="wi-hint">{{ t('The page is not saved yet, so it has no Wikidata item.') }}</p>
    <template v-else>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="load"><i class="ti ti-database me-1"></i>{{ busy ? t('Loading…') : item ? t('Read again') : t('Show the item') }}</button>
      </div>
      <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <template v-if="item">
        <template v-if="!item.qid">
          <p class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('This page is not connected to a Wikidata item.') }}</span></p>
          <div class="wi-actions">
            <router-link :to="{ path: '/tool/sitelinks', query: { wiki, title } }" class="btn btn-sm" target="_blank"><i class="ti ti-link-plus me-1"></i>{{ t('Connect to an item') }}</router-link>
          </div>
        </template>
        <template v-else>
          <p class="we-item">
            <a :href="`https://www.wikidata.org/wiki/${item.qid}`" target="_blank" rel="noopener"><strong>{{ item.qid }}</strong></a>
            <span v-if="item.label"> · {{ item.label }}</span>
            <span v-if="item.description" class="wi-hint d-block">{{ item.description }}</span>
          </p>
          <details class="we-details">
            <summary>{{ t('{n} sitelinks', { n: item.sitelinks.length }) }}</summary>
            <ul class="we-plain we-scroll">
              <li v-for="s in item.sitelinks" :key="s.site"><code class="we-code">{{ s.site }}</code> <a v-if="s.url" :href="s.url" target="_blank" rel="noopener">{{ s.title }}</a><span v-else>{{ s.title }}</span></li>
            </ul>
          </details>

          <div class="we-sub">
            <div class="wi-row"><strong class="wi-grow"><i class="ti ti-tag me-1"></i>{{ t('Label and description') }} ({{ lang }})</strong>
              <button type="button" class="btn btn-sm" :disabled="termBusy" @click="loadTerms">{{ terms ? t('Read again') : t('Check') }}</button>
            </div>
            <template v-if="terms">
              <p v-if="!terms.labels[lang] || !terms.descriptions[lang]" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ !terms.labels[lang] ? t('No label in this language.') : t('No description in this language.') }}</span></p>
              <input v-model="draft.label" class="form-control form-control-sm" maxlength="250" :placeholder="t('Label')" :aria-label="t('Label')" />
              <div class="wi-row">
                <input v-model="draft.description" class="form-control form-control-sm" maxlength="250" :placeholder="t('Description')" :aria-label="t('Description')" />
                <button v-if="canTranslate" type="button" class="btn btn-sm" :disabled="termBusy" :title="t('Translate')" @click="translateDescription"><i class="ti ti-language"></i></button>
              </div>
              <p class="wi-hint">{{ t('Saved to Wikidata right away, separately from the page.') }}</p>
              <div class="wi-actions">
                <button type="button" class="btn btn-sm btn-primary" :disabled="termBusy || !changed || !boot.user" @click="saveTerms"><i class="ti ti-device-floppy me-1"></i>{{ t('Save to Wikidata') }}</button>
                <span v-if="!boot.user" class="wi-hint">{{ t('Log in to save.') }}</span>
              </div>
              <p v-if="termSaved" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ termSaved }}</span></p>
            </template>
            <p v-if="termError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ termError }}</span></p>
          </div>

          <div class="we-sub">
            <div class="wi-row"><strong class="wi-grow"><i class="ti ti-link me-1"></i>{{ t('Sitelink check') }}</strong>
              <button type="button" class="btn btn-sm" :disabled="checkBusy" @click="runCheck">{{ checkBusy ? t('Working…') : t('Check') }}</button>
            </div>
            <template v-if="check">
              <p v-if="!problems.length" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('All sitelinks are fine.') }}</span></p>
              <ul v-else class="we-plain we-scroll">
                <li v-for="l in problems" :key="l.site"><code class="we-code">{{ l.site }}</code> {{ l.title }} <span class="badge bg-orange-lt">{{ l.state }}</span><span v-if="l.target" class="wi-hint"> → {{ l.target }}</span></li>
              </ul>
            </template>
            <p v-if="checkError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ checkError }}</span></p>
          </div>

          <div class="wi-actions">
            <router-link :to="{ path: '/tool/labels', query: { ids: item.qid } }" class="btn btn-sm" target="_blank"><i class="ti ti-tag me-1"></i>{{ t('Labels') }}</router-link>
            <router-link :to="{ path: '/tool/sitelinks', query: { qid: item.qid } }" class="btn btn-sm" target="_blank"><i class="ti ti-link me-1"></i>{{ t('Sitelink manager') }}</router-link>
            <router-link :to="{ path: '/tool/wdmerge', query: { ids: item.qid } }" class="btn btn-sm" target="_blank"><i class="ti ti-git-merge me-1"></i>{{ t('Merge items') }}</router-link>
            <router-link :to="{ path: '/tool/batchstatements', query: { ids: item.qid } }" class="btn btn-sm" target="_blank"><i class="ti ti-list-details me-1"></i>{{ t('Batch statements') }}</router-link>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>
