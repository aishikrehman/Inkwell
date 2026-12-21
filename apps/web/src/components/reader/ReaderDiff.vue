<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, locale, t } from '@/lib/i18n';
import { readHref, type ReaderDiff, type ReaderSide } from '@/lib/reader';
import WikiContent from './WikiContent.vue';

const props = defineProps<{ host: string; to: number; from?: number; userNs: string; dir: 'ltr' | 'rtl'; lang: string }>();
const emit = defineEmits<{ navigate: [href: string]; title: [title: string] }>();
const diff = ref<ReaderDiff | null>(null);
const busy = ref(false);
const error = ref('');

async function load() {
  busy.value = true;
  error.value = '';
  try {
    const q = new URLSearchParams({ host: props.host, to: String(props.to) });
    if (props.from) q.set('from', String(props.from));
    diff.value = await get<ReaderDiff>(`/api/reader/diff?${q}`);
    emit('title', diff.value.title);
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

watch(() => [props.host, props.to, props.from], load, { immediate: true });

const when = (ts: string) => (ts ? new Date(ts).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '');
const sides = (d: ReaderDiff): { key: string; label: string; s: ReaderSide | null }[] => [
  { key: 'from', label: t('Before'), s: d.from },
  { key: 'to', label: t('After'), s: d.to },
];
</script>

<template>
  <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
  <div v-else-if="busy && !diff" class="card"><div class="card-body wi-hint"><i class="ti ti-loader-2 me-1"></i>{{ t('Loading…') }}</div></div>
  <template v-else-if="diff">
    <div class="row g-3">
      <div v-for="x in sides(diff)" :key="x.key" class="col-md-6">
        <div class="card h-100 rd-side" :class="`is-${x.key}`">
          <div class="card-body">
            <div class="wi-row">
              <span class="badge" :class="x.key === 'from' ? 'bg-orange-lt' : 'bg-blue-lt'"><i :class="`ti ti-${x.key === 'from' ? 'arrow-back-up' : 'arrow-forward-up'} me-1`"></i>{{ x.label }}</span>
              <router-link v-if="x.s" :to="readHref(host, diff.title, { oldid: String(x.s.revid) })" class="fw-medium">{{ when(x.s.timestamp) }}</router-link>
              <span v-else class="wi-hint">{{ t('Page created') }}</span>
            </div>
            <template v-if="x.s">
              <router-link v-if="x.s.user" :to="readHref(host, `${userNs}:${x.s.user}`)" class="d-inline-block mt-1"><i class="ti ti-user me-1"></i>{{ x.s.user }}</router-link>
              <p v-if="x.s.comment" class="wi-hint mt-1">{{ x.s.comment }}</p>
            </template>
          </div>
        </div>
      </div>
    </div>
    <div class="wi-row my-3">
      <router-link v-if="diff.from" :to="readHref(host, diff.title, { diff: String(diff.from.revid) })" class="btn"><i class="ti ti-arrow-left me-1"></i>{{ t('Older edit') }}</router-link>
      <span class="wi-grow"></span>
      <router-link :to="readHref(host, diff.title, { action: 'history' })" class="btn"><i class="ti ti-history me-1"></i>{{ t('History') }}</router-link>
    </div>
    <p v-if="!diff.html" class="wi-hint">{{ diff.from ? t('No difference') : t('This edit created the page.') }}</p>
    <WikiContent v-else :html="diff.html" :styles="diff.styles" :lang="lang" :dir="dir" wrap="diff" @navigate="emit('navigate', $event)" />
  </template>
</template>

<style scoped>
.rd-side.is-from { border-inline-start: 4px solid var(--z-orange, #e8a33d); }
.rd-side.is-to { border-inline-start: 4px solid var(--z-brand); }
</style>
