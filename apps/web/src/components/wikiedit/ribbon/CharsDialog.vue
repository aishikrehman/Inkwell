<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';

defineProps<{ open: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; insert: [text: string] }>();

const SETS: { label: string; chars: string[] }[] = [
  { label: 'Symbols', chars: [...'–—…«»“”‘’„‚‹›•·°±×÷§¶©®™€£¥₹৳¢‰′″†‡№'] },
  { label: 'Arrows', chars: [...'←→↑↓↔↕⇐⇒⇔↗↘'] },
  { label: 'Maths', chars: [...'≈≠≤≥∞√∑∏∫∂∆∇∈∉∩∪⊂⊃∀∃¬∧∨⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉½⅓¼¾'] },
  { label: 'Latin', chars: [...'áàâäãåæçéèêëíìîïñóòôöõøœßúùûüýÿÁÀÂÄÃÅÆÇÉÈÊËÍÌÎÏÑÓÒÔÖÕØŒÚÙÛÜÝāēīōūčšžłńśźżőű'] },
  { label: 'Greek', chars: [...'αβγδεζηθικλμνξοπρσςτυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'] },
  { label: 'Wiki', chars: ['&nbsp;', '&#124;', '{{!}}', '&lt;', '&gt;', '&amp;', '&#91;', '&#93;'] },
];
const set = ref(0);
const name = (c: string) => (c.length === 1 ? `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : c);
function pick(c: string) { emit('insert', c); }
</script>

<template>
  <ZModal class="we-chars" :open="open" :title="t('Special characters')" icon="omega" :primary="t('Close')" @update:open="(v: boolean) => emit('update:open', v)" @primary="emit('update:open', false)">
    <div class="we-chars-tabs" role="tablist">
      <button v-for="(s, i) in SETS" :key="s.label" type="button" role="tab" class="btn btn-sm" :class="{ active: set === i }" :aria-selected="set === i" @click="set = i">{{ t(s.label) }}</button>
    </div>
    <div class="we-chars-grid" role="tabpanel">
      <button v-for="c in SETS[set].chars" :key="c" type="button" class="we-char" :class="{ wide: c.length > 1 }" :title="name(c)" @click="pick(c)">{{ c }}</button>
    </div>
  </ZModal>
</template>

<style>
.we-chars { width: min(32rem, calc(100vw - 1rem)); }
.we-chars .z-dlg-text { white-space: normal; flex: 1 1 auto; min-width: 0; }
.we-chars-tabs { display: flex; flex-wrap: wrap; gap: .25rem; margin-bottom: .5rem; }
.we-chars-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(2.5rem, 1fr)); gap: .25rem; max-height: 16rem; overflow-y: auto; }
.we-char { min-height: 40px; border: 1px solid var(--z-border); border-radius: 8px; background: var(--z-surface); color: var(--z-fg); font-size: 1.1rem; cursor: pointer; }
.we-char.wide { grid-column: span 2; font-family: var(--z-mono, monospace); font-size: .8rem; }
.we-char:hover { background: var(--z-brand-soft); border-color: var(--z-brand); }
</style>
