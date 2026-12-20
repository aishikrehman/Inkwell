<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { downloadText } from '@/lib/settings';
import ZField from '@/components/z/ZField.vue';
import { cleanSet, type FoundTag, type FoundTagSet, type TagSet } from './tags';

const props = defineProps<{ wiki: string; disabled?: boolean }>();
const set = defineModel<TagSet>({ required: true });

const finding = ref(false);
const found = ref<FoundTag[]>([]);
const foundMulti = ref<string | null>(null);
const pick = ref<Record<string, boolean>>({});
const error = ref('');
const note = ref('');
const pageTitle = ref('');
const loadingPage = ref(false);
const file = ref<HTMLInputElement | null>(null);

const aboveText = computed({
  get: () => set.value.above.join('\n'),
  set: (v: string) => { set.value.above = [...new Set(v.split('\n').map((x) => x.trim()).filter(Boolean))]; },
});
const usable = computed(() => found.value.filter((f) => f.name));
const missing = computed(() => found.value.filter((f) => !f.name));

watch(() => props.wiki, () => { found.value = []; foundMulti.value = null; error.value = ''; note.value = ''; });

function flash(text: string) {
  note.value = text;
  error.value = '';
  setTimeout(() => { if (note.value === text) note.value = ''; }, 4000);
}

async function find() {
  if (!props.wiki) return;
  finding.value = true;
  error.value = '';
  try {
    const r = await post<FoundTagSet>('/api/tagger/find', { wiki: props.wiki });
    found.value = r.tags;
    foundMulti.value = r.multiple;
    const have = new Set(set.value.tags.map((x) => x.name));
    pick.value = Object.fromEntries(r.tags.filter((f) => f.name).map((f) => [f.key, !set.value.tags.length || have.has(f.name!)]));
  } catch (e) {
    error.value = errText(e);
  } finally {
    finding.value = false;
  }
}

function useFound() {
  const keep = set.value.tags.filter((x) => !found.value.some((f) => f.key === x.key || f.name === x.name));
  const chosen = usable.value.filter((f) => pick.value[f.key]).map((f) => ({ key: f.key, label: f.label, name: f.name!, dated: f.dated, params: '' }));
  set.value = cleanSet({ ...set.value, tags: [...chosen, ...keep], multiple: set.value.multiple || foundMulti.value || '' });
  flash(t('{n} templates are in the tag set.', { n: set.value.tags.length }));
}

function addRow() {
  set.value.tags.push({ key: `tag${Date.now().toString(36)}`, label: '', name: '', dated: true, params: '' });
}
function removeRow(i: number) {
  set.value.tags.splice(i, 1);
}
function move(i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= set.value.tags.length) return;
  const list = set.value.tags;
  [list[i], list[j]] = [list[j], list[i]];
}

function exportJson() {
  downloadText(`tagset-${props.wiki || 'wiki'}.json`, JSON.stringify(cleanSet(set.value), null, 2), 'application/json');
}
async function importJson(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  try {
    const next = cleanSet(JSON.parse(await f.text()));
    if (!next.tags.length) throw new Error(t('The file has no tags.'));
    set.value = next;
    flash(t('{n} templates are in the tag set.', { n: next.tags.length }));
  } catch (e) {
    error.value = errText(e);
  }
}
async function loadPage() {
  const title = pageTitle.value.trim();
  if (!title || !props.wiki) return;
  loadingPage.value = true;
  error.value = '';
  try {
    const r = await post<{ set: TagSet }>('/api/tagger/load', { wiki: props.wiki, title });
    if (!r.set.tags.length) throw new Error(t('The page has no tags.'));
    set.value = cleanSet(r.set);
    flash(t('{n} templates are in the tag set.', { n: r.set.tags.length }));
  } catch (e) {
    error.value = errText(e);
  } finally {
    loadingPage.value = false;
  }
}
</script>

<template>
  <div class="wi-tagset">
    <p class="wi-hint">{{ t('Template names differ on every wiki. Find the local templates through Wikidata, or write your own set. The set is kept in this browser for each wiki.') }}</p>

    <div class="wi-actions">
      <button type="button" class="btn btn-primary" :disabled="!wiki || finding || disabled" @click="find"><i class="ti ti-world-search me-1"></i>{{ finding ? t('Searching…') : t('Find templates on this wiki') }}</button>
    </div>

    <div v-if="found.length" class="wi-tagset-found">
      <p class="wi-hint">{{ t('Found {n} of {total} templates.', { n: usable.length, total: found.length }) }} <template v-if="foundMulti">{{ t('Multiple issues template: {name}', { name: foundMulti }) }}</template></p>
      <div class="wi-tagset-pick">
        <label v-for="f in usable" :key="f.key" class="form-check"><input v-model="pick[f.key]" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t(f.label) }} · <code>{{ f.name }}</code></span></label>
      </div>
      <p v-if="missing.length" class="wi-hint">{{ t('Not on this wiki:') }} {{ missing.map((m) => m.en.replace(/^Template:/, '')).join(', ') }}</p>
      <div class="wi-actions">
        <button type="button" class="btn" :disabled="disabled" @click="useFound"><i class="ti ti-check me-1"></i>{{ t('Use the chosen templates') }}</button>
      </div>
    </div>

    <h4 class="wi-tagset-h">{{ t('Tags') }} <span class="badge bg-blue-lt">{{ set.tags.length }}</span></h4>
    <div class="table-responsive">
      <table class="table card-table table-vcenter wi-tagset-table">
        <thead><tr><th>{{ t('Label') }}</th><th>{{ t('Template') }}</th><th>{{ t('Dated') }}</th><th>{{ t('Extra parameters') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-for="(tag, i) in set.tags" :key="tag.key">
            <td><input v-model="tag.label" class="form-control form-control-sm" :aria-label="t('Label')" :disabled="disabled" /></td>
            <td><input v-model.trim="tag.name" class="form-control form-control-sm" :aria-label="t('Template')" :disabled="disabled" /></td>
            <td><input v-model="tag.dated" class="form-check-input" type="checkbox" :aria-label="t('Dated')" :disabled="disabled" /></td>
            <td><input v-model="tag.params" class="form-control form-control-sm" placeholder="reason=" :aria-label="t('Extra parameters')" :disabled="disabled" /></td>
            <td class="text-nowrap">
              <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Move up')" :disabled="disabled || i === 0" @click="move(i, -1)"><i class="ti ti-arrow-up"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-danger btn-icon" :aria-label="t('Remove')" :disabled="disabled" @click="removeRow(i)"><i class="ti ti-x"></i></button>
            </td>
          </tr>
          <tr v-if="!set.tags.length"><td colspan="5" class="wi-hint">{{ t('No tags yet.') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="addRow"><i class="ti ti-plus me-1"></i>{{ t('Add a tag') }}</button>
    </div>

    <div class="wi-grid-2">
      <ZField :label="t('Multiple issues template')" :help="t('Two or more tags are put inside it. Leave empty to never group.')">
        <input v-model.trim="set.multiple" class="form-control" :disabled="disabled" />
      </ZField>
      <ZField :label="t('Date parameter')" :help="t('Name of the date parameter in the tags.')">
        <input v-model.trim="set.dateParam" class="form-control" :disabled="disabled" />
      </ZField>
    </div>
    <ZField :label="t('Templates kept above the tags')" :help="t('One per line, for example short description and hatnote templates.')">
      <textarea v-model="aboveText" class="form-control" rows="2" spellcheck="false" :disabled="disabled"></textarea>
    </ZField>

    <h4 class="wi-tagset-h">{{ t('Share the set') }}</h4>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm" :disabled="!set.tags.length" @click="exportJson"><i class="ti ti-download me-1"></i>{{ t('Export JSON') }}</button>
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="file?.click()"><i class="ti ti-upload me-1"></i>{{ t('Import JSON') }}</button>
      <input ref="file" type="file" accept="application/json,.json" class="d-none" @change="importJson" />
    </div>
    <ZField :label="t('Load from a JSON page on the wiki')" :help="t('A page whose content is a tag set in JSON, like the exported file.')">
      <div class="wi-tagset-row">
        <input v-model.trim="pageTitle" class="form-control" :placeholder="t('Page title')" :disabled="disabled" @keydown.enter.prevent="loadPage" />
        <button type="button" class="btn" :disabled="!pageTitle || loadingPage || disabled" @click="loadPage"><i class="ti ti-file-download me-1"></i>{{ t('Load') }}</button>
      </div>
    </ZField>

    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <p v-else-if="note" class="wi-msg is-success"><i class="ti ti-check"></i><span>{{ note }}</span></p>
  </div>
</template>

<style scoped>
.wi-tagset-h { margin: 1.25rem 0 0.5rem; font-size: 0.95rem; font-weight: 650; }
.wi-tagset-pick { max-height: 260px; overflow-y: auto; border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; }
.wi-tagset-table td { min-width: 6rem; }
.wi-tagset-table td:nth-child(3) { min-width: 0; }
.wi-tagset-row { display: flex; gap: 0.5rem; }
.wi-tagset-row .form-control { flex: 1 1 auto; min-width: 0; }
</style>
