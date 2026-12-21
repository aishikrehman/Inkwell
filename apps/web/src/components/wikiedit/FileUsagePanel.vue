<script setup lang="ts">
import { computed, ref } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface FileRef { title: string; name: string; exists: boolean; shared: boolean; thumb: string | null }

const from = ref('');
const to = ref('');
const busy = ref(false);
const error = ref('');
const files = ref<{ old: FileRef; new: FileRef } | null>(null);

const used = computed(() => {
  const out = new Set<string>();
  for (const m of props.ctx.text.matchAll(/(?:^|[:=|])[ \t]*([^|=[\]{}<>\n:#]+?\.(?:jpe?g|png|gif|svg|tiff?|webp|pdf|djvu|ogg|ogv|oga|webm|mp3|wav|flac|mid|stl))[ \t]*(?=[|\]}\n<]|$)/gim)) out.add(m[1].replace(/_/g, ' ').trim());
  return [...out].slice(0, 40);
});

async function run() {
  const a = from.value.trim();
  const b = to.value.trim();
  if (!a || !b) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const [f, r] = await Promise.all([
      post<{ old: FileRef; new: FileRef }>('/api/fileusage/files', { wiki: props.ctx.wiki, old: a, new: b }),
      post<{ text: string; count: number }>('/api/wikiedit/fileusage', { wiki: props.ctx.wiki, text, from: a, to: b }),
    ]);
    files.value = f;
    if (!r.count) { error.value = t('The file is not used in the text.'); return; }
    emit('propose', { tool: 'fileusage', label: t('Replace a file'), basis: text, text: r.text, use: { files: r.count }, note: t('{n} uses replaced', { n: r.count }) });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('Replaces a file everywhere in the text: links, galleries and template parameters.') }}</p>
    <input v-model="from" class="form-control form-control-sm" list="we-files-used" :placeholder="t('Old file name')" :aria-label="t('Old file name')" />
    <datalist id="we-files-used"><option v-for="f in used" :key="f" :value="f" /></datalist>
    <input v-model="to" class="form-control form-control-sm" :placeholder="t('New file name')" :aria-label="t('New file name')" @keydown.enter.prevent="run" />
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !from.trim() || !to.trim()" @click="run"><i class="ti ti-arrows-diff me-1"></i>{{ busy ? t('Working…') : t('Review changes') }}</button>
    </div>
    <p v-if="files && !files.new.exists" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('{name} does not exist.', { name: files.new.title }) }}</span></p>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
  </div>
</template>
