<script setup lang="ts">
import { computed, ref } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import LinkRow from '@/components/disambig/LinkRow.vue';
import type { Applied, Choice, DabOption, LinkOccurrence } from '@/components/disambig/shared';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

const busy = ref(false);
const error = ref('');
const links = ref<LinkOccurrence[] | null>(null);
const dabs = ref<string[]>([]);
const options = ref<Record<string, DabOption[] | null>>({});
const choices = ref<Record<number, Choice>>({});
const basis = ref('');
const stale = computed(() => links.value !== null && basis.value !== props.ctx.text);

async function loadOptions(dab: string) {
  if (dab in options.value) return;
  options.value = { ...options.value, [dab]: null };
  try {
    const r = await get<{ options: DabOption[] }>(`/api/disambig/options?wiki=${encodeURIComponent(props.ctx.wiki)}&title=${encodeURIComponent(dab)}`);
    options.value = { ...options.value, [dab]: r.options };
  } catch {
    options.value = { ...options.value, [dab]: [] };
  }
}

async function find() {
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await post<{ links: LinkOccurrence[]; dabs: string[] }>('/api/wikiedit/disambig', { wiki: props.ctx.wiki, text });
    links.value = r.links;
    dabs.value = r.dabs;
    basis.value = text;
    choices.value = Object.fromEntries(r.links.map((l) => [l.id, { value: 'keep', other: '' }]));
    options.value = {};
    await Promise.all(r.dabs.map(loadOptions));
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

const byDab = computed(() => dabs.value.map((d) => ({ dab: d, links: (links.value || []).filter((l) => l.dab === d) })));
interface Pick { start: number; end: number; raw: string; action: 'unlink' | 'retarget'; to?: string }
const picked = computed<Pick[]>(() => (links.value || []).flatMap((l): Pick[] => {
  const c = choices.value[l.id];
  if (!c || c.value === 'keep') return [];
  if (c.value === 'unlink') return [{ start: l.start, end: l.end, raw: l.raw, action: 'unlink' }];
  const to = c.value === 'other' ? c.other.trim() : c.value.startsWith('to:') ? c.value.slice(3) : '';
  return to ? [{ start: l.start, end: l.end, raw: l.raw, action: 'retarget', to }] : [];
}));

function setAll(dab: string, value: string) {
  const next = { ...choices.value };
  for (const l of links.value || []) if (l.dab === dab) next[l.id] = { value, other: '' };
  choices.value = next;
}

async function propose() {
  if (!picked.value.length) return;
  busy.value = true;
  error.value = '';
  const text = basis.value;
  try {
    const r = await post<Applied>('/api/wikiedit/disambig', { wiki: props.ctx.wiki, text, choices: picked.value });
    if (!r.applied) { error.value = t('No change needed'); return; }
    emit('propose', { tool: 'disambig', label: t('Disambiguation links'), basis: text, text: r.text, use: { dabs: r.retargeted + r.unlinked } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !ctx.text.trim()" @click="find"><i class="ti ti-search me-1"></i>{{ busy ? t('Working…') : t('Find links to disambiguation pages') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="links">
      <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
      <p v-if="!links.length" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('No links to disambiguation pages') }}</span></p>
      <div v-for="g in byDab" :key="g.dab" class="we-sub">
        <div class="wi-row">
          <strong class="wi-grow">{{ g.dab }}</strong>
          <select class="form-select form-select-sm we-all" :aria-label="t('Set all links to this page')" :disabled="stale" @change="setAll(g.dab, ($event.target as HTMLSelectElement).value)">
            <option value="keep">{{ t('Set all links to this page') }}…</option>
            <option value="unlink">{{ t('Remove the link, keep the text') }}</option>
            <option v-for="o in options[g.dab] || []" :key="o.target" :value="`to:${o.target}`">{{ o.target }}</option>
          </select>
        </div>
        <LinkRow v-for="l in g.links" :key="l.id" v-model="choices[l.id]" :link="l" :options="options[g.dab] ?? null" :disabled="stale" />
      </div>
      <div v-if="links.length" class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || stale || !picked.length" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }} ({{ picked.length }})</button>
      </div>
    </template>
  </div>
</template>
