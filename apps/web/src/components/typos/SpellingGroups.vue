<script setup lang="ts">
import { t } from '@/lib/i18n';
import type { Group } from './types';

const props = defineProps<{ groups: Group[]; picks: Record<string, string> }>();

function mostCommon() {
  for (const g of props.groups) props.picks[g.key] = g.forms[0].text;
}
function clear() {
  for (const g of props.groups) delete props.picks[g.key];
}
function pick(g: Group, v: string) {
  if (v) props.picks[g.key] = v;
  else delete props.picks[g.key];
}
</script>

<template>
  <div class="card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-arrows-shuffle me-1"></i>{{ t('Spelling consistency') }} <span class="badge bg-blue-lt ms-1">{{ groups.length }}</span></h3>
    </div>
    <div class="card-body">
      <p v-if="!groups.length" class="wi-hint"><i class="ti ti-circle-check text-green me-1"></i>{{ t('Every word is written one way.') }}</p>
      <template v-else>
        <div class="wi-actions">
          <button type="button" class="btn btn-sm" @click="mostCommon">{{ t('Use the most common form everywhere') }}</button>
          <button type="button" class="btn btn-sm" @click="clear">{{ t('Leave all') }}</button>
        </div>
        <div class="wi-sg-list">
          <fieldset v-for="g in groups" :key="g.key" class="wi-sg" :class="{ 'is-on': picks[g.key] }">
            <legend class="visually-hidden">{{ g.forms.map((f) => f.text).join(' / ') }}</legend>
            <div class="wi-sg-opts">
              <label class="wi-sg-opt">
                <input type="radio" class="form-check-input" :name="`sg-${g.key}`" :checked="!picks[g.key]" @change="pick(g, '')" />
                <span>{{ t('Leave') }}</span>
              </label>
              <label v-for="f in g.forms" :key="f.text" class="wi-sg-opt" :title="f.sample">
                <input type="radio" class="form-check-input" :name="`sg-${g.key}`" :checked="picks[g.key] === f.text" @change="pick(g, f.text)" />
                <span class="wi-sg-word">{{ f.text }}</span>
                <span class="badge bg-secondary-lt">{{ f.count }}</span>
              </label>
              <span v-if="g.sameLook" class="badge bg-orange-lt" :title="t('Looks the same but is typed with different characters.')"><i class="ti ti-eye me-1"></i>{{ t('Same look') }}</span>
            </div>
            <div class="wi-sg-sample">{{ g.forms[g.forms.length - 1].sample }}</div>
          </fieldset>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wi-sg-list { max-height: 32rem; overflow: auto; }
.wi-sg { border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; margin: 0 0 0.6rem; min-width: 0; }
.wi-sg.is-on { border-color: color-mix(in srgb, var(--wm-blue, #36c) 45%, transparent); background: color-mix(in srgb, var(--wm-blue, #36c) 5%, transparent); }
.wi-sg-opts { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 1rem; }
.wi-sg-opt { display: inline-flex; align-items: center; gap: 0.4rem; min-height: 40px; cursor: pointer; margin: 0; }
.wi-sg-word { font-size: 1.05rem; }
.wi-sg-sample { color: var(--z-fg-muted); font-size: 0.85rem; overflow-wrap: anywhere; }
</style>
