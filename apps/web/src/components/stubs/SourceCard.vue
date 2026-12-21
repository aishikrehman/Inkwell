<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import ZFold from '@/components/z/ZFold.vue';
import { articleUrl, bytes, type StubSection, type StubSource } from './types';

const props = defineProps<{ src: StubSource; max: number; own: number; translate: (src: StubSource, sec: StubSection | null) => Record<string, string> }>();
const emit = defineEmits<{ translate: [src: StubSource] }>();
const open = ref(false);
const share = computed(() => Math.max(2, Math.round((props.src.size / Math.max(1, props.max)) * 100)));
const times = computed(() => (props.own ? Math.round(props.src.size / props.own) : 0));
const big = computed(() => Math.max(1, ...(props.src.sections || []).map((s) => s.size || 0)));
</script>

<template>
  <ZFold v-model="open" icon="world">
    <template #title>
      <span class="wi-src-head">
        <span class="badge bg-blue-lt wi-src-lang">{{ src.lang }}</span>
        <span class="wi-src-title">{{ src.title }}</span>
      </span>
    </template>
    <template #description>
      <span class="wi-src-meta">
        <strong>{{ bytes(src.size) }}</strong>
        <span v-if="times > 1" class="badge bg-green-lt"><i class="ti ti-trending-up me-1"></i>{{ t('{n}× longer', { n: times }) }}</span>
        <span v-if="src.sections" class="text-secondary">{{ t('{n} sections', { n: src.sections.length }) }}</span>
      </span>
      <span class="wi-src-bar" aria-hidden="true"><span :style="{ width: share + '%' }"></span></span>
    </template>

    <div class="wi-src-actions">
      <a :href="articleUrl(src.url, src.title)" target="_blank" rel="noopener" class="btn btn-sm"><i class="ti ti-book me-1"></i>{{ t('Read') }}</a>
      <router-link :to="{ path: '/tool/translate', query: translate(src, null) }" class="btn btn-sm" @click="emit('translate', src)"><i class="ti ti-language me-1"></i>{{ t('Translate') }}</router-link>
    </div>

    <p v-if="src.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ src.error }}</span></p>
    <p v-else-if="!src.sections?.length" class="text-secondary mb-0">{{ t('No sections.') }}</p>
    <ul v-else class="wi-src-outline">
      <li v-if="src.lead" class="wi-src-sec">
        <span class="wi-src-name text-secondary">{{ t('Lead') }}</span>
        <span class="wi-src-size">{{ bytes(src.lead) }}</span>
        <span class="wi-src-links">
          <router-link :to="{ path: '/tool/translate', query: { ...translate(src, null), section: '0' } }" class="btn btn-sm btn-ghost-secondary" :title="t('Translate this section')" @click="emit('translate', src)"><i class="ti ti-language"></i><span class="visually-hidden">{{ t('Translate this section') }}</span></router-link>
        </span>
      </li>
      <li v-for="s in src.sections" :key="s.index + s.anchor" class="wi-src-sec" :style="{ paddingInlineStart: (s.level - 1) * 1 + 'rem' }">
        <span class="wi-src-name"><span class="text-secondary">{{ s.number }}</span> {{ s.heading }}</span>
        <span class="wi-src-size">
          <span v-if="s.size !== null" class="wi-src-mini" aria-hidden="true"><span :style="{ width: Math.max(4, Math.round((s.size / big) * 100)) + '%' }"></span></span>
          {{ bytes(s.size) }}
        </span>
        <span class="wi-src-links">
          <a :href="articleUrl(src.url, src.title, s.anchor)" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary" :title="t('Read')"><i class="ti ti-external-link"></i><span class="visually-hidden">{{ t('Read') }}</span></a>
          <router-link v-if="/^\d+$/.test(s.index)" :to="{ path: '/tool/translate', query: translate(src, s) }" class="btn btn-sm btn-ghost-secondary" :title="t('Translate this section')" @click="emit('translate', src)"><i class="ti ti-language"></i><span class="visually-hidden">{{ t('Translate this section') }}</span></router-link>
        </span>
      </li>
    </ul>
  </ZFold>
</template>

<style scoped>
.wi-src-head { display: inline-flex; gap: .5rem; align-items: center; min-width: 0; }
.wi-src-lang { text-transform: lowercase; min-width: 2.5rem; justify-content: center; }
.wi-src-title { overflow-wrap: anywhere; }
.wi-src-meta { display: inline-flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-src-bar { display: block; height: 6px; border-radius: 3px; background: var(--z-line, #eaecf0); margin-top: .35rem; overflow: hidden; }
.wi-src-bar > span { display: block; height: 100%; background: var(--wm-blue, #36c); opacity: .55; border-radius: 3px; }
.wi-src-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: .75rem; }
.wi-src-outline { list-style: none; margin: 0; padding: 0; }
.wi-src-sec { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: .5rem; align-items: center; padding: .25rem 0; border-bottom: 1px solid var(--z-line, #eaecf0); line-height: 1.5; }
.wi-src-sec:last-child { border-bottom: 0; }
.wi-src-name { overflow-wrap: anywhere; }
.wi-src-size { display: inline-flex; align-items: center; gap: .4rem; font-size: .875rem; white-space: nowrap; }
.wi-src-mini { display: inline-block; width: 3.5rem; height: 5px; border-radius: 3px; background: var(--z-line, #eaecf0); overflow: hidden; }
.wi-src-mini > span { display: block; height: 100%; background: var(--wm-green, #14866d); opacity: .6; }
.wi-src-links { display: inline-flex; gap: .125rem; }
.wi-src-links .btn { min-width: 40px; min-height: 40px; }
</style>
