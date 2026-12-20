<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { boot, get } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { diffUrl, pageUrl, wikiByName } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';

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

onMounted(() => load());
watch(tool, () => load());
watch(() => boot.user, () => load());
</script>

<template>
  <LoginCard v-if="!boot.user" :what="t('Log in to see the edits you made with these tools.')" />
  <div v-else class="card">
    <div class="card-header d-flex flex-wrap align-items-center gap-2">
      <h3 class="card-title m-0">{{ t('Edits you saved through Wikimedia ToolKIT, newest first.') }}</h3>
      <div class="btn-list ms-auto">
        <button v-for="i in toolItems" :key="i.value" type="button" class="btn btn-sm" :class="tool === i.value ? 'btn-primary' : ''" @click="tool = i.value">
          <i :class="`ti ti-${i.icon} me-1`"></i>{{ t(i.label) }}
        </button>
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
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="next" class="card-footer">
      <button type="button" class="btn" :disabled="loading" @click="load(true)">{{ t('Older edits') }}</button>
    </div>
  </div>
</template>

<style scoped>
.wi-myedits-title { min-width: 14rem; overflow-wrap: anywhere; }
</style>
