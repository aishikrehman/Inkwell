<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { toast } from '@/components/z/toast';
import { download, sendHandoff } from './handoff';

const props = defineProps<{ titles: string[]; wiki: string; from: string; files?: boolean }>();
const router = useRouter();
const busy = ref(false);

const TARGETS = [
  { path: '/tool/workflows', label: 'Workflows', icon: 'route' },
  { path: '/tool/sdc', label: 'SDC tagger', icon: 'photo-check', files: true },
];

function open(path: string) {
  sendHandoff({ wiki: props.wiki, titles: props.titles, from: props.from });
  void router.push({ path, query: { list: 'handoff', ...(props.wiki && { wiki: props.wiki }) } });
}

function copy() {
  navigator.clipboard?.writeText(props.titles.join('\n')).then(() => toast('success', t('Copied {n} titles.', { n: props.titles.length })), () => {});
}

async function worklist() {
  const name = window.prompt(t('Name of the worklist'), props.from);
  if (!name?.trim()) return;
  busy.value = true;
  try {
    const r = await post<{ id: number }>('/api/worklists', { wiki: props.wiki, name: name.trim(), titles: props.titles });
    void router.push({ path: '/tool/worklists', query: { id: String(r.id) } });
  } catch (e) {
    toast('error', errText(e));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wi-send" role="group" :aria-label="t('Send the list')">
    <span class="badge bg-blue-lt">{{ t('{n} titles', { n: titles.length }) }}</span>
    <button type="button" class="btn btn-sm" :disabled="!titles.length" @click="copy"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
    <button type="button" class="btn btn-sm" :disabled="!titles.length" @click="download(`${from}.txt`, titles.join('\n') + '\n')"><i class="ti ti-download me-1"></i>{{ t('Download') }}</button>
    <template v-for="x in TARGETS" :key="x.path">
      <button v-if="!x.files || files" type="button" class="btn btn-sm" :disabled="!titles.length" @click="open(x.path)"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
    </template>
    <button v-if="boot.user && wiki" type="button" class="btn btn-sm" :disabled="!titles.length || busy" @click="worklist"><i class="ti ti-list-details me-1"></i>{{ t('New worklist') }}</button>
  </div>
</template>

<style scoped>
.wi-send { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-send .btn { min-height: 40px; }
</style>
