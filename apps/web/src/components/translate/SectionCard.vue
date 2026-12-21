<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { NEARLY_UNEDITED, PROSE, sectionShare, type BlockKind, type BlockState, type CxSection } from './cx';

const props = defineProps<{ section: CxSection; blocks: Record<string, BlockState>; view: 'side' | 'stack'; wikitext: boolean; busy: Set<string>; lang: string; canMt: boolean }>();
const emit = defineEmits<{ mt: [ids: string[], replace: boolean] }>();

const KIND: Record<BlockKind, [string, string]> = {
  heading: ['heading', 'Heading'],
  prose: ['align-left', 'Paragraph'],
  list: ['list', 'List'],
  template: ['puzzle', 'Template'],
  table: ['table', 'Table'],
  media: ['photo', 'Media'],
  meta: ['tags', 'Categories'],
};

const counted = computed(() => props.section.blocks.filter((b) => PROSE.has(b.kind)));
const done = computed(() => counted.value.filter((b) => props.blocks[b.id]?.text.trim()).length);
const share = computed(() => sectionShare(props.section.blocks, props.blocks));
const meter = computed(() => {
  const s = share.value;
  if (s === null) return null;
  const n = Math.round(s * 100);
  if (s < NEARLY_UNEDITED) return { cls: 'bg-red-lt', icon: 'alert-triangle', text: t('{n}% changed from machine output', { n }) };
  if (s < 0.3) return { cls: 'bg-yellow-lt', icon: 'pencil', text: t('{n}% changed from machine output', { n }) };
  return { cls: 'bg-green-lt', icon: 'circle-check', text: t('{n}% changed from machine output', { n }) };
});
const busyAll = computed(() => props.section.blocks.some((b) => props.busy.has(b.id)));
const empty = computed(() => props.section.blocks.filter((b) => !props.blocks[b.id]?.text.trim() && b.kind !== 'meta' && b.kind !== 'media').map((b) => b.id));

const rows = (text: string) => Math.min(16, Math.max(3, Math.ceil(text.length / 70) + text.split('\n').length));
const unedited = (id: string) => { const s = props.blocks[id]; return !!s?.mt && s.text.trim() === s.mt.trim(); };

function blockMt(id: string) {
  const s = props.blocks[id];
  const edited = !!s?.text.trim() && s.text !== s.mt;
  if (edited && !window.confirm(t('Replace your text with a new machine translation?'))) return;
  emit('mt', [id], true);
}
function copySource(id: string, source: string) {
  const s = props.blocks[id];
  if (s.text.trim() && !window.confirm(t('Replace your text with the source text?'))) return;
  s.text = source;
  s.mt = null;
}
</script>

<template>
  <section :id="`tr-${section.id}`" class="card wi-tr-sec">
    <div class="card-header wi-tr-head">
      <h3 class="card-title" :class="{ 'is-sub': section.level > 2 }">
        <i class="ti me-2" :class="section.heading ? 'ti-section' : 'ti-file-text'"></i>{{ section.heading || t('Lead section') }}
      </h3>
      <div class="wi-tr-meta">
        <span v-if="counted.length" class="badge" :class="done === counted.length ? 'bg-green-lt' : done ? 'bg-blue-lt' : 'bg-secondary-lt'">
          <i class="ti me-1" :class="done === counted.length ? 'ti-circle-check' : 'ti-progress'"></i>{{ t('{done} of {all}', { done, all: counted.length }) }}
        </span>
        <span v-if="meter" class="badge" :class="meter.cls" :title="t('How much of the machine translation you changed')"><i class="ti me-1" :class="`ti-${meter.icon}`"></i>{{ meter.text }}</span>
        <button v-if="canMt && empty.length" type="button" class="btn btn-sm" :disabled="busyAll" @click="emit('mt', empty, false)">
          <i class="ti me-1" :class="busyAll ? 'ti-loader-2 wi-spin' : 'ti-language'"></i>{{ t('Translate section') }}
        </button>
      </div>
    </div>
    <div class="card-body wi-tr-body">
      <div v-for="b in section.blocks" :key="b.id" class="wi-tr-row" :class="[`is-${view}`, `is-${b.kind}`]">
        <div class="wi-tr-src">
          <span class="wi-tr-kind"><i class="ti me-1" :class="`ti-${KIND[b.kind][0]}`"></i>{{ t(KIND[b.kind][1]) }}</span>
          <pre v-if="wikitext || !b.readable" class="wi-tr-code">{{ b.source }}</pre>
          <p v-else class="wi-tr-read">{{ b.readable }}</p>
        </div>
        <div v-if="blocks[b.id]" class="wi-tr-dst">
          <input v-if="b.kind === 'heading'" v-model="blocks[b.id].text" class="form-control" :lang="lang" dir="auto" :placeholder="t('Translation')" :aria-label="t('Translation')" />
          <textarea v-else v-model="blocks[b.id].text" class="form-control wi-tr-text" :rows="rows(blocks[b.id].text || b.source)" :lang="lang" dir="auto" spellcheck="true" :placeholder="b.kind === 'meta' || b.kind === 'media' ? t('Left out') : t('Translation')" :aria-label="t('Translation')"></textarea>
          <div class="wi-tr-tools">
            <button v-if="canMt" type="button" class="btn btn-sm btn-ghost-secondary" :disabled="busy.has(b.id)" @click="blockMt(b.id)">
              <i class="ti me-1" :class="busy.has(b.id) ? 'ti-loader-2 wi-spin' : 'ti-language'"></i>{{ t('Machine translation') }}
            </button>
            <button type="button" class="btn btn-sm btn-ghost-secondary" @click="copySource(b.id, b.source)"><i class="ti ti-copy me-1"></i>{{ t('Copy source') }}</button>
            <button v-if="blocks[b.id].text" type="button" class="btn btn-sm btn-ghost-secondary" @click="blocks[b.id].text = ''"><i class="ti ti-eraser me-1"></i>{{ t('Clear') }}</button>
            <span v-if="unedited(b.id) && PROSE.has(b.kind) && b.kind !== 'heading'" class="badge bg-yellow-lt ms-auto"><i class="ti ti-robot me-1"></i>{{ t('Not edited yet') }}</span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wi-tr-head { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-tr-head .card-title.is-sub { font-weight: 500; }
.wi-tr-meta { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-left: auto; }
.wi-tr-body { display: flex; flex-direction: column; gap: 1rem; }
.wi-tr-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: .75rem; padding-bottom: 1rem; border-bottom: 1px solid var(--z-hair, var(--z-border)); }
.wi-tr-row:last-child { border-bottom: 0; padding-bottom: 0; }
@media (min-width: 992px) {
  .wi-tr-row.is-side { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
.wi-tr-src { min-width: 0; background: var(--z-surface-2, transparent); border-radius: var(--z-radius-sm, 6px); padding: .75rem; }
.wi-tr-kind { display: inline-flex; align-items: center; font-size: .8125rem; color: var(--z-fg-muted); margin-bottom: .25rem; }
.wi-tr-read { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; font-size: .9375rem; }
.wi-tr-code { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .8125rem; line-height: 1.5; max-height: 20rem; overflow: auto; background: transparent; color: var(--z-fg); padding: 0; }
.wi-tr-dst { min-width: 0; display: flex; flex-direction: column; gap: .5rem; }
.wi-tr-text { line-height: 1.6; font-size: .9375rem; resize: vertical; }
.wi-tr-tools { display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; }
.wi-tr-tools .btn { min-height: 40px; }
.wi-spin { animation: wi-tr-spin 1s linear infinite; }
@keyframes wi-tr-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .wi-spin { animation: none; } }
</style>
