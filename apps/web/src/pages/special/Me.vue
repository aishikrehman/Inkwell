<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import LoginCard from '@/components/LoginCard.vue';
import ContribHeatmap from '@/components/me/ContribHeatmap.vue';
import DailyGoal from '@/components/me/DailyGoal.vue';
import BadgeGrid from '@/components/me/BadgeGrid.vue';
import ActivityTimeline from '@/components/me/ActivityTimeline.vue';
import { dayKeyLocal, diffLink, hostOf, num, pageLink, shortDate, toolOf, tz, type Account, type ActivityItem, type Badge } from '@/components/me/shared';

interface Streak { today: number; current: number; best: number; active: number; total: number }
interface Summary {
  user: string;
  global: { editcount: number; registration: string | null; home: string | null; groups: string[]; locked: boolean } | null;
  accounts: Account[];
  goal: number;
  site: { total: number; tools: { tool: string; n: number }[]; wikis: number; days: Record<string, number>; recent: { id: number; tool: string; wiki: string; title: string; revid: number | null; at: string }[] };
}
interface Heat { today: string; days: Record<string, number>; wikis: { wiki: string; url: string; edits: number; capped: boolean; error?: string }[]; goal: number; streak: Streak; goalStreak: Streak }

const KEY = 'wi-me:wikis';
const chosen = ref<string[]>(readStore<string[]>(KEY, []));
watch(chosen, (v) => writeStore(KEY, v), { deep: true });

const summary = ref<Summary | null>(null);
const heat = ref<Heat | null>(null);
const badges = ref<Badge[]>([]);
const activity = ref<ActivityItem[]>([]);
const activityErrors = ref<{ wiki: string; message: string }[]>([]);
const days = ref(2);
const busy = ref({ summary: false, heat: false, badges: false, activity: false, goal: false });
const errors = ref({ summary: '', heat: '', badges: '', activity: '', goal: '' });
const picking = ref(false);

const wikisParam = () => (chosen.value.length ? `&wikis=${encodeURIComponent(chosen.value.join(','))}` : '');

async function run<K extends keyof typeof busy.value>(k: K, fn: () => Promise<void>) {
  busy.value[k] = true;
  errors.value[k] = '';
  try { await fn(); } catch (e) { errors.value[k] = errText(e); } finally { busy.value[k] = false; }
}

const loadSummary = () => run('summary', async () => { summary.value = await get<Summary>(`/api/me/summary?tz=${tz()}`); });
const loadHeat = (refresh = false) => run('heat', async () => { heat.value = await get<Heat>(`/api/me/heatmap?tz=${tz()}${wikisParam()}${refresh ? '&refresh=1' : ''}`); });
const loadBadges = () => run('badges', async () => { badges.value = (await get<{ badges: Badge[] }>(`/api/me/achievements?tz=${tz()}`)).badges; });
const loadActivity = () => run('activity', async () => {
  const r = await get<{ items: ActivityItem[]; errors: { wiki: string; message: string }[] }>(`/api/me/activity?days=${days.value}${wikisParam()}`);
  activity.value = r.items;
  activityErrors.value = r.errors;
});

function loadAll(refresh = false) {
  if (!boot.user) return;
  void loadSummary();
  void loadHeat(refresh);
  void loadBadges();
  void loadActivity();
}

async function saveGoal(n: number) {
  await run('goal', async () => {
    await post('/api/me/goal', { dailyGoal: n });
    if (summary.value) summary.value.goal = n;
    await Promise.all([loadHeat(), loadBadges()]);
  });
}

function toggleWiki(w: string) {
  chosen.value = chosen.value.includes(w) ? chosen.value.filter((x) => x !== w) : [...chosen.value, w].slice(0, 12);
}
function applyWikis() {
  picking.value = false;
  void loadHeat();
  void loadActivity();
}

const accounts = computed(() => summary.value?.accounts.filter((a) => a.editcount > 0) || []);
const included = computed(() => heat.value?.wikis || []);
const heatErrors = computed(() => included.value.filter((w) => w.error));
const capped = computed(() => included.value.some((w) => w.capped));
const goalToday = computed(() => heat.value?.goalStreak.today ?? 0);
const initial = computed(() => (summary.value?.user || boot.user?.username || '?').charAt(0).toUpperCase());
const years = computed(() => {
  const r = summary.value?.global?.registration;
  return r ? Math.max(0, Math.floor((Date.now() - Date.parse(r)) / (365.25 * 86_400_000))) : null;
});
const stats = computed(() => {
  const s = summary.value;
  const h = heat.value;
  return [
    { icon: 'pencil', wm: 'blue', value: s?.global ? num(s.global.editcount) : '—', label: 'edits on all wikis' },
    { icon: 'world', wm: 'green', value: s ? num(s.accounts.filter((a) => a.editcount > 0).length) : '—', label: 'wikis edited' },
    { icon: 'calendar-check', wm: 'blue', value: h ? num(h.streak.active) : '—', label: 'active days this year' },
    { icon: 'feather', wm: 'red', value: s ? num(s.site.total) : '—', label: 'edits with {site}' },
  ] as const;
});
const toolMax = computed(() => Math.max(1, ...(summary.value?.site.tools.map((x) => x.n) || [1])));
const urlOf = (wiki: string) => summary.value?.accounts.find((a) => a.wiki === wiki)?.url || '';

onMounted(() => loadAll());
watch(() => boot.user, () => loadAll());
watch(days, () => loadActivity());
</script>

<template>
  <LoginCard v-if="!boot.user" :what="t('Log in to see your dashboard.')" />
  <div v-else class="wi-tool wi-me" data-wm="blue">
    <div class="card">
      <div class="card-body wi-me-head">
        <span class="wi-me-avatar wm-tint" aria-hidden="true">{{ initial }}</span>
        <div class="wi-me-who">
          <h2 class="wi-me-name">{{ summary?.user || boot.user.username }}</h2>
          <div class="wi-me-sub">
            <span v-if="summary?.global?.home" class="badge bg-secondary-lt"><i class="ti ti-home me-1"></i>{{ summary.global.home }}</span>
            <span v-if="years !== null" class="badge bg-secondary-lt"><i class="ti ti-cake me-1"></i>{{ t('{n} years', { n: years }) }}</span>
            <span v-if="summary?.global?.locked" class="badge bg-red-lt"><i class="ti ti-lock me-1"></i>{{ t('Locked') }}</span>
          </div>
        </div>
        <div class="btn-list ms-auto">
          <router-link to="/wiki/Special:Inbox" class="btn"><i class="ti ti-inbox me-1"></i>{{ t('Inbox') }}</router-link>
          <button type="button" class="btn" :disabled="busy.heat || busy.summary" @click="loadAll(true)"><i class="ti ti-refresh me-1" :class="{ 'wi-spin': busy.heat }"></i>{{ t('Refresh') }}</button>
        </div>
      </div>
      <div class="wi-me-stats">
        <div v-for="s in stats" :key="s.label" class="wi-me-stat">
          <span class="wi-me-stat-ico wm-tint" :data-wm="s.wm" aria-hidden="true"><i :class="`ti ti-${s.icon}`"></i></span>
          <span><b>{{ s.value }}</b><small>{{ t(s.label) }}</small></span>
        </div>
      </div>
      <div v-if="errors.summary" class="card-body pt-0"><p class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ errors.summary }}</span></p></div>
    </div>

    <div class="row g-3">
      <div class="col-12 col-xl-8 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-calendar-stats me-2"></i>{{ t('Contributions') }}</h3>
            <span v-if="heat" class="badge bg-blue-lt">{{ t('{n} edits in the last year', { n: num(heat.streak.total) }) }}{{ capped ? '+' : '' }}</span>
            <button type="button" class="btn btn-sm ms-auto" :aria-expanded="picking" @click="picking = !picking"><i class="ti ti-world me-1"></i>{{ t('Wikis') }} ({{ included.length }})</button>
          </div>
          <div v-if="picking" class="card-body wi-me-pick">
            <p class="wi-hint mb-2">{{ chosen.length ? t('{n} chosen', { n: chosen.length }) : t('Your wikis with the most edits') }}</p>
            <div class="wi-me-chips">
              <button v-for="a in accounts.slice(0, 60)" :key="a.wiki" type="button" class="btn btn-sm" :class="chosen.includes(a.wiki) ? 'btn-primary' : ''" :aria-pressed="chosen.includes(a.wiki)" @click="toggleWiki(a.wiki)">
                <i v-if="chosen.includes(a.wiki)" class="ti ti-check me-1"></i>{{ hostOf(a.url) }} <span class="wi-me-chip-n">{{ num(a.editcount) }}</span>
              </button>
            </div>
            <div class="wi-actions mb-0">
              <button type="button" class="btn btn-primary" @click="applyWikis"><i class="ti ti-check me-1"></i>{{ t('Show') }}</button>
              <button v-if="chosen.length" type="button" class="btn" @click="chosen = []">{{ t('Reset') }}</button>
            </div>
          </div>
          <div class="card-body">
            <p v-if="errors.heat" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ errors.heat }}</span></p>
            <p v-else-if="!heat && busy.heat" class="wi-hint"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Counting your edits…') }}</p>
            <ContribHeatmap v-if="heat" :days="heat.days" :today="heat.today" :site="summary?.site.days" :busy="busy.heat" />
            <div v-if="heat" class="wi-me-wikis">
              <span v-for="w in included" :key="w.wiki" class="badge" :class="w.error ? 'bg-red-lt' : 'bg-secondary-lt'" :title="w.error || ''">
                <i v-if="w.error" class="ti ti-alert-triangle me-1"></i>{{ w.wiki }} · {{ num(w.edits) }}{{ w.capped ? '+' : '' }}
              </span>
            </div>
            <p v-if="heatErrors.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Could not read: {list}', { list: heatErrors.map((w) => w.wiki).join(', ') }) }}</span></p>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-target-arrow me-2"></i>{{ t('Daily goal') }}</h3></div>
          <div class="card-body">
            <DailyGoal v-if="heat && summary" :today="goalToday" :goal="summary.goal" :current="heat.goalStreak.current" :best="heat.goalStreak.best" :saving="busy.goal" @save="saveGoal" />
            <p v-else class="wi-hint"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Loading…') }}</p>
            <p v-if="errors.goal" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ errors.goal }}</span></p>
            <p v-if="heat" class="wi-hint small mt-3"><i class="ti ti-flame me-1"></i>{{ t('Any edit: {n}-day streak, best {best}', { n: heat.streak.current, best: heat.streak.best }) }}</p>
          </div>
        </div>
        <div class="card" data-wm="red">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-feather me-2"></i>{{ t('With {site}') }}</h3>
            <router-link to="/wiki/Special:MyEdits" class="btn btn-sm ms-auto"><i class="ti ti-history me-1"></i>{{ t('My edits') }}</router-link>
          </div>
          <div v-if="summary && !summary.site.total" class="card-body"><p class="wi-hint">{{ t('No edits yet.') }}</p></div>
          <div v-else-if="summary" class="card-body">
            <ul class="wi-me-tools">
              <li v-for="x in summary.site.tools.slice(0, 6)" :key="x.tool">
                <span class="wi-me-tool-name"><i :class="`ti ti-${toolOf(x.tool).icon} me-1`"></i>{{ t(toolOf(x.tool).name) }}</span>
                <span class="wi-me-tool-bar" aria-hidden="true"><span :style="{ width: `${Math.round((100 * x.n) / toolMax)}%` }"></span></span>
                <b>{{ num(x.n) }}</b>
              </li>
            </ul>
            <ul class="wi-me-recent">
              <li v-for="r in summary.site.recent" :key="r.id">
                <a v-if="urlOf(r.wiki)" :href="r.revid ? diffLink(urlOf(r.wiki), r.revid) : pageLink(urlOf(r.wiki), r.title)" target="_blank" rel="noopener">{{ r.title }}</a>
                <span v-else>{{ r.title }}</span>
                <small>{{ r.wiki }} · {{ shortDate(r.at) }}</small>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>

    <div class="row g-3">
      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-timeline me-2"></i>{{ t('Activity') }}</h3>
            <select v-model.number="days" class="form-select form-select-sm wi-me-days ms-auto" :aria-label="t('Days')">
              <option :value="1">{{ t('Last 24 hours') }}</option>
              <option :value="2">{{ t('Last 2 days') }}</option>
              <option :value="7">{{ t('Last 7 days') }}</option>
              <option :value="14">{{ t('Last 14 days') }}</option>
            </select>
          </div>
          <div class="card-body">
            <p v-if="errors.activity" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ errors.activity }}</span></p>
            <p v-else-if="busy.activity && !activity.length" class="wi-hint"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Loading…') }}</p>
            <ActivityTimeline v-else :items="activity" :today="dayKeyLocal(new Date())" />
            <p v-if="activityErrors.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Could not read: {list}', { list: activityErrors.map((e) => e.wiki).join(', ') }) }}</span></p>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-5 wi-col">
        <div class="card" data-wm="green">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-award me-2"></i>{{ t('Achievements') }}</h3></div>
          <div class="card-body">
            <p v-if="errors.badges" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ errors.badges }}</span></p>
            <p v-else-if="busy.badges && !badges.length" class="wi-hint"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Loading…') }}</p>
            <BadgeGrid v-else :badges="badges" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-me-head { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; }
.wi-me-avatar { width: 3.5rem; height: 3.5rem; border-radius: 50%; display: grid; place-items: center; font-size: 1.5rem; font-weight: 700; flex: none; }
.wi-me-who { min-width: 0; }
.wi-me-name { margin: 0; font-size: 1.35rem; overflow-wrap: anywhere; }
.wi-me-sub { display: flex; flex-wrap: wrap; gap: .35rem; margin-top: .3rem; }
.wi-me-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); border-top: 1px solid var(--z-border); }
.wi-me-stat { display: flex; align-items: center; gap: .65rem; padding: .85rem 1rem; min-width: 0; }
.wi-me-stat + .wi-me-stat { border-inline-start: 1px solid var(--z-border); }
.wi-me-stat-ico { width: 2.25rem; height: 2.25rem; border-radius: .6rem; display: grid; place-items: center; font-size: 1.15rem; flex: none; }
.wi-me-stat b { display: block; font-size: 1.2rem; line-height: 1.2; }
.wi-me-stat small { color: var(--z-fg-muted); font-size: .8rem; }
.wi-me-pick { border-bottom: 1px solid var(--z-border); background: var(--z-surface-2); }
.wi-me-chips { display: flex; flex-wrap: wrap; gap: .4rem; max-height: 14rem; overflow-y: auto; }
.wi-me-chip-n { margin-inline-start: .35rem; opacity: .75; font-size: .75rem; }
.wi-me-wikis { display: flex; flex-wrap: wrap; gap: .35rem; margin-top: .75rem; }
.wi-me-tools { list-style: none; margin: 0 0 1rem; padding: 0; display: flex; flex-direction: column; gap: .45rem; }
.wi-me-tools li { display: grid; grid-template-columns: minmax(0, 9rem) 1fr auto; align-items: center; gap: .6rem; font-size: .875rem; }
.wi-me-tool-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-me-tool-bar { height: .5rem; border-radius: 1rem; background: var(--z-surface-2); overflow: hidden; }
.wi-me-tool-bar span { display: block; height: 100%; background: color-mix(in srgb, var(--wm-red) 55%, transparent); border-radius: 1rem; }
.wi-me-recent { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .4rem; border-top: 1px solid var(--z-border); padding-top: .75rem; }
.wi-me-recent li { display: flex; flex-direction: column; min-width: 0; }
.wi-me-recent a, .wi-me-recent span { overflow-wrap: anywhere; font-size: .875rem; }
.wi-me-recent small { color: var(--z-fg-muted); font-size: .78rem; }
.wi-me-days { width: auto; }
.wi-spin { animation: wi-me-spin 1s linear infinite; }
@keyframes wi-me-spin { to { transform: rotate(360deg); } }
@media (max-width: 575px) { .wi-me-stat + .wi-me-stat { border-inline-start: 0; border-top: 1px solid var(--z-border); } }
@media (prefers-reduced-motion: reduce) { .wi-spin { animation: none; } }
</style>
