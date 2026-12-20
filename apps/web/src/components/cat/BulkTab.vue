<script setup lang="ts">
import { computed, ref } from 'vue';
import { boot } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines } from '@/lib/store';
import { target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import BatchBar from './BatchBar.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import CatLookup from './CatLookup.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import SettingsPanel from './SettingsPanel.vue';
import { applyOps, catLink, catPrefix, logIt, saveText, sleep, useBatch, useNamespaces, useSettings, type BaseSettings, type CatOp } from './shared';

type Action = 'add' | 'move' | 'remove';
interface BulkSettings extends BaseSettings { action: Action; from: string; to: string; sortkey: string; removeDone: boolean }
interface Item { title: string; on: boolean }

const settings = useSettings<BulkSettings>('bulk', { action: 'add', from: '', to: '', sortkey: '', removeDone: true, delay: 1, confirmOver: 20, note: '' });
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));
const batch = useBatch();
const confirm = ref<InstanceType<typeof ConfirmDialog> | null>(null);

const items = ref<Item[]>([]);
const filter = ref('');
const paste = ref('');
const step = computed(() => (batch.state.running ? 3 : items.value.length ? 2 : batch.state.total ? 4 : 1));

const shown = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return q ? items.value.filter((i) => i.title.toLowerCase().includes(q)) : items.value;
});
const chosen = computed(() => items.value.filter((i) => i.on));
const ready = computed(() => (s.action === 'add' ? !!s.to.trim() : s.action === 'move' ? !!s.from.trim() && !!s.to.trim() : !!s.from.trim()));
const canRun = computed(() => !batch.state.running && !!targetWiki.value && !!boot.user && chosen.value.length > 0 && ready.value);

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

function plan(): { ops: CatOp[]; detail: string } {
  const p = prefix.value;
  if (s.action === 'add') return { ops: [{ op: 'add', name: s.to, sortkey: s.sortkey.trim() || null }], detail: `+${catLink(p, s.to)}` };
  if (s.action === 'move') return { ops: [{ op: 'rename', from: s.from, to: s.to }], detail: `${catLink(p, s.from)} → ${catLink(p, s.to)}` };
  return { ops: [{ op: 'remove', name: s.from }], detail: `−${catLink(p, s.from)}` };
}

async function run() {
  const wiki = targetWiki.value;
  if (!canRun.value || !wiki) return;
  const todo = [...chosen.value];
  if (s.confirmOver && todo.length > s.confirmOver && !(await confirm.value!.ask(t('{n} pages will be edited. Continue?', { n: todo.length })))) return;
  const { ops, detail } = plan();
  batch.begin(todo.length);
  for (const item of todo) {
    if (!(await batch.gate())) break;
    batch.step(item.title);
    let done = false;
    try {
      const ap = await applyOps(wiki, item.title, ops);
      if (!ap.applied.length || ap.text === ap.oldText) {
        logIt({ type: 'info', tab: 'bulk', wiki, title: ap.title, message: t('No change needed') });
        batch.count('unchanged');
        done = true;
      } else {
        const r = await saveText(wiki, ap.title, ap.text, ap.revid, { kind: 'catbulk', detail, note: s.note });
        const add = ap.applied.flatMap((o) => (o.op === 'add' ? [o.name] : o.op === 'rename' ? [o.to] : []));
        const remove = ap.applied.flatMap((o) => (o.op === 'remove' ? [o.name] : o.op === 'rename' ? [o.from] : []));
        logIt({ type: r.nochange ? 'info' : 'success', tab: 'bulk', wiki, title: r.title || ap.title, message: r.nochange ? t('No change needed') : detail, revid: r.revid, add, remove });
        batch.count(r.nochange ? 'unchanged' : 'saved');
        done = true;
        await sleep(s.delay * 1000);
      }
    } catch (e) {
      logIt({ type: 'error', tab: 'bulk', wiki, title: item.title, message: errText(e) });
      batch.count('error');
    }
    batch.advance();
    if (done && s.removeDone) items.value = items.value.filter((i) => i !== item);
  }
  batch.end();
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
    </ZField>
    <div class="wi-grid-2">
      <ZField v-if="s.action !== 'add'" :label="t('From category')">
        <CatLookup v-model="s.from" :wiki="target" :disabled="batch.state.running" />
      </ZField>
      <ZField v-if="s.action !== 'remove'" :label="t('To category')">
        <CatLookup v-model="s.to" :wiki="target" :disabled="batch.state.running" />
      </ZField>
      <ZField v-if="s.action === 'add'">
        <template #label>{{ t('Sort key') }} <span class="wi-hint">{{ t('(optional)') }}</span></template>
        <input v-model="s.sortkey" class="form-control" :disabled="batch.state.running" />
      </ZField>
    </div>

    <SettingsPanel :handle="settings" name="bulk">
      <label class="form-check"><input v-model="s.removeDone" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove finished pages from the list') }}</span></label>
    </SettingsPanel>

    <div class="wi-actions">
      <button type="button" class="btn btn-primary" :disabled="!canRun" @click="run"><i class="ti ti-player-play me-1"></i>{{ t('Run on {n} pages', { n: chosen.length }) }}</button>
    </div>
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
    <LoginCard v-else-if="!boot.user" :what="t('Log in to save changes.')" />
    <BatchBar :batch="batch" />
    <ConfirmDialog ref="confirm" />
  </div>
</template>

<style scoped>
.wi-cat-h { margin: 1.25rem 0 0.5rem; font-size: 1rem; font-weight: 650; }
.wi-cat-filter { flex: 1 1 10rem; min-width: 0; width: auto; }
.wi-cat-pick { max-height: 360px; overflow-y: auto; border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; }
</style>
