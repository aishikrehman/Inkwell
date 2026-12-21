<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { ago, num } from '@/components/me/shared';
import SnoozeMenu from './SnoozeMenu.vue';
import { KIND, type Item } from './shared';

const props = defineProps<{ item: Item; snoozed: string | null; busy?: boolean }>();
const emit = defineEmits<{ read: []; snooze: [until: string]; wake: [] }>();

const look = computed(() => KIND[props.item.kind]);
const when = computed(() => {
  const a = ago(props.item.at);
  return a.unit === 'minute' ? t('{n} min ago', { n: a.n }) : a.unit === 'hour' ? t('{n} h ago', { n: a.n }) : t('{n} d ago', { n: a.n });
});
</script>

<template>
  <li class="wi-ib-row" :class="{ 'is-unread': !item.read }">
    <span class="wi-ib-ico wm-tint" :data-wm="look.wm" aria-hidden="true"><i :class="`ti ti-${look.icon}`"></i></span>
    <div class="wi-ib-main">
      <div class="wi-ib-line">
        <span v-if="!item.read" class="wi-ib-dot" :title="t('Unread')"><span class="wi-visually-hidden">{{ t('Unread') }}</span></span>
        <a v-if="item.link" :href="item.link" target="_blank" rel="noopener" class="wi-ib-title">{{ item.title }}</a>
        <span v-else class="wi-ib-title">{{ item.title }}</span>
      </div>
      <p v-if="item.text" class="wi-ib-text">{{ item.text }}</p>
      <div class="wi-ib-meta">
        <span class="badge" :class="`bg-${look.wm === 'red' ? 'red' : look.wm}-lt`"><i :class="`ti ti-${look.icon} me-1`"></i>{{ t(look.label) }}</span>
        <span class="badge bg-secondary-lt">{{ item.wiki }}</span>
        <span v-if="item.agent"><i class="ti ti-user me-1"></i>{{ item.agent }}</span>
        <span v-if="item.delta !== undefined && item.delta !== null" :class="item.delta > 0 ? 'wi-ib-plus' : item.delta < 0 ? 'wi-ib-minus' : ''">{{ item.delta > 0 ? '+' : '' }}{{ num(item.delta) }}</span>
        <span v-if="item.bundled">+{{ num(item.bundled) }}</span>
        <time :datetime="item.at" :title="new Date(item.at).toLocaleString()">{{ when }}</time>
        <span v-if="snoozed" class="badge bg-orange-lt"><i class="ti ti-clock-pause me-1"></i>{{ t('Snoozed') }}</span>
      </div>
    </div>
    <div class="wi-ib-acts">
      <button v-if="!item.read" type="button" class="btn btn-sm btn-ghost-secondary" :disabled="busy" :title="t('Mark as read')" @click="emit('read')">
        <i class="ti ti-check"></i><span class="wi-visually-hidden">{{ t('Mark as read') }}</span>
      </button>
      <SnoozeMenu :until="snoozed" :disabled="busy" @snooze="(u) => emit('snooze', u)" @wake="emit('wake')" />
    </div>
  </li>
</template>

<style scoped>
.wi-ib-row { display: flex; align-items: flex-start; gap: .75rem; padding: .75rem 1rem; border-top: 1px solid var(--z-border); min-width: 0; }
.wi-ib-row:first-child { border-top: 0; }
.wi-ib-row.is-unread { background: color-mix(in srgb, var(--wm-blue) 5%, transparent); }
.wi-ib-ico { flex: none; width: 2.25rem; height: 2.25rem; border-radius: 50%; display: grid; place-items: center; font-size: 1.1rem; }
.wi-ib-main { flex: 1; min-width: 0; }
.wi-ib-line { display: flex; align-items: center; gap: .4rem; min-width: 0; }
.wi-ib-dot { flex: none; width: .55rem; height: .55rem; border-radius: 50%; background: var(--wm-blue); }
.wi-ib-title { font-weight: 600; overflow-wrap: anywhere; }
.wi-ib-row:not(.is-unread) .wi-ib-title { font-weight: 500; }
.wi-ib-text { margin: .15rem 0 0; color: var(--z-fg-muted); font-size: .875rem; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.wi-ib-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .6rem; margin-top: .35rem; font-size: .8rem; color: var(--z-fg-muted); }
.wi-ib-plus { color: var(--wm-green); font-weight: 600; }
.wi-ib-minus { color: var(--wm-red); font-weight: 600; }
.wi-ib-acts { display: flex; gap: .15rem; flex: none; }
.wi-ib-acts .btn { min-width: 40px; min-height: 40px; }
</style>
