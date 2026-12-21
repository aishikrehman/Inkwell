<script setup lang="ts">
import { computed, ref } from 'vue';
import type { WikiRef } from '@wi/shared';
import { t, formatDate } from '@/lib/i18n';
import { diffUrl, pageUrl } from '@/lib/wikis';

export interface MentorEdit { revid: number; parentid: number; title: string; ns: number; timestamp: string; comment: string; sizediff: number; isNew: boolean; reverted: boolean; tags: string[] }
export interface Newcomer {
  name: string; registration: string | null; editcount: number; blocked: boolean; missing: boolean; talkExists: boolean; talkTitle: string;
  lastActive: string | null; edits: MentorEdit[]; reverted: number;
}

const props = defineProps<{ user: Newcomer; wiki: WikiRef; canThank: boolean; thanked: Set<number>; busy: boolean }>();
const emit = defineEmits<{ welcome: [user: Newcomer]; message: [user: Newcomer]; thank: [user: Newcomer, edit: MentorEdit] }>();
const open = ref(false);

const contribs = computed(() => `${props.wiki.url}/wiki/Special:Contributions/${encodeURIComponent(props.user.name.replace(/ /g, '_'))}`);
const day = (v: string | null) => (v ? formatDate(v) : '–');
</script>

<template>
  <li class="list-group-item wi-mt-user">
    <div class="wi-mt-top">
      <div class="wi-mt-who">
        <a :href="contribs" target="_blank" rel="noopener" class="wi-mt-name">{{ user.name }}</a>
        <div class="wi-mt-badges">
          <span v-if="user.blocked" class="badge bg-red-lt"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span>
          <span v-if="!user.talkExists" class="badge bg-orange-lt"><i class="ti ti-message-off me-1"></i>{{ t('No talk page') }}</span>
          <span v-if="user.reverted" class="badge bg-orange-lt"><i class="ti ti-arrow-back-up me-1"></i>{{ t('{n} reverted', { n: user.reverted }) }}</span>
          <span v-if="user.editcount === 0" class="badge bg-secondary-lt"><i class="ti ti-zzz me-1"></i>{{ t('No edits yet') }}</span>
          <span v-else-if="!user.reverted && !user.blocked" class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('Editing') }}</span>
        </div>
        <small class="wi-hint d-block">{{ t('{n} edits', { n: user.editcount }) }} · {{ t('Joined {date}', { date: day(user.registration) }) }} · {{ t('Last edit {date}', { date: day(user.lastActive) }) }}</small>
      </div>
      <div class="wi-mt-acts">
        <a :href="pageUrl(wiki, user.talkTitle)" target="_blank" rel="noopener" class="btn btn-sm btn-icon" :title="t('Talk page')" :aria-label="t('Talk page')"><i class="ti ti-message"></i></a>
        <button type="button" class="btn btn-sm" :disabled="busy || user.blocked" @click="emit('welcome', user)"><i class="ti ti-hand-stop me-1"></i>{{ t('Welcome') }}</button>
        <button type="button" class="btn btn-sm" :disabled="busy" @click="emit('message', user)"><i class="ti ti-message-plus me-1"></i>{{ t('Message') }}</button>
        <button v-if="user.edits.length" type="button" class="btn btn-sm btn-icon" :aria-expanded="open" :aria-label="t('Recent edits')" :title="t('Recent edits')" @click="open = !open"><i :class="['ti', open ? 'ti-chevron-up' : 'ti-chevron-down']"></i></button>
      </div>
    </div>
    <ul v-if="open" class="wi-mt-edits">
      <li v-for="e in user.edits" :key="e.revid">
        <a :href="pageUrl(wiki, e.title)" target="_blank" rel="noopener" class="wi-mt-title">{{ e.title }}</a>
        <span v-if="e.isNew" class="badge bg-blue-lt">{{ t('New page') }}</span>
        <span v-if="e.reverted" class="badge bg-orange-lt"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reverted') }}</span>
        <span class="wi-mt-size" :class="e.sizediff < 0 ? 'text-red' : 'text-green'">{{ e.sizediff > 0 ? '+' : '' }}{{ e.sizediff }}</span>
        <small class="wi-hint wi-grow">{{ formatDate(e.timestamp) }}<template v-if="e.comment"> · {{ e.comment }}</template></small>
        <a :href="diffUrl(wiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
        <span v-if="thanked.has(e.revid)" class="badge bg-green-lt"><i class="ti ti-heart me-1"></i>{{ t('Thanked') }}</span>
        <button v-else-if="canThank" type="button" class="btn btn-sm" :disabled="busy" @click="emit('thank', user, e)"><i class="ti ti-heart me-1"></i>{{ t('Thank') }}</button>
      </li>
    </ul>
  </li>
</template>

<style scoped>
.wi-mt-user { padding: .75rem 1rem; }
.wi-mt-top { display: flex; gap: .75rem; align-items: flex-start; flex-wrap: wrap; }
.wi-mt-who { flex: 1 1 16rem; min-width: 0; }
.wi-mt-name { font-weight: 600; overflow-wrap: anywhere; margin-inline-end: .5rem; }
.wi-mt-badges { display: inline-flex; gap: .25rem; flex-wrap: wrap; vertical-align: middle; }
.wi-mt-acts { display: flex; gap: .35rem; flex-wrap: wrap; align-items: center; }
.wi-mt-acts .btn { min-height: 40px; }
.wi-mt-edits { list-style: none; margin: .6rem 0 0; padding: .5rem 0 0; border-top: 1px solid var(--z-border, rgba(0, 0, 0, .08)); display: grid; gap: .4rem; }
.wi-mt-edits li { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; min-width: 0; }
.wi-mt-title { overflow-wrap: anywhere; min-width: 0; }
.wi-mt-size { font-variant-numeric: tabular-nums; font-size: .85rem; }
.wi-grow { flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere; }
</style>
