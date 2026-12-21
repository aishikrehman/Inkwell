<script setup lang="ts">
import { computed, ref } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Ref { raw: string; url: string; kind: string | null; template: string | null; replacement: string | null; title: string | null; error: string | null }
interface Row extends Ref { on: boolean; edited: string }

const addAccess = ref(true);
const accessDate = ref(new Date().toISOString().slice(0, 10));
const busy = ref(false);
const error = ref('');
const rows = ref<Row[] | null>(null);
const basis = ref('');
const stale = computed(() => rows.value !== null && basis.value !== props.ctx.text);
const chosen = computed(() => (rows.value || []).filter((r) => r.on && r.edited.trim()));

async function scan() {
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await post<{ refs: Ref[] }>('/api/wikiedit/reffill', { wiki: props.ctx.wiki, text, accessDate: addAccess.value ? accessDate.value.trim() : '' });
    rows.value = r.refs.map((x) => ({ ...x, on: !!x.replacement, edited: x.replacement || '' }));
    basis.value = text;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function propose() {
  if (!chosen.value.length) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await post<{ text: string; applied: number }>('/api/wikiedit/reffill', { wiki: props.ctx.wiki, text, picks: chosen.value.map((x) => ({ raw: x.raw, replacement: x.edited.trim() })) });
    if (!r.applied) { error.value = t('None of the chosen references are in the text any more.'); return; }
    emit('propose', { tool: 'refs', label: t('References'), basis: text, text: r.text, use: { refs: r.applied } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('Finds bare URL references and fills them with this wiki\'s citation templates through Citoid.') }}</p>
    <label class="form-check"><input v-model="addAccess" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add the access date') }}</span></label>
    <input v-if="addAccess" v-model="accessDate" class="form-control form-control-sm" maxlength="40" :aria-label="t('Access date')" />
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !ctx.text.trim()" @click="scan"><i class="ti ti-search me-1"></i>{{ busy ? t('Looking up references…') : t('Find bare references') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="rows">
      <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
      <p v-if="!rows.length" class="wi-hint">{{ t('No bare references were found.') }}</p>
      <div v-for="(r, i) in rows" :key="i" class="we-ref" :class="{ 'is-off': !r.on }">
        <label class="form-check">
          <input v-model="r.on" class="form-check-input" type="checkbox" :disabled="!r.edited.trim()" />
          <span class="form-check-label we-url">{{ r.url }}</span>
        </label>
        <p v-if="r.error" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t(r.error) }}</span></p>
        <textarea v-if="r.replacement || r.edited" v-model="r.edited" class="form-control form-control-sm wi-mono" rows="3" spellcheck="false" :aria-label="t('After')"></textarea>
      </div>
      <div v-if="rows.length" class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !chosen.length" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }} ({{ chosen.length }})</button>
      </div>
    </template>
  </div>
</template>
