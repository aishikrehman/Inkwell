<script setup lang="ts">
import { computed } from 'vue';
import { formatDate, t } from '@/lib/i18n';
import { diffUrl, pageUrl, targetWiki } from '@/lib/wikis';
import { signed, type Rev } from './types';

const props = defineProps<{ rev: Rev; label?: string; tone?: 'green' | 'blue' | 'yellow' | 'secondary' }>();

const userLink = computed(() => (targetWiki.value && props.rev.user ? pageUrl(targetWiki.value, `User:${props.rev.user}`) : ''));
const diffLink = computed(() => (targetWiki.value ? diffUrl(targetWiki.value, props.rev.revid) : ''));
const deltaClass = computed(() => (props.rev.delta === null || props.rev.delta === 0 ? 'bg-secondary-lt' : props.rev.delta > 0 ? 'bg-green-lt' : 'bg-red-lt'));
</script>

<template>
  <div class="wi-bl-meta">
    <div class="wi-bl-meta-top">
      <span v-if="label" class="badge" :class="`bg-${tone || 'blue'}-lt`">{{ label }}</span>
      <span class="wi-bl-user"><i class="ti ti-user" aria-hidden="true"></i>
        <a v-if="userLink && !rev.userhidden" :href="userLink" target="_blank" rel="noopener">{{ rev.user }}</a>
        <span v-else class="text-secondary">{{ t('(hidden)') }}</span>
      </span>
      <span class="badge" :class="deltaClass" :title="t('Size change in bytes')">{{ signed(rev.delta) }}</span>
      <span v-if="rev.minor" class="badge bg-secondary-lt" :title="t('Minor edit')">{{ t('minor') }}</span>
    </div>
    <div class="wi-bl-when text-secondary"><i class="ti ti-clock" aria-hidden="true"></i> {{ formatDate(rev.timestamp) }}
      <a v-if="diffLink" :href="diffLink" target="_blank" rel="noopener" class="ms-2">{{ t('diff') }} <i class="ti ti-external-link" aria-hidden="true"></i></a>
    </div>
    <div class="wi-bl-sum" :class="{ 'text-secondary': !rev.comment || rev.commenthidden }">
      <i class="ti ti-message" aria-hidden="true"></i> {{ rev.commenthidden ? t('(hidden)') : rev.comment || t('No summary') }}
    </div>
    <div v-if="rev.tags.length" class="wi-bl-tags">
      <span v-for="tag in rev.tags" :key="tag" class="badge bg-purple-lt">{{ tag }}</span>
    </div>
  </div>
</template>

<style scoped>
.wi-bl-meta { display: grid; gap: .35rem; line-height: 1.5; min-width: 0; }
.wi-bl-meta-top { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-bl-user { font-weight: 600; overflow-wrap: anywhere; }
.wi-bl-when, .wi-bl-sum { font-size: .875rem; overflow-wrap: anywhere; }
.wi-bl-tags { display: flex; flex-wrap: wrap; gap: .25rem; }
</style>
