<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { t } from '@/lib/i18n';

interface Hit { id: string; label: string; description: string }
const props = defineProps<{ modelValue: string; lang: string; label: string; placeholder?: string; keep?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [id: string]; pick: [hit: Hit] }>();
const q = ref('');
const hits = ref<Hit[]>([]);
const picked = ref<Hit | null>(null);
const open = ref(false);
const busy = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

watch(() => props.modelValue, (v) => { if (!v) picked.value = null; else if (picked.value?.id !== v) picked.value = { id: v, label: v, description: '' }; }, { immediate: true });

watch(q, (v) => {
  if (timer) clearTimeout(timer);
  const s = v.trim();
  if (/^Q[1-9]\d*$/i.test(s)) { hits.value = [{ id: s.toUpperCase(), label: s.toUpperCase(), description: '' }]; open.value = true; return; }
  if (s.length < 2) { hits.value = []; return; }
  timer = setTimeout(async () => {
    busy.value = true;
    try {
      hits.value = (await get<{ hits: Hit[] }>(`/api/lexemes/search?type=item&lang=${encodeURIComponent(props.lang)}&q=${encodeURIComponent(s)}`)).hits;
      open.value = true;
    } catch {
      hits.value = [];
    } finally {
      busy.value = false;
    }
  }, 250);
});

function choose(h: Hit) {
  emit('pick', h);
  if (!props.keep) {
    picked.value = h;
    emit('update:modelValue', h.id);
  }
  q.value = '';
  hits.value = [];
  open.value = false;
}

function clear() {
  picked.value = null;
  emit('update:modelValue', '');
}
</script>

<template>
  <div class="wi-ip">
    <div v-if="picked && !keep" class="wi-ip-picked">
      <a :href="`https://www.wikidata.org/wiki/${picked.id}`" target="_blank" rel="noopener"><strong>{{ picked.label }}</strong></a>
      <span class="badge bg-secondary-lt">{{ picked.id }}</span>
      <button type="button" class="btn btn-sm btn-ghost-secondary ms-auto" :aria-label="t('Change')" @click="clear"><i class="ti ti-x"></i></button>
    </div>
    <template v-else>
      <input v-model="q" class="form-control" :aria-label="label" :placeholder="placeholder || t('Search Wikidata…')" autocomplete="off" @keydown.escape="open = false" @focus="open = hits.length > 0" />
      <ul v-if="open && hits.length" class="wi-ip-list" role="listbox" :aria-label="label">
        <li v-for="h in hits" :key="h.id" role="option" aria-selected="false">
          <button type="button" @click="choose(h)"><strong>{{ h.label }}</strong> <span class="text-secondary">{{ h.id }}</span><small v-if="h.description" class="d-block text-secondary">{{ h.description }}</small></button>
        </li>
      </ul>
      <small v-else-if="busy" class="text-secondary">{{ t('Searching…') }}</small>
    </template>
  </div>
</template>

<style scoped>
.wi-ip { position: relative; }
.wi-ip-picked { display: flex; gap: .5rem; align-items: center; min-height: 40px; padding: .25rem .5rem; border: 1px solid var(--z-border-color, #ddd); border-radius: 8px; flex-wrap: wrap; }
.wi-ip-list { position: absolute; z-index: 20; left: 0; right: 0; margin: .25rem 0 0; padding: .25rem; list-style: none; max-height: 18rem; overflow: auto; background: var(--z-surface, #fff); border: 1px solid var(--z-border-color, #ddd); border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.12); }
.wi-ip-list button { display: block; width: 100%; text-align: start; padding: .5rem; border: 0; background: none; border-radius: 6px; color: inherit; min-height: 40px; }
.wi-ip-list button:hover, .wi-ip-list button:focus { background: var(--z-bg-surface-secondary, #f1f3f5); }
</style>
