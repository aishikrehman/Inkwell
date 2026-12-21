<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { boot, get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { target } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import ChangePanel from '@/components/patrol/ChangePanel.vue';
import { age, DEFAULT_FILTERS, fromRc, fromStream, LEVEL_BADGE, matches, NS_CHOICES, riskTone, useScorer, useStream, type Change, type Filters } from '@/components/patrol/patrol';

const KEY = 'wi-settings:patrol';
const f = reactive<Filters>({ ...DEFAULT_FILTERS, ...readStore<Partial<Filters>>(KEY, {}) });
watch(f, (v) => writeStore(KEY, v), { deep: true });

const MAX = 300;
const items = ref<Change[]>([]);
const selected = ref<string | null>(null);
const paused = ref(false);
const error = ref('');
const loading = ref(false);
const canPatrol = ref<boolean | null>(null);
const now = ref(Date.now());
const clock = window.setInterval(() => { now.value = Date.now(); }, 15_000);
let poller: number | undefined;
onBeforeUnmount(() => { window.clearInterval(clock); window.clearInterval(poller); });

const ownKey = () => `wi-patrol-warnings:${target.value}`;
const ownWarnings = ref(readStore<string>(ownKey(), ''));
watch(ownWarnings, (v) => { if (target.value) writeStore(ownKey(), v); });
const site = reactive<{ warnings: { label: string; template: string }[]; summaries: string[]; page: string; exists: boolean }>({ warnings: [], summaries: [], page: '', exists: false });

const warnings = computed(() => {
  const mine = ownWarnings.value.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [label, template] = l.includes('=') ? l.split(/=(.*)/s).map((x) => x.trim()) : [l, l];
    return { label: label || template, template: template || label };
  });
  const seen = new Set<string>();
  return [...site.warnings, ...mine].filter((w) => !seen.has(w.template) && seen.add(w.template));
});

const scorer = useScorer(() => target.value);
const stream = useStream((e) => {
  if (e.wiki !== target.value) return;
  if (e.type === 'edit' || e.type === 'new') for (const it of items.value) if (it.title === e.title && it.revid !== e.revision?.new && Date.parse(it.timestamp) < e.timestamp * 1000) it.stale = true;
  if (paused.value) return;
  const c = fromStream(e);
  if (!c || !matches({ ...c, level: c.level || null }, { ...f, who: f.who === 'new' ? 'registered' : f.who }, boot.user?.username || null)) return;
  add([c], true);
});

function add(list: Change[], front: boolean) {
  const have = new Set(items.value.map((i) => i.revid));
  const fresh = list.filter((c) => !have.has(c.revid));
  if (!fresh.length) return;
  items.value = front ? [...fresh, ...items.value] : [...items.value, ...fresh];
  if (items.value.length > MAX) items.value = items.value.filter((x, i) => i < MAX || x.key === selected.value);
  scorer.later(fresh.map((c) => items.value.find((x) => x.key === c.key)!).filter(Boolean));
}

function query(): string {
  const p = new URLSearchParams({ wiki: target.value, ns: f.ns, who: f.who, types: [f.edits && 'edit', f.created && 'new'].filter(Boolean).join('|') || 'edit', limit: '100' });
  if (f.unpatrolled) p.set('unpatrolled', '1');
  if (f.hideMinor) p.set('hideMinor', '1');
  if (f.tag.trim()) p.set('tag', f.tag.trim());
  if (f.minSize) p.set('minSize', String(f.minSize));
  if (boot.user) p.set('exclude', boot.user.username);
  return p.toString();
}

async function poll() {
  if (!target.value || paused.value || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const r = await get<{ items: any[]; canPatrol: boolean }>(`/api/patrol/rc?${query()}`);
    canPatrol.value = r.canPatrol;
    add(r.items.map(fromRc).filter((c) => matches(c, f, boot.user?.username || null)), true);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function start() {
  window.clearInterval(poller);
  stream.close();
  items.value = [];
  selected.value = null;
  if (!target.value) return;
  void poll();
  if (f.mode === 'stream' && !f.unpatrolled && f.who !== 'new') stream.connect();
  else poller = window.setInterval(poll, Math.max(10, f.interval) * 1000);
}

async function loadSite() {
  Object.assign(site, { warnings: [], summaries: [], page: '', exists: false });
  if (!target.value) return;
  try {
    const r = await get<{ page: string; exists: boolean; config: { warnings: { label: string; template: string }[]; summaries: string[] } }>(`/api/patrol/config?wiki=${encodeURIComponent(target.value)}`);
    Object.assign(site, { warnings: r.config.warnings, summaries: r.config.summaries, page: r.page, exists: r.exists });
  } catch {}
}

watch(target, () => { ownWarnings.value = readStore<string>(ownKey(), ''); loadSite(); start(); }, { immediate: true });
watch(() => [f.mode, f.ns, f.who, f.edits, f.created, f.unpatrolled, f.hideMinor, f.tag, f.minSize, f.interval], start);

const shown = computed(() => {
  let list = items.value.filter((c) => c.key === selected.value || (matches(c, f, boot.user?.username || null) && (!f.minRisk || c.risk === undefined || c.risk === null || c.risk >= f.minRisk)));
  if (f.sort === 'risk') list = [...list].sort((a, b) => (b.risk ?? -1) - (a.risk ?? -1));
  return list;
});
const current = computed(() => items.value.find((c) => c.key === selected.value) || null);
const index = computed(() => shown.value.findIndex((c) => c.key === selected.value));
const position = computed(() => (index.value >= 0 ? `${index.value + 1} / ${shown.value.length}` : ''));
const liveLabel = computed(() => {
  if (paused.value) return [t('Paused'), 'bg-secondary-lt', 'player-pause'];
  if (f.mode === 'stream' && stream.status.value !== 'off') {
    return stream.status.value === 'live' ? [t('Live'), 'bg-green-lt', 'broadcast'] : stream.status.value === 'connecting' ? [t('Connecting…'), 'bg-blue-lt', 'loader-2'] : [t('Reconnecting…'), 'bg-yellow-lt', 'plug-connected-x'];
  }
  return [t('Every {n} s', { n: Math.max(10, f.interval) }), 'bg-blue-lt', 'refresh'];
});

function move(d: number) {
  const l = shown.value;
  if (!l.length) return;
  const i = index.value < 0 ? 0 : Math.min(l.length - 1, Math.max(0, index.value + d));
  selected.value = l[i].key;
  document.querySelector(`[data-key="${CSS.escape(l[i].key)}"]`)?.scrollIntoView({ block: 'nearest' });
}
function acted() { if (f.autoNext) move(1); }
function clear() { items.value = items.value.filter((c) => c.key === selected.value); }
</script>

<template>
  <div class="wi-tool wi-patrol">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-filter me-1"></i>{{ t('Filters') }}</h3>
            <div class="card-actions"><span class="badge" :class="liveLabel[1]"><i :class="`ti ti-${liveLabel[2]} me-1`"></i>{{ liveLabel[0] }}</span></div>
          </div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('Source')" :help="t('Live uses Wikimedia EventStreams in your browser. Polling asks the wiki every few seconds and is needed for the unpatrolled and new-user filters.')">
                <select v-model="f.mode" class="form-select">
                  <option value="stream">{{ t('Live') }}</option>
                  <option value="poll">{{ t('Polling') }}</option>
                </select>
              </ZField>
              <ZField :label="t('Namespace')">
                <select v-model="f.ns" class="form-select"><option v-for="n in NS_CHOICES" :key="n.value" :value="n.value">{{ t(n.label) }}</option></select>
              </ZField>
            </div>
            <div class="wi-two">
              <ZField :label="t('Editors')">
                <select v-model="f.who" class="form-select">
                  <option value="all">{{ t('Everyone') }}</option>
                  <option value="anon">{{ t('Unregistered') }}</option>
                  <option value="new">{{ t('Newcomers') }}</option>
                  <option value="registered">{{ t('Registered') }}</option>
                </select>
              </ZField>
              <ZField :label="t('Revert risk')" :help="t('Wikimedia’s revert-risk model (Lift Wing). Only Wikipedias have scores.')">
                <select v-model.number="f.minRisk" class="form-select">
                  <option :value="0">{{ t('Any') }}</option>
                  <option :value="0.5">≥ 50%</option>
                  <option :value="0.7">≥ 70%</option>
                  <option :value="0.85">≥ 85%</option>
                </select>
              </ZField>
            </div>
            <div class="wi-pt-checks">
              <label class="form-check"><input v-model="f.edits" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Edits') }}</span></label>
              <label class="form-check"><input v-model="f.created" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('New pages') }}</span></label>
              <label class="form-check"><input v-model="f.unpatrolled" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Unpatrolled only') }}</span></label>
              <label class="form-check"><input v-model="f.hideMinor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Hide minor edits') }}</span></label>
              <label class="form-check"><input v-model="f.autoNext" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Next after an action') }}</span></label>
            </div>
            <ZFold :title="t('More filters')" icon="adjustments">
              <div class="wi-two">
                <ZField :label="t('Tag')"><input v-model.lazy="f.tag" class="form-control" placeholder="mw-blank" /></ZField>
                <ZField :label="t('Size change at least')" :help="t('Bytes added or removed.')"><input v-model.lazy.number="f.minSize" type="number" min="0" class="form-control" /></ZField>
              </div>
              <div class="wi-two">
                <ZField :label="t('Order')">
                  <select v-model="f.sort" class="form-select"><option value="new">{{ t('Newest first') }}</option><option value="risk">{{ t('Riskiest first') }}</option></select>
                </ZField>
                <ZField v-if="f.mode === 'poll'" :label="t('Check every (seconds)')"><input v-model.lazy.number="f.interval" type="number" min="10" max="600" class="form-control" /></ZField>
              </div>
            </ZFold>
            <p v-if="canPatrol === false && f.unpatrolled" class="wi-msg is-warning"><i class="ti ti-lock"></i><span>{{ t('You need the patrol right on this wiki to see unpatrolled changes.') }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-list me-1"></i>{{ t('Changes') }} <span class="badge bg-blue-lt ms-1">{{ shown.length }}</span></h3>
            <div class="card-actions">
              <button type="button" class="btn btn-sm" :aria-pressed="paused" @click="paused = !paused"><i :class="`ti ti-player-${paused ? 'play' : 'pause'} me-1`"></i>{{ paused ? t('Resume') : t('Pause') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" @click="clear"><i class="ti ti-clear-all"></i><span class="visually-hidden">{{ t('Clear') }}</span></button>
            </div>
          </div>
          <div v-if="error" class="card-body"><div class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div></div>
          <div v-if="!target" class="card-body text-secondary">{{ t('Choose a wiki first.') }}</div>
          <div v-else-if="!shown.length" class="card-body text-secondary"><i class="ti ti-hourglass me-1"></i>{{ loading ? t('Loading…') : t('Waiting for changes that match…') }}</div>
          <ul v-else class="wi-pt-list" role="listbox" :aria-label="t('Changes')">
            <li v-for="c in shown" :key="c.key" :data-key="c.key" role="option" tabindex="0" :aria-selected="selected === c.key" class="wi-pt-item" :class="{ 'is-on': selected === c.key, 'is-done': c.done, 'is-stale': c.stale }" @click="selected = c.key" @keydown.enter="selected = c.key">
              <span class="badge wi-pt-risk" :class="riskTone(c.risk).cls" :title="t(riskTone(c.risk).label)"><i :class="`ti ti-${riskTone(c.risk).icon}`"></i>{{ typeof c.risk === 'number' ? Math.round(c.risk * 100) : '' }}</span>
              <span class="wi-pt-main">
                <span class="wi-pt-t">{{ c.title }}</span>
                <span class="wi-pt-sub">
                  <span class="wi-pt-u">{{ c.user }}</span>
                  <span v-if="c.level && c.level !== 'experienced' && c.level !== 'registered'" class="badge" :class="LEVEL_BADGE[c.level][0]">{{ t(LEVEL_BADGE[c.level][1]) }}</span>
                  <span v-if="c.type === 'new'" class="badge bg-blue-lt">{{ t('New page') }}</span>
                  <i v-if="c.patrolled === 'no'" class="ti ti-eye-off text-warning" :title="t('Unpatrolled')"></i>
                  <i v-if="c.done" class="ti ti-check text-success" :title="t('Done')"></i>
                </span>
              </span>
              <span class="wi-pt-end">
                <span class="wi-pt-d" :class="c.delta < 0 ? 'is-neg' : 'is-pos'">{{ c.delta > 0 ? '+' : '' }}{{ c.delta }}</span>
                <span class="text-secondary small">{{ age(c.timestamp, now) }}</span>
              </span>
            </li>
          </ul>
        </div>

        <ZFold :title="t('Warnings')" icon="alert-triangle">
            <p class="small text-secondary mb-2">
              <template v-if="site.warnings.length">{{ t('{n} templates come from {page}.', { n: site.warnings.length, page: site.page }) }}</template>
              <template v-else>{{ t('This wiki lists no warning templates in {page}.', { page: site.page || 'MediaWiki:…json' }) }}</template>
            </p>
            <ZField :label="t('Your own templates')" :help="t('One per line: a template name like uw-vandalism1, or Label = {{subst:Template|{page}}} ~~~~. Kept for this wiki.')">
              <textarea v-model="ownWarnings" class="form-control wi-mono" rows="4" spellcheck="false"></textarea>
            </ZField>
        </ZFold>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <ChangePanel :change="current" :wiki="target" :position="position" :warnings="warnings" :summaries="site.summaries" @next="move(1)" @prev="move(-1)" @acted="acted" />
        <p class="small text-secondary mt-2 wi-pt-keys"><i class="ti ti-keyboard me-1"></i>J / K {{ t('next / previous') }} · R {{ t('Rollback') }} · U {{ t('Undo') }} · W {{ t('Warn') }} · T {{ t('Thank') }} · M {{ t('Mark patrolled') }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-pt-checks { display: flex; flex-wrap: wrap; gap: .25rem 1rem; margin: .25rem 0 .75rem; }
.wi-pt-list { list-style: none; margin: 0; padding: 0; max-height: 60vh; overflow: auto; }
.wi-pt-item { display: grid; grid-template-columns: 3.25rem minmax(0, 1fr) auto; gap: .625rem; align-items: center; min-height: 3rem; padding: .5rem 1rem .5rem .75rem; border-bottom: 1px solid var(--z-border); border-left: 3px solid transparent; cursor: pointer; }
.wi-pt-item:hover { background: var(--z-hover); }
.wi-pt-item:focus-visible { outline: 2px solid var(--z-brand); outline-offset: -2px; }
.wi-pt-item.is-on { background: var(--z-brand-soft); border-left-color: var(--z-brand); }
.wi-pt-item.is-done { opacity: .6; }
.wi-pt-item.is-stale .wi-pt-t { text-decoration: line-through dotted; }
.wi-pt-risk { display: inline-flex; gap: .2rem; justify-content: center; font-variant-numeric: tabular-nums; }
.wi-pt-main { display: flex; flex-direction: column; min-width: 0; }
.wi-pt-t { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-pt-sub { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; font-size: .8125rem; color: var(--z-fg-muted); }
.wi-pt-u { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 12rem; }
.wi-pt-end { display: flex; flex-direction: column; align-items: flex-end; font-size: .8125rem; }
.wi-pt-d { font-weight: 600; font-variant-numeric: tabular-nums; }
.wi-pt-d.is-pos { color: var(--z-green); }
.wi-pt-d.is-neg { color: var(--z-red); }
@media (min-width: 1200px) { .wi-patrol .col-xl-8 { position: sticky; top: 1rem; align-self: flex-start; } }
@media (prefers-reduced-motion: reduce) { .wi-pt-item { transition: none; } }
</style>
