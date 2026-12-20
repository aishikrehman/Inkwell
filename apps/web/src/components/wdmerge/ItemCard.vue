<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { itemUrl, type ItemView } from './shared';

const props = defineProps<{ item: ItemView; keep: boolean; conflicts: Set<string>; shared: Set<string>; langs: string[] }>();
defineEmits<{ keep: [] }>();

const links = computed(() => Object.entries(props.item.sitelinks).sort(([a], [b]) => {
  const ca = props.conflicts.has(a) ? 0 : 1;
  const cb = props.conflicts.has(b) ? 0 : 1;
  return ca - cb || a.localeCompare(b);
}));
</script>

<template>
  <div class="card wi-item" :class="{ 'is-keep': keep }">
    <div class="card-header wi-row">
      <h3 class="card-title wi-grow"><a :href="itemUrl(item.id)" target="_blank" rel="noopener">{{ item.id }}</a></h3>
      <span v-if="item.missing" class="badge bg-red-lt">{{ t('missing') }}</span>
      <span v-else-if="item.redirectTo" class="badge bg-yellow-lt">{{ t('redirect to {id}', { id: item.redirectTo }) }}</span>
      <span v-if="keep" class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('Keep') }}</span>
      <button v-else type="button" class="btn btn-sm" :disabled="item.missing" @click="$emit('keep')">{{ t('Keep this') }}</button>
    </div>
    <div v-if="!item.missing" class="card-body">
      <dl class="wi-terms">
        <template v-for="l in langs" :key="l">
          <dt>{{ l }}</dt>
          <dd>
            <strong>{{ item.labels[l] || '—' }}</strong>
            <div class="wi-hint">{{ item.descriptions[l] || t('no description') }}</div>
            <div v-if="item.aliases[l]?.length" class="wi-hint">{{ item.aliases[l].join(' · ') }}</div>
          </dd>
        </template>
      </dl>
      <div class="wi-chips">
        <span class="badge bg-secondary-lt">{{ t('{n} statements', { n: item.statements }) }}</span>
        <span class="badge bg-secondary-lt">{{ t('{n} properties', { n: item.properties }) }}</span>
        <span class="badge bg-secondary-lt">{{ t('{n} labels', { n: item.labelCount }) }}</span>
        <span class="badge bg-secondary-lt">{{ t('{n} descriptions', { n: item.descriptionCount }) }}</span>
        <span class="badge bg-secondary-lt">{{ t('{n} sitelinks', { n: Object.keys(item.sitelinks).length }) }}</span>
      </div>
      <p v-if="item.modified" class="wi-hint">{{ t('Last edited {date}', { date: item.modified.slice(0, 10) }) }}</p>
      <ul v-if="links.length" class="list-unstyled wi-links">
        <li v-for="[site, title] in links" :key="site" :class="{ 'is-conflict': conflicts.has(site), 'is-shared': shared.has(site) }">
          <code>{{ site }}</code> {{ title }}
          <i v-if="conflicts.has(site)" class="ti ti-alert-triangle" :title="t('Conflicting sitelinks')"></i>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.wi-item.is-keep { border-color: var(--z-green); }
.wi-terms { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .25rem .75rem; margin: 0 0 .75rem; }
.wi-terms dt { font-weight: 500; color: var(--z-fg-muted); }
.wi-terms dd { margin: 0; overflow-wrap: anywhere; }
.wi-links { max-height: 16rem; overflow: auto; margin: 0; font-size: .875rem; }
.wi-links li { padding: .1rem .3rem; border-radius: 4px; overflow-wrap: anywhere; }
.wi-links li.is-conflict { background: var(--z-red-lt, #fde8e8); color: var(--z-red); }
.wi-links li.is-shared { color: var(--z-fg-muted); }
</style>
