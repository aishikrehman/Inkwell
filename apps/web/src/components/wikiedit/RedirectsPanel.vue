<script setup lang="ts">
import { computed, ref } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Applied } from '@/components/disambig/shared';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface RLink { id: number; start: number; end: number; raw: string; key: string; to: string; section: string }
interface Answer { links: RLink[]; redirects: { from: string; to: string }[] }

const busy = ref(false);
const error = ref('');
const data = ref<Answer | null>(null);
const basis = ref('');
const picked = ref<Record<string, boolean>>({});
const stale = computed(() => data.value !== null && basis.value !== props.ctx.text);
const countOf = (from: string) => data.value?.links.filter((l) => l.key === from).length || 0;
const chosen = computed(() => (data.value?.links || []).filter((l) => picked.value[l.key]));

async function find() {
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    data.value = await post<Answer>('/api/wikiedit/redirects', { wiki: props.ctx.wiki, title: props.ctx.title, text });
    basis.value = text;
    picked.value = Object.fromEntries(data.value.redirects.map((r) => [r.from, true]));
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

function setAll(v: boolean) { picked.value = Object.fromEntries((data.value?.redirects || []).map((r) => [r.from, v])); }

async function propose() {
  if (!chosen.value.length) return;
  busy.value = true;
  error.value = '';
  const text = basis.value;
  try {
    const choices = chosen.value.map((l) => ({ start: l.start, end: l.end, raw: l.raw, action: 'retarget', to: l.to }));
    const r = await post<Applied>('/api/wikiedit/redirects', { wiki: props.ctx.wiki, text, choices });
    if (!r.applied) { error.value = t('No change needed'); return; }
    emit('propose', { tool: 'redirects', label: t('Bypass redirects'), basis: text, text: r.text, use: { redirects: r.retargeted } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('Links to redirects work as they are. Bypass them only where it helps, for example after a page was renamed.') }}</p>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !ctx.text.trim()" @click="find"><i class="ti ti-search me-1"></i>{{ busy ? t('Working…') : t('Find links to redirects') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="data">
      <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
      <p v-if="!data.redirects.length" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('No links to redirects') }}</span></p>
      <template v-else>
        <div class="wi-row">
          <button type="button" class="btn btn-sm btn-ghost-secondary" @click="setAll(true)">{{ t('All') }}</button>
          <button type="button" class="btn btn-sm btn-ghost-secondary" @click="setAll(false)">{{ t('None') }}</button>
        </div>
        <ul class="we-plain we-scroll we-checks">
          <li v-for="r in data.redirects" :key="r.from">
            <label class="form-check mb-0">
              <input v-model="picked[r.from]" class="form-check-input" type="checkbox" :disabled="stale" />
              <span class="form-check-label"><span class="we-from">{{ r.from }}</span> → {{ r.to }} <span v-if="countOf(r.from) > 1" class="badge bg-secondary-lt">×{{ countOf(r.from) }}</span></span>
            </label>
          </li>
        </ul>
        <div class="wi-actions">
          <button type="button" class="btn btn-sm btn-primary" :disabled="busy || stale || !chosen.length" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }} ({{ chosen.length }})</button>
        </div>
      </template>
    </template>
  </div>
</template>
