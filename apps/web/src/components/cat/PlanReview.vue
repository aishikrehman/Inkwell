<script setup lang="ts">
import { computed, ref } from 'vue';
import type { WikiRef } from '@wi/shared';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { pageUrl } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import BatchBar from './BatchBar.vue';
import { logIt, saveCat, sleep, useBatch, type CatTab, type PlanItem } from './shared';

const props = defineProps<{ items: PlanItem[]; wiki: WikiRef | null; tab: CatTab; kind: string; delay: number; note: string; minor?: boolean }>();
const emit = defineEmits<{ clear: [] }>();
const batch = useBatch();
const open = ref<string | null>(null);

const ready = computed(() => props.items.filter((i) => i.state === 'ready' && i.on));
const errors = computed(() => props.items.filter((i) => i.state === 'error' && !i.revid));

async function toggle(i: PlanItem) {
  if (open.value === i.title) { open.value = null; return; }
  open.value = i.title;
  if (i.diff === null && props.wiki) {
    try {
      i.diff = (await post<{ html: string }>('/api/diff', { wiki: props.wiki.dbname, title: i.title, text: i.text })).html;
    } catch (e) {
      i.diff = '';
      i.error = errText(e);
    }
  }
}

function setAll(on: boolean) {
  for (const i of props.items) if (i.state === 'ready') i.on = on;
}

async function run() {
  const wiki = props.wiki;
  if (!wiki || batch.state.running) return;
  const todo = [...ready.value];
  batch.begin(todo.length);
  for (const i of todo) {
    if (!(await batch.gate())) break;
    batch.step(i.title);
    try {
      const r = await saveCat(wiki, i.title, i.text, i.revid, { kind: props.kind, detail: i.detail, note: props.note, minor: props.minor ?? true });
      i.state = r.nochange ? 'unchanged' : 'saved';
      batch.count(r.nochange ? 'unchanged' : 'saved');
      logIt({ type: r.nochange ? 'info' : 'success', tab: props.tab, wiki, title: r.title || i.title, message: r.nochange ? t('No change needed') : i.detail, revid: r.revid, add: i.add, remove: i.remove });
    } catch (e) {
      i.state = 'error';
      i.error = errText(e);
      batch.count('error');
      logIt({ type: 'error', tab: props.tab, wiki, title: i.title, message: i.error });
    }
    batch.advance();
    if (batch.state.done < batch.state.total) await sleep(props.delay * 1000);
  }
  batch.end();
}
</script>

<template>
  <div v-if="items.length" class="wi-plan">
    <div class="wi-actions">
      <strong>{{ t('Planned edits') }}: {{ ready.length }} / {{ items.filter((i) => i.state === 'ready').length }}</strong>
      <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setAll(true)">{{ t('Select all') }}</button>
      <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setAll(false)">{{ t('Select none') }}</button>
      <button type="button" class="btn btn-sm btn-ghost-danger" :disabled="batch.state.running" @click="emit('clear')"><i class="ti ti-x me-1"></i>{{ t('Clear') }}</button>
    </div>
    <ul class="wi-plan-list">
      <li v-for="i in items" :key="i.title" :class="`is-${i.state}`">
        <div class="wi-plan-row">
          <input v-if="i.state === 'ready'" v-model="i.on" class="form-check-input" type="checkbox" :disabled="batch.state.running" :aria-label="i.title" />
          <i v-else class="ti" :class="i.state === 'saved' ? 'ti-check text-green' : i.state === 'error' ? 'ti-alert-circle text-red' : 'ti-minus'"></i>
          <a v-if="wiki" :href="pageUrl(wiki, i.title)" target="_blank" rel="noopener">{{ i.title }}</a>
          <span class="wi-hint wi-plan-detail">{{ i.error || i.detail }}</span>
          <button v-if="i.text" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" @click="toggle(i)"><i class="ti me-1" :class="open === i.title ? 'ti-chevron-up' : 'ti-eye'"></i>{{ t('Diff') }}</button>
        </div>
        <p v-for="n in i.notes" :key="n" class="wi-hint m-0 small">{{ n.startsWith('keptRed:') ? t('Left alone, they come from templates:') + ' ' + n.slice(8) : n }}</p>
        <DiffTable v-if="open === i.title && i.diff" :html="i.diff" />
      </li>
    </ul>
    <p v-if="errors.length" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ t('{n} pages could not be read.', { n: errors.length }) }}</span></p>
    <div class="wi-actions">
      <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="!ready.length || batch.state.running || !wiki" @click="run"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} edits', { n: ready.length }) }}</button>
    </div>
    <BatchBar :batch="batch" />
  </div>
</template>

<style scoped>
.wi-plan-list { list-style: none; margin: 0 0 0.5rem; padding: 0; border: 1px solid var(--z-border); border-radius: 8px; max-height: 480px; overflow-y: auto; }
.wi-plan-list > li { padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--z-border); }
.wi-plan-list > li:last-child { border-bottom: 0; }
.wi-plan-list > li.is-saved { background: var(--z-green-soft); }
.wi-plan-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.wi-plan-detail { overflow-wrap: anywhere; min-width: 0; }
</style>
