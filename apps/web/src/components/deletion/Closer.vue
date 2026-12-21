<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { pageUrl, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';
import ZModal from '@/components/z/ZModal.vue';
import { toast } from '@/components/z/toast';
import PlanView from './PlanView.vue';
import type { Config, Plan, SaveResult } from './types';

interface Item { title: string; page: string | null; since?: string }
const props = defineProps<{ wiki: string; config: Config }>();

const queues = computed(() => [
  ...(props.config.speedy?.category ? [{ id: 'speedy', label: 'Speedy deletion', icon: 'bolt' }] : []),
  ...(props.config.prod?.category ? [{ id: 'prod', label: 'Proposed deletion', icon: 'clock-hour-4' }] : []),
  ...props.config.venues.map((v) => ({ id: v.id, label: v.label, icon: 'messages' })),
]);
const queue = ref('');
const items = ref<Item[]>([]);
const current = ref<Item | null>(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const plan = ref<Plan | null>(null);
const result = ref<SaveResult | null>(null);
const f = reactive({ result: '', rationale: '', untag: false, note: '' });
const del = reactive({ open: false, reason: '', confirm: '', talk: true });
const isDiscussion = computed(() => queue.value !== 'speedy' && queue.value !== 'prod');
const venue = computed(() => props.config.venues.find((v) => v.id === queue.value) || null);
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');

watch(queues, (q) => { if (!q.some((x) => x.id === queue.value)) queue.value = q[0]?.id || ''; }, { immediate: true });
watch([queue, () => props.wiki], load, { immediate: true });

async function load() {
  items.value = [];
  current.value = null;
  plan.value = null;
  error.value = '';
  if (!queue.value) return;
  loading.value = true;
  try {
    items.value = (await get<{ items: Item[] }>(`/api/deletion/open?wiki=${encodeURIComponent(props.wiki)}&kind=${encodeURIComponent(queue.value)}`)).items;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function pick(it: Item) {
  current.value = it;
  plan.value = null;
  result.value = null;
  Object.assign(f, { result: '', rationale: '', untag: false, note: '' });
  Object.assign(del, { open: false, reason: '', confirm: '', talk: true });
}

const body = () => (isDiscussion.value
  ? { wiki: props.wiki, venue: queue.value, discussion: current.value!.title, page: current.value!.page || undefined, result: f.result, rationale: f.rationale, untag: f.untag, note: f.note }
  : { wiki: props.wiki, action: 'untag', page: current.value!.title, note: f.note });

async function preview() {
  if (!current.value) return;
  error.value = '';
  busy.value = true;
  try {
    plan.value = await post<Plan>('/api/deletion/close/plan', body());
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function save() {
  if (!plan.value) return;
  busy.value = true;
  error.value = '';
  try {
    result.value = await post<SaveResult>('/api/deletion/close/save', { ...body(), expect: plan.value.edits.map((e) => ({ title: e.title, revid: e.revid })) });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function doDelete() {
  const title = isDiscussion.value ? current.value?.page : current.value?.title;
  if (!title || busy.value) return;
  if (del.confirm.trim() !== title) { toast('error', t('Type the page title to confirm.')); return; }
  busy.value = true;
  try {
    await post('/api/deletion/delete', { wiki: props.wiki, title, reason: del.reason, confirm: del.confirm.trim(), talk: del.talk });
    del.open = false;
    toast('success', t('{title} was deleted.', { title }));
  } catch (e) {
    toast('error', errText(e));
  } finally {
    busy.value = false;
  }
}
const deleteTarget = computed(() => (isDiscussion.value ? current.value?.page : current.value?.title) || '');
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-5 wi-col">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title"><i class="ti ti-inbox me-1"></i>{{ t('Open requests') }} <span v-if="items.length" class="badge bg-blue-lt ms-1">{{ items.length }}</span></h3>
          <div class="card-actions"><button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="loading" @click="load"><i class="ti ti-refresh"></i><span class="visually-hidden">{{ t('Reload') }}</span></button></div>
        </div>
        <div class="card-body pb-0">
          <ZField :label="t('Queue')">
            <select v-model="queue" class="form-select"><option v-for="q in queues" :key="q.id" :value="q.id">{{ t(q.label) }}</option></select>
          </ZField>
        </div>
        <div v-if="loading" class="card-body text-secondary">{{ t('Loading…') }}</div>
        <div v-else-if="!items.length" class="card-body text-secondary"><i class="ti ti-mood-empty me-1"></i>{{ t('Nothing is waiting here.') }}</div>
        <ul v-else class="list-group list-group-flush wi-del-q">
          <li v-for="it in items" :key="it.title" class="list-group-item list-group-item-action" :class="{ active: current?.title === it.title }" role="button" tabindex="0" @click="pick(it)" @keydown.enter="pick(it)">
            <div class="fw-bold wi-del-t">{{ it.page || it.title }}</div>
            <div v-if="it.since" class="small text-secondary">{{ formatDate(it.since) }}</div>
            <div v-else-if="it.page" class="small text-secondary wi-del-t">{{ it.title }}</div>
          </li>
        </ul>
      </div>
    </div>

    <div class="col-12 col-xl-7 wi-col">
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-gavel me-1"></i>{{ t('Decide') }}</h3></div>
        <div v-if="!current" class="card-body text-secondary">{{ t('Pick a request from the list.') }}</div>
        <div v-else class="card-body">
          <p class="wi-del-links">
            <a :href="wikiUrl(current.title)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ current.title }}</a>
            <a v-if="current.page && current.page !== current.title" :href="wikiUrl(current.page)" target="_blank" rel="noopener"><i class="ti ti-file me-1"></i>{{ current.page }}</a>
          </p>
          <template v-if="isDiscussion">
            <div v-if="!venue?.closeTop" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('This venue has no closing template set.') }}</span></div>
            <template v-else>
              <ZField :label="t('Result')"><input v-model="f.result" class="form-control" maxlength="200" /></ZField>
              <ZField :label="t('Closing note')"><textarea v-model="f.rationale" class="form-control" rows="2" maxlength="2000"></textarea></ZField>
              <label class="form-check"><input v-model="f.untag" class="form-check-input" type="checkbox" :disabled="!current.page" /><span class="form-check-label">{{ t('Remove the tag from the page') }}</span></label>
            </template>
          </template>
          <p v-else class="small text-secondary">{{ t('Decline removes the tag; Delete deletes the page.') }}</p>
          <ZField :label="t('Edit summary note')"><input v-model="f.note" class="form-control" maxlength="200" /></ZField>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="busy || (isDiscussion && (!venue?.closeTop || !f.result.trim()))" @click="preview"><i class="ti ti-eye me-1"></i>{{ isDiscussion ? t('Preview close') : t('Preview decline') }}</button>
            <button type="button" class="btn btn-outline-danger" :disabled="busy || !boot.user || !deleteTarget" @click="del.open = true"><i class="ti ti-trash me-1"></i>{{ t('Delete page') }}</button>
          </div>
          <template v-if="plan">
            <hr />
            <PlanView :plan="plan" :wiki="wiki" :result="result" />
            <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
            <div class="wi-actions">
              <button v-if="!result" type="button" class="btn btn-primary" :disabled="busy || !boot.user" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} edits', { n: plan.edits.length }) }}</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <ZModal :open="del.open" :title="t('Delete {title}?', { title: deleteTarget })" :primary="t('Delete')" danger icon="trash" @update:open="del.open = false" @primary="doDelete">
      <p class="small">{{ t('Only administrators can delete. Deleted pages can be restored by administrators.') }}</p>
      <ZField :label="t('Reason')"><input v-model="del.reason" class="form-control" maxlength="400" /></ZField>
      <label class="form-check"><input v-model="del.talk" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Delete the talk page too') }}</span></label>
      <ZField :label="t('Type the page title to confirm')"><input v-model="del.confirm" class="form-control" :placeholder="deleteTarget" /></ZField>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-del-q { max-height: 60vh; overflow: auto; }
.wi-del-q .list-group-item { min-height: 2.75rem; cursor: pointer; }
.wi-del-t { overflow-wrap: anywhere; }
.wi-del-links { display: flex; flex-wrap: wrap; gap: .5rem 1rem; overflow-wrap: anywhere; }
</style>
