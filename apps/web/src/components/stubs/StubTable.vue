<script setup lang="ts">
import { formatDate, t } from '@/lib/i18n';
import { bytes, type StubRow } from './types';

defineProps<{ rows: StubRow[]; selected: string; pageLink: (title: string) => string }>();
const emit = defineEmits<{ open: [title: string] }>();
</script>

<template>
  <div class="table-responsive wi-stubs-scroll">
    <table class="table card-table table-vcenter wi-stubs-table">
      <thead>
        <tr>
          <th>{{ t('Article') }}</th>
          <th class="text-end">{{ t('Size') }}</th>
          <th class="d-none d-md-table-cell">{{ t('Last edit') }}</th>
          <th>{{ t('Wikidata') }}</th>
          <th class="w-1"></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.title" :class="{ 'is-picked': r.title === selected }">
          <td class="wi-stubs-t"><a :href="pageLink(r.title)" target="_blank" rel="noopener">{{ r.title }}</a></td>
          <td class="text-end text-nowrap">{{ bytes(r.size) }}</td>
          <td class="d-none d-md-table-cell text-secondary small">{{ r.touched ? formatDate(r.touched) : '' }}<template v-if="r.user"> · {{ r.user }}</template></td>
          <td>
            <a v-if="r.qid" :href="`https://www.wikidata.org/wiki/${r.qid}`" target="_blank" rel="noopener" class="badge bg-blue-lt">{{ r.qid }}</a>
            <span v-else class="badge bg-secondary-lt"><i class="ti ti-unlink me-1"></i>{{ t('None') }}</span>
          </td>
          <td>
            <button type="button" class="btn btn-sm" :class="r.title === selected ? 'btn-primary' : ''" :disabled="!r.qid" :title="r.qid ? t('Show sources') : t('Not connected to Wikidata')" @click="emit('open', r.title)">
              <i class="ti ti-arrows-maximize"></i><span class="visually-hidden">{{ t('Show sources') }}</span>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.wi-stubs-scroll { max-height: 60vh; overflow: auto; }
.wi-stubs-t { overflow-wrap: anywhere; min-width: 8rem; }
.wi-stubs-table tr.is-picked td { background: var(--tblr-primary-lt, #e8f0fe); }
.wi-stubs-table .btn { min-width: 40px; min-height: 40px; }
</style>
