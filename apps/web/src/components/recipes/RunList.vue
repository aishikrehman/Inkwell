<script setup lang="ts">
import { SUMMARY_TAIL } from '@wi/shared';
import { computed, ref } from 'vue';
import type { WikiRef } from '@wi/shared';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { diffUrl, pageUrl } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZRunStats from '@/components/z/ZRunStats.vue';
import { toast } from '@/components/z/toast';
import { useRun, type Item, type Saved } from './shared';

const props = defineProps<{ items: Item[]; wiki: WikiRef | null; delay: number; note: string; minor: boolean }>();
const emit = defineEmits<{ clear: [] }>();
const run = useRun();
const open = ref<string | null>(null);
const startedAt = ref<number | null>(null);

const ready = computed(() => props.items.filter((i) => i.state === 'ready' && i.on));
const count = (s: Item['state']) => props.items.filter((i) => i.state === s).length;

function setAll(on: boolean) {
  for (const i of props.items) if (i.state === 'ready') i.on = on;
}

async function save() {
  const wiki = props.wiki;
  if (!wiki || run.state.running) return;
  const todo = [...ready.value];
  run.begin(todo.length);
  startedAt.value = Date.now();
  for (const [n, i] of todo.entries()) {
    if (!(await run.gate())) break;
    run.state.current = i.title;
    const r = i.result!;
    try {
      const s = await post<Saved>('/api/recipes/save', { wiki: wiki.dbname, title: r.title, text: r.text, baseRevid: r.revid, summary: r.summary, changes: r.changes, note: props.note, minor: props.minor });
      i.state = s.nochange ? 'unchanged' : 'saved';
      i.revid = s.revid;
      run.state[s.nochange ? 'unchanged' : 'saved']++;
    } catch (e) {
      i.state = 'error';
      i.error = errText(e);
      run.state.error++;
      toast('error', `${i.title}: ${i.error}`);
    }
    run.state.done++;
    if (n < todo.length - 1 && !(await run.wait(props.delay * 1000))) break;
  }
  run.end();
}
</script>

<template>
  <div v-if="items.length" class="wi-rlist">
    <div class="wi-actions">
      <strong>{{ ready.length }} / {{ count('ready') }}</strong>
      <span v-if="count('unchanged')" class="badge bg-blue-lt">{{ t('No change') }}: {{ count('unchanged') }}</span>
      <span v-if="count('error')" class="badge bg-red-lt">{{ t('Errors') }}: {{ count('error') }}</span>
      <button type="button" class="btn btn-sm" :disabled="run.state.running" @click="setAll(true)">{{ t('Select all') }}</button>
      <button type="button" class="btn btn-sm" :disabled="run.state.running" @click="setAll(false)">{{ t('Select none') }}</button>
      <button type="button" class="btn btn-sm btn-ghost-danger" :disabled="run.state.running" @click="emit('clear')"><i class="ti ti-x me-1"></i>{{ t('Clear') }}</button>
    </div>
    <ul class="wi-rlist-list">
      <li v-for="i in items" :key="i.title" :class="`is-${i.state}`">
        <div class="wi-rlist-row">
          <input v-if="i.state === 'ready'" v-model="i.on" class="form-check-input" type="checkbox" :disabled="run.state.running" :aria-label="i.title" />
          <i v-else class="ti" :class="{ 'ti-check text-green': i.state === 'saved', 'ti-alert-circle text-red': i.state === 'error', 'ti-minus': i.state === 'unchanged', 'ti-loader-2 wi-spin': i.state === 'waiting' }"></i>
          <a v-if="wiki" :href="pageUrl(wiki, i.title)" target="_blank" rel="noopener">{{ i.title }}</a>
          <span class="wi-hint wi-rlist-detail">{{ i.error || (i.result ? i.result.summary.replace(SUMMARY_TAIL, '') : '') }}</span>
          <a v-if="i.revid && wiki" :href="diffUrl(wiki, i.revid)" target="_blank" rel="noopener" class="btn btn-sm ms-auto">{{ t('diff') }}</a>
          <button v-else-if="i.result?.changed" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" @click="open = open === i.title ? null : i.title"><i class="ti me-1" :class="open === i.title ? 'ti-chevron-up' : 'ti-eye'"></i>{{ t('Diff') }}</button>
        </div>
        <DiffTable v-if="open === i.title && i.result?.diff" :html="i.result.diff" />
      </li>
    </ul>
    <div class="wi-actions">
      <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="!ready.length || run.state.running || !wiki" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} edits', { n: ready.length }) }}</button>
    </div>
    <LoginCard v-if="!boot.user" />
    <template v-if="run.state.running || run.state.total">
      <ZRunStats :done="run.state.done" :total="run.state.total" :saved="run.state.saved" :unchanged="run.state.unchanged" :skipped="run.state.skipped" :errors="run.state.error" :running="run.state.running" :paused="run.state.paused" :current="run.state.current" :started-at="startedAt" />
      <div v-if="run.state.running" class="wi-actions">
        <button v-if="!run.state.paused" type="button" class="btn btn-sm" @click="run.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
        <button v-else type="button" class="btn btn-sm btn-primary" @click="run.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
        <button type="button" class="btn btn-sm btn-outline-danger" :disabled="run.state.stopping" @click="run.stop()"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wi-rlist-list { list-style: none; margin: 0 0 .5rem; padding: 0; border: 1px solid var(--z-border); border-radius: 8px; max-height: 520px; overflow-y: auto; }
.wi-rlist-list > li { padding: .4rem .6rem; border-bottom: 1px solid var(--z-border); }
.wi-rlist-list > li:last-child { border-bottom: 0; }
.wi-rlist-list > li.is-saved { background: var(--z-green-soft); }
.wi-rlist-row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-rlist-detail { overflow-wrap: anywhere; min-width: 0; }
</style>
