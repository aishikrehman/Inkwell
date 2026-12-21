<script setup lang="ts">
import { computed, ref } from 'vue';
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';
import { lines } from '@/lib/store';
import { target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import BatchBar from './BatchBar.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import CatLookup from './CatLookup.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import PlanReview from './PlanReview.vue';
import SettingsPanel from './SettingsPanel.vue';
import { belowList, siteBelow, buildPlan, catPrefix, useBatch, useBelow, useNamespaces, useSettings, type BaseSettings, type CatOp, type PlanItem, type Tidy } from './shared';

type Action = 'add' | 'move' | 'remove' | 'tidy';
interface BulkSettings extends BaseSettings { action: Action; from: string; to: string; sortkey: string; removeDone: boolean; sort: boolean; keepInPlace: boolean; removeRed: boolean; minor: boolean }
interface Item { title: string; on: boolean }

const settings = useSettings<BulkSettings>('bulk', { action: 'add', from: '', to: '', sortkey: '', removeDone: true, sort: true, keepInPlace: false, removeRed: false, minor: true, delay: 5, confirmOver: 20, note: '' });
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));
const batch = useBatch();
const belowText = useBelow(targetWiki);
const plan = ref<PlanItem[]>([]);
const confirm = ref<InstanceType<typeof ConfirmDialog> | null>(null);

const items = ref<Item[]>([]);
const filter = ref('');
const paste = ref('');
const step = computed(() => (plan.value.length ? 4 : batch.state.running ? 3 : items.value.length ? 2 : 1));

const shown = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return q ? items.value.filter((i) => i.title.toLowerCase().includes(q)) : items.value;
});
const chosen = computed(() => items.value.filter((i) => i.on));
const ready = computed(() => (s.action === 'tidy' ? s.sort || s.removeRed : s.action === 'add' ? !!s.to.trim() : s.action === 'move' ? !!s.from.trim() && !!s.to.trim() : !!s.from.trim()));
const canRun = computed(() => !batch.state.running && !!targetWiki.value && chosen.value.length > 0 && ready.value);

function addTitles(list: string[]) {
  const have = new Set(items.value.map((i) => i.title));
  for (const title of list) if (!have.has(title)) { items.value.push({ title, on: true }); have.add(title); }
}
function addPasted() {
  addTitles(lines(paste.value));
  paste.value = '';
}
function setAll(on: boolean | null) {
  for (const i of shown.value) i.on = on === null ? !i.on : on;
}

function planned(): { ops: CatOp[]; tidy: Tidy | null } {
  if (s.action === 'add') return { ops: [{ op: 'add', name: s.to, sortkey: s.sortkey.trim() || null }], tidy: null };
  if (s.action === 'move') return { ops: [{ op: 'rename', from: s.from, to: s.to }], tidy: null };
  if (s.action === 'remove') return { ops: [{ op: 'remove', name: s.from }], tidy: null };
  const tidy: Tidy = {};
  if (s.sort) { tidy.sort = true; tidy.keepInPlace = s.keepInPlace; tidy.below = belowList(belowText.value, targetWiki.value?.dbname); }
  if (s.removeRed) tidy.removeRed = true;
  return { ops: [], tidy };
}

async function review() {
  const wiki = targetWiki.value;
  if (!canRun.value || !wiki) return;
  const todo = chosen.value.map((i) => i.title);
  if (s.confirmOver && todo.length > s.confirmOver && !(await confirm.value!.ask(t('{n} pages will be read to prepare the edits. Continue?', { n: todo.length }), t('Many pages')))) return;
  plan.value = [];
  const { ops, tidy } = planned();
  await buildPlan(wiki, todo, ops, tidy, batch, prefix.value, (i) => plan.value.push(i));
  if (s.removeDone) {
    const done = new Set(plan.value.map((i) => i.title));
    items.value = items.value.filter((i) => !i.on || done.has(i.title));
  }
}
</script>

<template>
  <div class="wi-cat-bulk">
    <p class="wi-lead">{{ t('Move, copy or remove a category on many pages at once.') }}</p>

    <ZSteps :step="step" class="wi-cat-steps" />
    <h3 class="wi-cat-h">{{ t('Pages') }}</h3>
    <PageListPicker :wiki="target" @add="addTitles" />
    <ZField :label="t('Or paste titles')">
      <textarea v-model="paste" class="form-control" rows="3" spellcheck="false"></textarea>
    </ZField>
    <div class="wi-actions">
      <button type="button" class="btn" :disabled="!paste.trim()" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add to the list') }}</button>
      <button type="button" class="btn btn-ghost-danger" :disabled="!items.length || batch.state.running" @click="items = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
    </div>

    <ZField v-if="items.length">
      <template #label>{{ t('Selected') }}: {{ chosen.length }} / {{ items.length }}</template>
      <div class="wi-actions">
        <input v-model="filter" type="search" class="form-control wi-cat-filter" :placeholder="t('Filter')" :aria-label="t('Filter')" />
        <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
        <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
        <button type="button" class="btn btn-sm" @click="setAll(null)">{{ t('Invert') }}</button>
      </div>
      <div class="wi-cat-pick">
        <label v-for="i in shown" :key="i.title" class="form-check"><input v-model="i.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ i.title }}</span></label>
      </div>
    </ZField>

    <h3 class="wi-cat-h">{{ t('What to do') }}</h3>
    <ZField :label="t('Action')" :disabled="batch.state.running">
      <label class="form-check"><input v-model="s.action" class="form-check-input" type="radio" name="wi-cat-action" value="add" /><span class="form-check-label">{{ t('Copy to (add) a category') }}</span></label>
      <label class="form-check"><input v-model="s.action" class="form-check-input" type="radio" name="wi-cat-action" value="move" /><span class="form-check-label">{{ t('Move from one category to another') }}</span></label>
      <label class="form-check"><input v-model="s.action" class="form-check-input" type="radio" name="wi-cat-action" value="remove" /><span class="form-check-label">{{ t('Remove from a category') }}</span></label>
      <label class="form-check"><input v-model="s.action" class="form-check-input" type="radio" name="wi-cat-action" value="tidy" /><span class="form-check-label">{{ t('Tidy up categories') }}</span></label>
    </ZField>
    <div v-if="s.action === 'tidy'" class="wi-cat-sub">
      <label class="form-check"><input v-model="s.sort" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sort categories') }}</span></label>
      <div v-if="s.sort" class="wi-cat-sub">
        <label class="form-check"><input v-model="s.keepInPlace" class="form-check-input" type="radio" :value="false" name="wi-cat-bulk-sortmode" /><span class="form-check-label">{{ t('Gather them in one block (after DEFAULTSORT, above stub templates)') }}</span></label>
        <label class="form-check"><input v-model="s.keepInPlace" class="form-check-input" type="radio" :value="true" name="wi-cat-bulk-sortmode" /><span class="form-check-label">{{ t('Keep each category where it is in the text') }}</span></label>
      </div>
      <label class="form-check"><input v-model="s.removeRed" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove red-linked categories') }} <span class="wi-hint">{{ t('(only ones written in the page’s own text)') }}</span></span></label>
    </div>
    <div class="wi-grid-2">
      <ZField v-if="s.action === 'move' || s.action === 'remove'" :label="t('From category')">
        <CatLookup v-model="s.from" :wiki="target" :disabled="batch.state.running" />
      </ZField>
      <ZField v-if="s.action === 'add' || s.action === 'move'" :label="t('To category')">
        <CatLookup v-model="s.to" :wiki="target" :disabled="batch.state.running" />
      </ZField>
      <ZField v-if="s.action === 'add'">
        <template #label>{{ t('Sort key') }} <span class="wi-hint">{{ t('(optional)') }}</span></template>
        <input v-model="s.sortkey" class="form-control" :disabled="batch.state.running" />
      </ZField>
    </div>

    <SettingsPanel :handle="settings" name="bulk">
      <label class="form-check"><input v-model="s.removeDone" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove finished pages from the list') }}</span></label>
      <label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Minor edit') }}</span></label>
      <ZField :label="t('Templates that stay below categories')" :help="t('For this wiki; comma or one per line. Templates whose name ends in -stub always stay below.')">
        <textarea v-model="belowText" class="form-control" rows="2" spellcheck="false"></textarea>
        <p v-if="siteBelow(targetWiki?.dbname).length" class="wi-hint mt-1 mb-0">{{ t('Also from MediaWiki:{site}.json: {names}', { names: siteBelow(targetWiki?.dbname).join(', ') }) }}</p>
      </ZField>
    </SettingsPanel>

    <div class="wi-actions">
      <button type="button" class="btn btn-primary" :disabled="!canRun" @click="review"><i class="ti ti-list-check me-1"></i>{{ t('Review the edits for {n} pages', { n: chosen.length }) }}</button>
    </div>
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
    <LoginCard v-else-if="!boot.user" :what="t('Log in to save changes.')" />
    <BatchBar :batch="batch" />
    <PlanReview :items="plan" :wiki="targetWiki" tab="bulk" kind="catbulk" :delay="s.delay" :note="s.note" :minor="s.minor" @clear="plan = []" />
    <ConfirmDialog ref="confirm" />
  </div>
</template>

<style scoped>
.wi-cat-h { margin: 1.25rem 0 0.5rem; font-size: 1rem; font-weight: 650; }
.wi-cat-filter { flex: 1 1 10rem; min-width: 0; width: auto; }
.wi-cat-sub { margin: 0 0 0.5rem 1.75rem; }
.wi-cat-pick { max-height: 360px; overflow-y: auto; border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; }
</style>
