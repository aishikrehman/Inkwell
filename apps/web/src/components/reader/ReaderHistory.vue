<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, locale, t } from '@/lib/i18n';
import { readHref, type ReaderRev } from '@/lib/reader';
import ZEmpty from '@/components/z/ZEmpty.vue';

const props = defineProps<{ host: string; title: string; userNs: string }>();
const revs = ref<ReaderRev[]>([]);
const cont = ref<string | null>(null);
const busy = ref(false);
const error = ref('');

async function load(more = false) {
  busy.value = true;
  error.value = '';
  try {
    const q = new URLSearchParams({ host: props.host, title: props.title });
    if (more && cont.value) q.set('cont', cont.value);
    const r = await get<{ revs: ReaderRev[]; cont: string | null }>(`/api/reader/history?${q}`);
    revs.value = more ? [...revs.value, ...r.revs] : r.revs;
    cont.value = r.cont;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

watch(() => [props.host, props.title], () => { revs.value = []; cont.value = null; void load(); }, { immediate: true });

const when = (ts: string) => new Date(ts).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
const deltaText = (d: number | null) => (d === null ? '' : d > 0 ? `+${d.toLocaleString(locale())}` : d.toLocaleString(locale()));
const deltaKind = (d: number | null) => (d === null || d === 0 ? 'bg-secondary-lt' : d > 0 ? 'bg-green-lt' : 'bg-red-lt');
</script>

<template>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('History') }}</h3></div>
    <div v-if="error" class="card-body"><div class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div></div>
    <ZEmpty v-else-if="!revs.length && !busy" icon="history" :title="t('No revisions')" />
    <ul v-else class="list-group list-group-flush">
      <li v-for="r in revs" :key="r.revid" class="list-group-item rd-rev">
        <div class="wi-row">
          <router-link :to="readHref(host, title, { oldid: String(r.revid) })" class="fw-medium">{{ when(r.timestamp) }}</router-link>
          <router-link v-if="r.user" :to="readHref(host, `${userNs}:${r.user}`)" class="rd-user"><i class="ti ti-user me-1"></i>{{ r.user }}</router-link>
          <span v-if="r.delta !== null" class="badge" :class="deltaKind(r.delta)">{{ deltaText(r.delta) }}</span>
          <span v-if="r.minor" class="badge bg-blue-lt" :title="t('Minor edit')">{{ t('minor') }}</span>
          <span class="wi-grow"></span>
          <router-link v-if="r.parentid" :to="readHref(host, title, { diff: String(r.revid) })" class="btn btn-sm btn-ghost-secondary rd-diffbtn"><i class="ti ti-arrows-diff me-1"></i>{{ t('Changes') }}</router-link>
        </div>
        <p v-if="r.comment" class="wi-hint mt-1 rd-comment">{{ r.comment }}</p>
      </li>
    </ul>
    <div v-if="cont || busy" class="card-footer">
      <button type="button" class="btn" :disabled="busy" @click="load(true)"><i class="ti ti-chevrons-down me-1"></i>{{ busy ? t('Loading…') : t('Older edits') }}</button>
    </div>
  </div>
</template>

<style scoped>
.rd-rev { padding-block: .75rem; }
.rd-user { color: var(--z-fg); }
.rd-diffbtn { min-height: 40px; }
.rd-comment { word-break: break-word; }
</style>
