<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { diffUrl, pageUrl, wikiByName } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import ZModal from '@/components/z/ZModal.vue';

interface EditRow { id: number; tool: string; wiki: string; title: string; revid: number | null; summary: string; changes: number; at: string }

const rows = ref<EditRow[]>([]);
const next = ref<number | null>(null);
const loading = ref(false);
const error = ref('');
const tool = ref('');
const toolItems = [
  { value: '', label: 'All tools', icon: 'apps' },
  { value: 'fixer', label: 'Link Fixer', icon: 'link' },
  { value: 'importer', label: 'Importer', icon: 'download' },
  { value: 'kitcat', label: 'kitCat', icon: 'category' },
];
const toolOf = (v: string) => toolItems.find((i) => i.value === v) || toolItems[0];

async function load(more = false) {
  if (!boot.user) return;
  loading.value = true;
  error.value = '';
  try {
    const q = new URLSearchParams({ limit: '50' });
    if (tool.value) q.set('tool', tool.value);
    if (more && next.value) q.set('before', String(next.value));
    const r = await get<{ edits: EditRow[]; next: number | null }>(`/api/myedits?${q}`);
    rows.value = more ? [...rows.value, ...r.edits] : r.edits;
    next.value = r.next;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

const undoing = ref<EditRow | null>(null);
const undoOpen = ref(false);
const undoBusy = ref(false);
const undoError = ref('');
const undoDone = ref<{ row: EditRow; revid: number | null; nochange: boolean } | null>(null);

function askUndo(r: EditRow) {
  undoing.value = r;
  undoError.value = '';
  undoDone.value = null;
  undoOpen.value = true;
}

async function undo() {
  const r = undoing.value;
  if (!r || undoBusy.value) return;
  undoOpen.value = false;
  undoBusy.value = true;
  try {
    const a = await post<{ revid: number | null; nochange: boolean }>('/api/myedits/undo', { id: r.id });
    undoDone.value = { row: r, revid: a.revid, nochange: a.nochange };
    if (!a.nochange) await load();
  } catch (e) {
    undoError.value = errText(e);
  } finally {
    undoBusy.value = false;
  }
}

onMounted(() => load());
watch(tool, () => load());
watch(() => boot.user, () => load());
</script>

<template>
  <LoginCard v-if="!boot.user" :what="t('Log in to see the edits you made with these tools.')" />
  <div v-else class="card">
    <div class="card-header d-flex flex-wrap align-items-center gap-2">
      <h3 class="card-title m-0">{{ t('Edits you saved through {site}, newest first.') }}</h3>
      <div class="btn-list ms-auto">
        <button v-for="i in toolItems" :key="i.value" type="button" class="btn btn-sm" :class="tool === i.value ? 'btn-primary' : ''" @click="tool = i.value">
          <i :class="`ti ti-${i.icon} me-1`"></i>{{ t(i.label) }}
        </button>
      </div>
    </div>
    <div v-if="undoError || undoDone" class="card-body pb-0">
      <div v-if="undoError" class="alert alert-danger wi-alert-row m-0" role="alert"><i class="ti ti-alert-circle"></i><span>{{ undoError }}</span></div>
      <div v-else-if="undoDone?.nochange" class="alert alert-info wi-alert-row m-0" role="status"><i class="ti ti-info-circle"></i><span>{{ t('Nothing to undo: the page already looks as it did before this edit.') }}</span></div>
      <div v-else-if="undoDone" class="alert alert-success wi-alert-row m-0" role="status">
        <i class="ti ti-check"></i><span>{{ t('Undone: {title}', { title: undoDone.row.title }) }}</span>
        <a v-if="undoDone.revid && wikiByName(undoDone.row.wiki)" :href="diffUrl(wikiByName(undoDone.row.wiki)!, undoDone.revid)" target="_blank" rel="noopener" class="btn btn-sm ms-auto"><i class="ti ti-arrows-diff me-1"></i>{{ t('diff') }}</a>
      </div>
    </div>
    <div v-if="error" class="card-body"><div class="alert alert-danger m-0">{{ error }}</div></div>
    <div v-else-if="!loading && !rows.length" class="empty">
      <div class="empty-icon"><i class="ti ti-history"></i></div>
      <p class="empty-title">{{ t('No edits yet.') }}</p>
    </div>
    <div v-else class="table-responsive">
      <table class="table table-vcenter card-table">
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td class="text-nowrap text-secondary">{{ formatDate(r.at) }}</td>
            <td class="text-nowrap"><span class="badge bg-secondary-lt">{{ r.wiki }}</span></td>
            <td class="wi-myedits-title">
              <a v-if="wikiByName(r.wiki)" :href="pageUrl(wikiByName(r.wiki)!, r.title)" target="_blank" rel="noopener">{{ r.title }}</a>
              <span v-else>{{ r.title }}</span>
              <div class="text-secondary small">{{ r.summary }}</div>
            </td>
            <td class="text-nowrap text-secondary"><i :class="`ti ti-${toolOf(r.tool).icon} me-1`"></i>{{ t(toolOf(r.tool).label) }}</td>
            <td class="text-end">
              <a v-if="r.revid && wikiByName(r.wiki)" :href="diffUrl(wikiByName(r.wiki)!, r.revid)" target="_blank" rel="noopener" class="btn btn-sm"><i class="ti ti-arrows-diff me-1"></i>{{ t('diff') }}</a>
              <button v-if="r.revid" type="button" class="btn btn-sm ms-1" :disabled="undoBusy" @click="askUndo(r)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo') }}</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="next" class="card-footer">
      <button type="button" class="btn" :disabled="loading" @click="load(true)">{{ t('Older edits') }}</button>
    </div>
    <ZModal v-model:open="undoOpen" :title="t('Undo this edit?')" :primary="t('Undo')" icon="arrow-back-up" danger @primary="undo">
      <p v-if="undoing" class="mb-1"><span class="badge bg-secondary-lt me-1">{{ undoing.wiki }}</span><strong>{{ undoing.title }}</strong></p>
      <p v-if="undoing" class="text-secondary small mb-2">{{ undoing.summary }}</p>
      <p class="mb-0">{{ t('Saves a new edit that reverses only this revision. Stops if later edits changed the same text.') }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-myedits-title { min-width: 14rem; overflow-wrap: anywhere; }
</style>
