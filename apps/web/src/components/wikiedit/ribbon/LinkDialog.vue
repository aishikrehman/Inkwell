<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';

export interface LinkSpec { target: string; label: string; external: boolean }

const props = defineProps<{ open: boolean; wiki: string; selection: string; external?: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; insert: [spec: LinkSpec] }>();

const kind = ref<'wiki' | 'web'>('wiki');
const target = ref('');
const label = ref('');
const sugg = ref<string[]>([]);

watch(() => props.open, (o) => {
  if (!o) return;
  const sel = props.selection.trim();
  const isUrl = /^(https?:)?\/\//i.test(sel);
  kind.value = props.external || isUrl ? 'web' : 'wiki';
  target.value = isUrl || kind.value === 'wiki' ? sel : '';
  label.value = isUrl ? '' : kind.value === 'web' ? sel : '';
  sugg.value = [];
}, { immediate: true });

let timer: ReturnType<typeof setTimeout> | undefined;
watch([target, kind], ([v, k]) => {
  clearTimeout(timer);
  if (k !== 'wiki' || !v.trim() || !props.wiki) { sugg.value = []; return; }
  timer = setTimeout(async () => {
    try {
      const r = await get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${encodeURIComponent(props.wiki)}&q=${encodeURIComponent(v.trim())}`);
      if (target.value === v) sugg.value = r.titles.filter((x) => x !== v.trim()).slice(0, 8);
    } catch { sugg.value = []; }
  }, 200);
});

function done() {
  if (!target.value.trim()) return;
  emit('insert', { target: target.value.trim(), label: label.value.trim(), external: kind.value === 'web' });
  emit('update:open', false);
}
</script>

<template>
  <ZModal class="we-link" :open="open" :title="t('Link')" icon="link" :primary="t('Insert')" @update:open="(v: boolean) => emit('update:open', v)" @primary="done">
    <div class="btn-group w-100 mb-2" role="radiogroup" :aria-label="t('Link type')">
      <button type="button" class="btn btn-sm" :class="{ active: kind === 'wiki' }" role="radio" :aria-checked="kind === 'wiki'" @click="kind = 'wiki'"><i class="ti ti-file-text me-1"></i>{{ t('Wiki page') }}</button>
      <button type="button" class="btn btn-sm" :class="{ active: kind === 'web' }" role="radio" :aria-checked="kind === 'web'" @click="kind = 'web'"><i class="ti ti-world me-1"></i>{{ t('Web address') }}</button>
    </div>
    <label class="form-label" for="we-link-target">{{ kind === 'wiki' ? t('Page title') : t('Web address') }}</label>
    <input id="we-link-target" v-model="target" class="form-control" :type="kind === 'web' ? 'url' : 'text'" autocomplete="off" :placeholder="kind === 'web' ? 'https://' : ''" />
    <div v-if="sugg.length" class="we-link-sugg">
      <button v-for="s in sugg" :key="s" type="button" class="btn btn-sm btn-ghost-secondary" @click="target = s; sugg = []">{{ s }}</button>
    </div>
    <label class="form-label mt-2" for="we-link-label">{{ t('Text shown') }}</label>
    <input id="we-link-label" v-model="label" class="form-control" autocomplete="off" />
  </ZModal>
</template>

<style>
.we-link { width: min(30rem, calc(100vw - 1rem)); }
.we-link .z-dlg-text { white-space: normal; flex: 1 1 auto; min-width: 0; }
.we-link-sugg { display: flex; flex-wrap: wrap; gap: .2rem; margin-top: .3rem; max-height: 8rem; overflow-y: auto; }
</style>
