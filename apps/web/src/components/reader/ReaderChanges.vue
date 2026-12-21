<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readHref } from '@/lib/reader';
import ZEmpty from '@/components/z/ZEmpty.vue';

interface Change { title: string; ns: number; user: string; timestamp: string; comment: string; size: number; delta: number; revid: number; oldid: number; type: 'edit' | 'new' | 'log'; minor: boolean; bot: boolean }

const props = defineProps<{ host: string; kind: 'recent' | 'new' | 'contribs'; user?: string; userNs?: string; specialNs?: string }>();

const changes = ref<Change[]>([]);
const cont = ref<string | null>(null);
const busy = ref(false);
const error = ref('');
const bots = ref(false);
const userInput = ref(props.user || '');
let seq = 0;

const special = computed(() => props.specialNs || 'Special');
const userPage = (u: string) => readHref(props.host, `${props.userNs || 'User'}:${u}`);
const contribsOf = (u: string) => readHref(props.host, `${special.value}:Contributions/${u}`);

async function load(more = false) {
  const n = ++seq;
  if (props.kind === 'contribs' && !props.user) { changes.value = []; return; }
  busy.value = true;
  error.value = '';
  const p = new URLSearchParams({ host: props.host });
  if (props.kind === 'contribs') p.set('user', props.user || '');
  if (props.kind === 'new') p.set('new', '1');
  if (bots.value) p.set('bots', '1');
  if (more && cont.value) p.set('cont', cont.value);
  try {
    const r = await get<{ changes: Change[]; cont: string | null }>(`/api/mirror/${props.kind === 'contribs' ? 'contribs' : 'recent'}?${p}`);
    if (n !== seq) return;
    changes.value = more ? [...changes.value, ...r.changes] : r.changes;
    cont.value = r.cont;
  } catch (e) {
    if (n === seq) error.value = errText(e);
  } finally {
    if (n === seq) busy.value = false;
  }
}

const groups = computed(() => {
  const out: { day: string; rows: Change[] }[] = [];
  for (const c of changes.value) {
    const day = c.timestamp ? new Date(c.timestamp).toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' }) : '';
    if (!out.length || out[out.length - 1].day !== day) out.push({ day, rows: [] });
    out[out.length - 1].rows.push(c);
  }
  return out;
});

const time = (s: string) => (s ? new Date(s).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }) : '');
const delta = (d: number) => (d > 0 ? `+${d.toLocaleString()}` : d.toLocaleString());

watch(() => [props.host, props.kind, props.user, bots.value], () => { cont.value = null; void load(); }, { immediate: true });
</script>

<template>
  <div class="card rc">
    <div class="rc-bar">
      <form v-if="kind === 'contribs'" class="rc-user" @submit.prevent="$router.push(contribsOf(userInput.trim()))">
        <i class="ti ti-user" aria-hidden="true"></i>
        <input v-model="userInput" class="form-control form-control-sm" type="search" :placeholder="t('User name')" :aria-label="t('User name')" />
        <button type="submit" class="btn btn-sm btn-primary" :disabled="!userInput.trim()">{{ t('Show') }}</button>
      </form>
      <label v-else class="form-check form-switch m-0 rc-switch"><input v-model="bots" class="form-check-input" type="checkbox" role="switch" /><span class="form-check-label">{{ t('Show bots') }}</span></label>
      <span class="wi-grow"></span>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="load()"><i class="ti ti-refresh" aria-hidden="true"></i> {{ t('Refresh') }}</button>
    </div>
    <div v-if="error" class="alert alert-danger m-3">{{ error }}</div>
    <ZEmpty v-else-if="!busy && !changes.length" icon="list-search" :title="kind === 'contribs' && !user ? t('Enter a user name') : t('Nothing here yet')" />
    <div v-for="g in groups" :key="g.day" class="rc-day">
      <h3 class="rc-dayname">{{ g.day }}</h3>
      <ul class="rc-list">
        <li v-for="c in g.rows" :key="c.revid + c.title" class="rc-row">
          <span class="rc-time">{{ time(c.timestamp) }}</span>
          <span class="rc-main">
            <span class="rc-line">
              <span v-if="c.type === 'new'" class="rc-flag is-new" :title="t('New page')">N</span>
              <span v-if="c.minor" class="rc-flag" :title="t('Minor edit')">m</span>
              <span v-if="c.bot" class="rc-flag" :title="t('Bot')">b</span>
              <router-link :to="readHref(host, c.title)" class="rc-title">{{ c.title }}</router-link>
              <router-link v-if="c.oldid" :to="readHref(host, c.title, { diff: String(c.revid), oldid: String(c.oldid) })" class="rc-link">{{ t('diff') }}</router-link>
              <router-link :to="readHref(host, c.title, { action: 'history' })" class="rc-link">{{ t('history') }}</router-link>
              <span class="rc-delta" :class="c.delta > 0 ? 'is-up' : c.delta < 0 ? 'is-down' : ''">{{ delta(c.delta) }}</span>
            </span>
            <span class="rc-line rc-sub">
              <template v-if="kind !== 'contribs'">
                <router-link :to="userPage(c.user)" class="rc-user-link"><i class="ti ti-user" aria-hidden="true"></i>{{ c.user }}</router-link>
                <router-link :to="contribsOf(c.user)" class="rc-link">{{ t('contributions') }}</router-link>
              </template>
              <span v-if="c.comment" class="rc-comment">{{ c.comment }}</span>
            </span>
          </span>
        </li>
      </ul>
    </div>
    <div class="rc-more">
      <span v-if="busy" class="spinner-border spinner-border-sm" role="status" :aria-label="t('Loading…')"></span>
      <button v-else-if="cont" type="button" class="btn btn-sm" @click="load(true)">{{ t('Load more') }}</button>
    </div>
  </div>
</template>

<style>
.rc-bar { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; padding: .7rem 1rem; border-bottom: 1px solid var(--z-border); }
.rc-switch { display: flex; align-items: center; gap: .45rem; }
.rc-user { display: flex; align-items: center; gap: .45rem; flex: 1 1 18rem; max-width: 28rem; }
.rc-user .ti { color: var(--z-fg-muted); }
.rc-day { padding: .2rem 0; }
.rc-dayname { margin: 0; padding: .6rem 1rem .3rem; font-size: .85rem; font-weight: 600; color: var(--z-fg-muted); }
.rc-list { list-style: none; margin: 0; padding: 0 .5rem .4rem; }
.rc-row { display: flex; gap: .75rem; padding: .45rem .5rem; border-radius: 10px; }
.rc-row:hover { background: var(--z-hover); }
.rc-time { flex: none; width: 3.2rem; font-size: .82rem; color: var(--z-fg-muted); padding-top: .1rem; font-variant-numeric: tabular-nums; }
.rc-main { display: flex; flex-direction: column; gap: .15rem; min-width: 0; flex: 1 1 auto; }
.rc-line { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.rc-title { font-weight: 600; overflow-wrap: anywhere; }
.rc-link { font-size: .82rem; color: var(--z-fg-muted); }
.rc-flag { display: inline-grid; place-items: center; min-width: 1.2rem; height: 1.2rem; padding: 0 .2rem; border-radius: 5px; background: var(--z-surface-2); border: 1px solid var(--z-border); font-size: .72rem; font-weight: 700; color: var(--z-fg-muted); }
.rc-flag.is-new { background: #e6f4ea; border-color: #a8dab5; color: #137333; }
html.z-theme-dark .rc-flag.is-new { background: #1e3a2a; border-color: #2d5a3d; color: #81c995; }
.rc-delta { font-size: .8rem; font-variant-numeric: tabular-nums; color: var(--z-fg-muted); }
.rc-delta.is-up { color: #137333; }
.rc-delta.is-down { color: #c5221f; }
html.z-theme-dark .rc-delta.is-up { color: #81c995; }
html.z-theme-dark .rc-delta.is-down { color: #f28b82; }
.rc-sub { font-size: .85rem; color: var(--z-fg-muted); }
.rc-user-link { display: inline-flex; align-items: center; gap: .2rem; }
.rc-comment { font-style: italic; overflow-wrap: anywhere; }
.rc-more { display: flex; justify-content: center; padding: .6rem; }
</style>
