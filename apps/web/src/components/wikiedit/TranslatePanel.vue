<script setup lang="ts">
import { ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Ctx, Proposal, Sel } from './shared';

const props = defineProps<{ ctx: Ctx; selection: Sel }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

const from = ref(props.ctx.sourceLang);
const to = ref(props.ctx.lang);
const engine = ref<'mint' | 'google'>('mint');
const busy = ref(false);
const error = ref('');
watch(() => props.ctx.sourceLang, (v) => { from.value = v; });
watch(() => props.ctx.lang, (v) => { to.value = v; });

async function run() {
  const sel = props.selection;
  if (!sel.text.trim()) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await post<{ text: string }>('/api/wikiedit/translate', { wiki: props.ctx.wiki, source: props.ctx.source, text: sel.text, from: from.value.trim(), to: to.value.trim(), engine: engine.value });
    if (text.slice(sel.from, sel.to) !== sel.text) { error.value = t('The text changed since this check. Run it again.'); return; }
    const next = text.slice(0, sel.from) + r.text + text.slice(sel.to);
    emit('propose', { tool: 'translate', label: t('Translate selection'), basis: text, text: next, use: { translated: 1 } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('Select text in the editor, then translate it. The translation replaces the selection after you review it.') }}</p>
    <div class="wi-row">
      <input v-model="from" class="form-control form-control-sm we-lang" :aria-label="t('From')" :placeholder="t('From')" />
      <i class="ti ti-arrow-right"></i>
      <input v-model="to" class="form-control form-control-sm we-lang" :aria-label="t('To')" :placeholder="t('To')" />
      <select v-model="engine" class="form-select form-select-sm" :aria-label="t('Engine')">
        <option value="mint">MinT</option>
        <option value="google">Google</option>
      </select>
    </div>
    <p class="wi-hint mt-1">{{ selection.text ? t('{n} characters selected', { n: selection.text.length }) : t('Nothing selected') }}</p>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !selection.text.trim() || !ctx.source" @click="run"><i class="ti ti-language me-1"></i>{{ busy ? t('Working…') : t('Translate selection') }}</button>
    </div>
    <p v-if="!ctx.source" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a source wiki first.') }}</span></p>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
  </div>
</template>
