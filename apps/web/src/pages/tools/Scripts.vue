<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, target, targetWiki, wikiByName } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import { toast } from '@/components/z/toast';
import CodeBox from '@/components/devdata/CodeBox.vue';

type Tab = 'directory' | 'installed' | 'gadgets';
type Scope = 'local' | 'global';
interface Ref { wiki: string; title: string }
interface Script { id: string; name: string; code: string | null; doc: string | null; desc: string; section: string[]; kind: 'js' | 'css' | 'other'; forkOf: string | null; ref: Ref | null }
interface Installed extends Ref { key: string; line: number; enabled: boolean; kind: 'js' | 'css'; raw: string }
interface Side { wiki: string; host: string; title: string; exists: boolean; revid: number; scripts: Installed[] }
interface Gadget { id: string; name: string; desc: string; section: string; default: boolean; hidden: boolean; enabled: boolean; rights: string[] }
interface Plan { title: string; wiki: string; revid: number; after: string; diff: string; added: string[]; removed: string[]; toggled: string[]; already: string[] }
interface Source { title: string; host: string; size: number; text: string; lastEdit: string | null; lastUser: string | null }
interface Cart { add: Ref[]; remove: string[]; disable: string[]; enable: string[] }

const tab = ref<Tab>('directory');
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'directory', label: 'Directory', icon: 'books' },
  { value: 'installed', label: 'Installed', icon: 'package' },
  { value: 'gadgets', label: 'Gadgets', icon: 'puzzle' },
];
const dir = reactive(readStore('wi-scripts:directory', { wiki: 'enwiki', page: 'Wikipedia:User scripts/List', row: 'User script table row' }));
watch(dir, (v) => writeStore('wi-scripts:directory', v), { deep: true });
const scripts = ref<Script[]>([]);
const q = ref('');
const section = ref('');
const kind = ref<'' | 'js' | 'css'>('');
const shownN = ref(60);
const error = ref('');
const busy = ref(false);
const source = ref<Source | null>(null);
const manual = reactive({ host: '', title: '' });
const scope = ref<Scope>('local');
const installed = ref<{ local: Side; global: Side } | null>(null);
const carts = reactive<Record<Scope, Cart>>({ local: { add: [], remove: [], disable: [], enable: [] }, global: { add: [], remove: [], disable: [], enable: [] } });
const plan = ref<Plan | null>(null);
const saving = ref(false);
const gadgets = ref<Gadget[] | null>(null);
const gadgetMine = ref(false);
const gadgetWant = reactive<Record<string, boolean>>({});

const hostOfWiki = computed(() => (targetWiki.value?.url || '').replace(/^https?:\/\//, ''));
watch(hostOfWiki, (h) => { if (!manual.host) manual.host = h; }, { immediate: true });
watch(target, () => { installed.value = null; gadgets.value = null; plan.value = null; carts.local = { add: [], remove: [], disable: [], enable: [] }; });
watch(tab, (v) => { if (v === 'installed' && !installed.value) void loadInstalled(); if (v === 'gadgets' && !gadgets.value) void loadGadgets(); });

const sections = computed(() => [...new Set(scripts.value.map((s) => s.section[0]).filter(Boolean))]);
const matches = computed(() => {
  const needle = q.value.trim().toLowerCase();
  return scripts.value.filter((s) => (!section.value || s.section[0] === section.value) && (!kind.value || s.kind === kind.value)
    && (!needle || `${s.name} ${s.desc} ${s.code || ''}`.toLowerCase().includes(needle)));
});
const cart = computed(() => carts[scope.value]);
const cartSize = computed(() => cart.value.add.length + cart.value.remove.length + cart.value.disable.length + cart.value.enable.length);
const key = (r: Ref) => `${r.wiki}|${r.title}`;
const pageLink = (r: Ref) => `https://${r.wiki}/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`;
const docLink = (s: Script) => (s.doc && s.ref ? `https://${s.ref.wiki}/wiki/${encodeURIComponent(s.doc.replace(/^:?[a-z]{1,3}:(?=[^:]+:)/i, '').replace(/ /g, '_'))}` : null);
const isInstalled = (r: Ref) => !!installed.value && [...installed.value.local.scripts, ...installed.value.global.scripts].some((s) => s.key === key(r));
const gadgetChanges = computed(() => (gadgets.value || []).filter((g) => gadgetWant[g.id] !== undefined && gadgetWant[g.id] !== g.enabled));
const gadgetSections = computed(() => {
  const m = new Map<string, Gadget[]>();
  for (const g of gadgets.value || []) if (!g.hidden) m.set(g.section, [...(m.get(g.section) || []), g]);
  return [...m.entries()];
});

watch([q, section, kind], () => { shownN.value = 60; });

async function loadDirectory() {
  error.value = '';
  busy.value = true;
  try {
    const r = await get<{ scripts: Script[] }>(`/api/scripts/directory?wiki=${encodeURIComponent(dir.wiki)}&page=${encodeURIComponent(dir.page)}&row=${encodeURIComponent(dir.row)}`);
    scripts.value = r.scripts;
    if (!r.scripts.length) error.value = t('No scripts were found on this page.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function viewSource(r: Ref) {
  source.value = null;
  try {
    source.value = await get<Source>(`/api/scripts/source?host=${encodeURIComponent(r.wiki)}&title=${encodeURIComponent(r.title)}`);
  } catch (e) {
    toast('error', errText(e));
  }
}

function queue(list: keyof Cart, value: Ref | string) {
  plan.value = null;
  const c = carts[scope.value];
  if (list === 'add') {
    const r = value as Ref;
    if (!c.add.some((x) => key(x) === key(r))) c.add.push(r);
  } else {
    const k = value as string;
    const arr = c[list] as string[];
    if (!arr.includes(k)) arr.push(k);
  }
  toast('info', t('Added to the changes. Review them in the Changes card.'));
}

function unqueue(list: keyof Cart, i: number) {
  (carts[scope.value][list] as unknown[]).splice(i, 1);
  plan.value = null;
}

function queueOn(side: Scope, list: keyof Cart, value: string) {
  scope.value = side;
  queue(list, value);
}

async function loadInstalled() {
  if (!boot.user || !target.value) return;
  error.value = '';
  try {
    installed.value = await get<{ local: Side; global: Side }>(`/api/scripts/installed?wiki=${encodeURIComponent(target.value)}`);
  } catch (e) {
    error.value = errText(e);
  }
}

async function review() {
  error.value = '';
  try {
    plan.value = await post<Plan>('/api/scripts/plan', { wiki: target.value, scope: scope.value, ...cart.value });
  } catch (e) {
    error.value = errText(e);
  }
}

async function save() {
  const p = plan.value;
  if (!p) return;
  saving.value = true;
  try {
    const r = await post<{ title: string; revid: number | null; nochange: boolean }>('/api/scripts/save', { wiki: target.value, scope: scope.value, ...cart.value, baseRevid: p.revid || undefined });
    const w = wikiByName(p.wiki);
    toast('success', r.nochange ? t('No change') : t('Saved {title}.', { title: r.title }), r.revid && w ? { href: diffUrl(w, r.revid), link: t('diff') } : {});
    carts[scope.value] = { add: [], remove: [], disable: [], enable: [] };
    plan.value = null;
    await loadInstalled();
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

async function loadGadgets() {
  if (!target.value) return;
  error.value = '';
  try {
    const r = await get<{ gadgets: Gadget[]; mine: boolean }>(`/api/scripts/gadgets?wiki=${encodeURIComponent(target.value)}&lang=${encodeURIComponent(uiLang.value)}`);
    gadgets.value = r.gadgets;
    gadgetMine.value = r.mine;
    for (const k of Object.keys(gadgetWant)) delete gadgetWant[k];
  } catch (e) {
    error.value = errText(e);
  }
}

async function saveGadgets() {
  const list = gadgetChanges.value;
  if (!list.length) return;
  saving.value = true;
  try {
    await post('/api/scripts/gadgets', { wiki: target.value, changes: Object.fromEntries(list.map((g) => [g.id, gadgetWant[g.id]])) });
    toast('success', t('Gadget preferences saved.'));
    await loadGadgets();
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="wi-tool wi-scripts" data-wm="blue">
    <div class="card wi-sc-tabs">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="x in TABS" :key="x.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === x.value }" role="tab" :aria-selected="tab === x.value" @click="tab = x.value"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
          </li>
        </ul>
      </div>
    </div>
    <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

    <div class="row g-3">
      <div class="col-12 col-xl-8 wi-col">
        <template v-if="tab === 'directory'">
          <div class="card">
            <div class="card-body">
              <div class="wi-sc-search">
                <input v-model="q" class="form-control" type="search" :placeholder="t('Search scripts…')" :aria-label="t('Search scripts…')" />
                <select v-model="section" class="form-select" :aria-label="t('Section')"><option value="">{{ t('All sections') }}</option><option v-for="x in sections" :key="x" :value="x">{{ x }}</option></select>
                <select v-model="kind" class="form-select" :aria-label="t('Type')"><option value="">JS + CSS</option><option value="js">JS</option><option value="css">CSS</option></select>
                <button type="button" class="btn btn-primary" :disabled="busy" @click="loadDirectory"><i class="ti ti-refresh me-1"></i>{{ scripts.length ? t('Reload') : t('Load') }}</button>
              </div>
              <ZFold :title="t('Directory source')" :description="`${dir.wiki} · ${dir.page}`" icon="settings">
                <div class="wi-two">
                  <ZField :label="t('Wiki')"><input v-model.trim="dir.wiki" class="form-control wi-mono" /></ZField>
                  <ZField :label="t('Page')"><input v-model="dir.page" class="form-control" /></ZField>
                </div>
                <ZField :label="t('Row template')" :help="t('The template each script row on that page uses.')"><input v-model="dir.row" class="form-control" /></ZField>
              </ZFold>
            </div>
          </div>
          <div v-if="!scripts.length" class="card"><div class="card-body"><ZEmpty icon="books" :text="busy ? t('Loading…') : t('Load the directory to browse scripts.')" wm="blue" /></div></div>
          <div v-else class="card">
            <div class="card-header"><h3 class="card-title">{{ t('{n} scripts', { n: matches.length }) }}</h3></div>
            <ul class="list-group list-group-flush">
              <li v-for="s in matches.slice(0, shownN)" :key="s.id" class="list-group-item wi-sc-item">
                <div class="wi-sc-head">
                  <strong>{{ s.name }}</strong>
                  <span class="badge" :class="s.kind === 'css' ? 'bg-purple-lt' : 'bg-yellow-lt'">{{ s.kind.toUpperCase() }}</span>
                  <span v-if="s.forkOf" class="badge bg-secondary-lt">{{ t('variant of {name}', { name: s.forkOf }) }}</span>
                  <span v-if="s.ref && isInstalled(s.ref)" class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('Installed') }}</span>
                </div>
                <p class="wi-sc-desc">{{ s.desc }}</p>
                <div class="wi-sc-acts">
                  <small class="text-secondary me-auto">{{ s.section.join(' › ') }}</small>
                  <a v-if="docLink(s)" class="btn btn-sm btn-ghost-secondary" :href="docLink(s)!" target="_blank" rel="noopener"><i class="ti ti-book me-1"></i>{{ t('Docs') }}</a>
                  <button v-if="s.ref" type="button" class="btn btn-sm" @click="viewSource(s.ref)"><i class="ti ti-code me-1"></i>{{ t('Code') }}</button>
                  <button v-if="s.ref && s.kind !== 'other'" type="button" class="btn btn-sm" :disabled="!boot.user" @click="queue('add', s.ref)"><i class="ti ti-download me-1"></i>{{ t('Install') }}</button>
                </div>
              </li>
            </ul>
            <div v-if="matches.length > shownN" class="card-body"><button type="button" class="btn w-100" @click="shownN += 60">{{ t('Show more') }}</button></div>
          </div>
        </template>

        <template v-else-if="tab === 'installed'">
          <LoginCard v-if="!boot.user" :what="t('Log in to see your scripts.')" />
          <div v-else-if="!installed" class="card"><div class="card-body text-secondary">{{ t('Loading…') }}</div></div>
          <template v-else>
            <div v-for="side in (['local', 'global'] as Scope[])" :key="side" class="card">
              <div class="card-header">
                <h3 class="card-title"><i :class="`ti ti-${side === 'local' ? 'file-code' : 'world'} me-1`"></i>{{ installed[side].title }}</h3>
                <div class="card-actions"><span class="badge bg-secondary-lt">{{ side === 'local' ? t('This wiki') : t('All wikis') }}</span></div>
              </div>
              <div v-if="!installed[side].scripts.length" class="card-body text-secondary">{{ installed[side].exists ? t('No script imports found.') : t('This page does not exist yet.') }}</div>
              <ul v-else class="list-group list-group-flush">
                <li v-for="s in installed[side].scripts" :key="s.key + s.line" class="list-group-item wi-sc-acts">
                  <span class="badge" :class="s.enabled ? 'bg-green-lt' : 'bg-secondary-lt'"><i :class="`ti ti-${s.enabled ? 'player-play' : 'player-pause'} me-1`"></i>{{ s.enabled ? t('On') : t('Off') }}</span>
                  <a :href="pageLink(s)" target="_blank" rel="noopener" class="me-auto wi-sc-t">{{ s.title }} <small class="text-secondary">{{ s.wiki }}</small></a>
                  <button type="button" class="btn btn-sm" @click="viewSource(s)"><i class="ti ti-code"></i><span class="visually-hidden">{{ t('Code') }}</span></button>
                  <button v-if="s.enabled" type="button" class="btn btn-sm" @click="queueOn(side, 'disable', s.key)">{{ t('Turn off') }}</button>
                  <button v-else type="button" class="btn btn-sm" @click="queueOn(side, 'enable', s.key)">{{ t('Turn on') }}</button>
                  <button type="button" class="btn btn-sm btn-ghost-danger" @click="queueOn(side, 'remove', s.key)"><i class="ti ti-trash me-1"></i>{{ t('Remove') }}</button>
                </li>
              </ul>
            </div>
          </template>
        </template>

        <template v-else>
          <div v-if="!gadgets" class="card"><div class="card-body text-secondary">{{ target ? t('Loading…') : t('Choose a wiki first.') }}</div></div>
          <template v-else>
            <div v-if="!gadgetMine" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Log in to see and change which gadgets you use.') }}</span></div>
            <div v-for="[sec, list] in gadgetSections" :key="sec" class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-puzzle me-1"></i>{{ sec || t('Other') }}</h3></div>
              <ul class="list-group list-group-flush">
                <li v-for="g in list" :key="g.id" class="list-group-item">
                  <label class="form-check form-switch wi-sc-gadget">
                    <input class="form-check-input" type="checkbox" :checked="gadgetWant[g.id] ?? g.enabled" :disabled="!gadgetMine" @change="gadgetWant[g.id] = ($event.target as HTMLInputElement).checked" />
                    <span class="form-check-label"><strong>{{ g.name }}</strong>
                      <span v-if="g.default" class="badge bg-blue-lt ms-1">{{ t('On by default') }}</span>
                      <span v-if="g.rights.length" class="badge bg-yellow-lt ms-1" :title="g.rights.join(', ')"><i class="ti ti-lock me-1"></i>{{ t('Needs rights') }}</span>
                      <small class="d-block text-secondary">{{ g.desc }}</small></span>
                  </label>
                </li>
              </ul>
            </div>
          </template>
        </template>
      </div>

      <div class="col-12 col-xl-4 wi-col">
        <div v-if="tab === 'gadgets'" class="card" data-wm="green">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Changes') }}</h3></div>
          <div class="card-body">
            <p v-if="!gadgetChanges.length" class="text-secondary">{{ t('Switch gadgets on or off on the left.') }}</p>
            <ul v-else class="wi-sc-cart">
              <li v-for="g in gadgetChanges" :key="g.id"><span class="badge" :class="gadgetWant[g.id] ? 'bg-green-lt' : 'bg-red-lt'"><i :class="`ti ti-${gadgetWant[g.id] ? 'plus' : 'minus'} me-1`"></i>{{ gadgetWant[g.id] ? t('On') : t('Off') }}</span> {{ g.name }}</li>
            </ul>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!gadgetChanges.length || saving || !gadgetMine" @click="saveGadgets"><i class="ti ti-device-floppy me-1"></i>{{ t('Save preferences') }}</button>
            </div>
          </div>
        </div>

        <template v-else>
          <div class="card" data-wm="green">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Changes') }}</h3></div>
            <div class="card-body">
              <ZField :label="t('Install into')">
                <select v-model="scope" class="form-select" @change="plan = null">
                  <option value="local">{{ t('This wiki') }} (common.js)</option>
                  <option value="global">{{ t('All wikis') }} (global.js)</option>
                </select>
              </ZField>
              <p v-if="!cartSize" class="text-secondary">{{ t('Nothing queued yet.') }}</p>
              <ul v-else class="wi-sc-cart">
                <li v-for="(r, i) in cart.add" :key="'a' + i"><span class="badge bg-green-lt"><i class="ti ti-plus me-1"></i>{{ t('Install') }}</span> {{ r.title }} <button type="button" class="btn-close" :aria-label="t('Remove')" @click="unqueue('add', i)"></button></li>
                <li v-for="(k, i) in cart.enable" :key="'e' + i"><span class="badge bg-green-lt">{{ t('Turn on') }}</span> {{ k.split('|')[1] }} <button type="button" class="btn-close" :aria-label="t('Remove')" @click="unqueue('enable', i)"></button></li>
                <li v-for="(k, i) in cart.disable" :key="'d' + i"><span class="badge bg-yellow-lt">{{ t('Turn off') }}</span> {{ k.split('|')[1] }} <button type="button" class="btn-close" :aria-label="t('Remove')" @click="unqueue('disable', i)"></button></li>
                <li v-for="(k, i) in cart.remove" :key="'r' + i"><span class="badge bg-red-lt"><i class="ti ti-minus me-1"></i>{{ t('Remove') }}</span> {{ k.split('|')[1] }} <button type="button" class="btn-close" :aria-label="t('Remove')" @click="unqueue('remove', i)"></button></li>
              </ul>
              <LoginCard v-if="!boot.user" :what="t('Log in to install scripts.')" />
              <div class="wi-actions">
                <button v-if="!plan" type="button" class="btn btn-primary" :disabled="!boot.user || !cartSize" @click="review"><i class="ti ti-git-compare me-1"></i>{{ t('Review') }}</button>
                <button v-else type="button" class="btn btn-primary" :disabled="saving" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {title}', { title: plan.title }) }}</button>
              </div>
              <template v-if="plan">
                <p v-if="plan.already.length" class="form-hint">{{ t('Already installed:') }} {{ plan.already.map((k) => k.split('|')[1]).join(', ') }}</p>
                <DiffTable v-if="plan.diff" :html="plan.diff" inline />
                <pre v-else class="wi-sc-pre"><ins>{{ plan.after }}</ins></pre>
              </template>
            </div>
          </div>

          <ZFold :title="t('Install a page by name')" icon="link">
            <div class="wi-two">
              <ZField :label="t('Wiki')"><input v-model.trim="manual.host" class="form-control wi-mono" placeholder="meta.wikimedia.org" /></ZField>
              <ZField :label="t('Page')"><input v-model="manual.title" class="form-control" placeholder="User:…/….js" /></ZField>
            </div>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!manual.host || !/\.(js|css)$/i.test(manual.title.trim())" @click="viewSource({ wiki: manual.host, title: manual.title.trim() })"><i class="ti ti-code me-1"></i>{{ t('Code') }}</button>
              <button type="button" class="btn" :disabled="!boot.user || !manual.host || !/\.(js|css)$/i.test(manual.title.trim())" @click="queue('add', { wiki: manual.host, title: manual.title.trim() })"><i class="ti ti-download me-1"></i>{{ t('Install') }}</button>
            </div>
          </ZFold>
        </template>

        <div v-if="source" class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-code me-1"></i>{{ source.title }}</h3>
            <div class="card-actions"><button type="button" class="btn-close" :aria-label="t('Close')" @click="source = null"></button></div>
          </div>
          <div class="card-body">
            <p class="small text-secondary">{{ source.host }} · {{ t('{n} bytes', { n: source.size }) }}<template v-if="source.lastUser"> · {{ t('last edit by {user}', { user: source.lastUser }) }}</template></p>
            <div class="wi-msg is-warning"><i class="ti ti-shield-exclamation"></i><span>{{ t('Scripts run with your account. Install only code you trust.') }}</span></div>
            <CodeBox :model-value="source.text" :lang="/\.css$/i.test(source.title) ? 'css' : 'js'" :label="source.title" readonly min-height="12rem" max-height="50vh" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-sc-tabs { margin-bottom: 1rem; }
.wi-sc-search { display: grid; grid-template-columns: 1fr auto auto auto; gap: .5rem; margin-bottom: .75rem; }
@media (max-width: 767px) { .wi-sc-search { grid-template-columns: 1fr 1fr; } .wi-sc-search > :first-child { grid-column: 1 / -1; } }
.wi-sc-item { display: grid; gap: .25rem; }
.wi-sc-head { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-sc-desc { margin: 0; line-height: 1.5; }
.wi-sc-acts { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-sc-acts .btn { min-height: 36px; }
.wi-sc-t { overflow-wrap: anywhere; }
.wi-sc-cart { list-style: none; padding: 0; display: grid; gap: .5rem; }
.wi-sc-cart li { display: flex; gap: .5rem; align-items: center; overflow-wrap: anywhere; }
.wi-sc-cart .btn-close { margin-left: auto; }
.wi-sc-gadget { margin: 0; }
.wi-sc-pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow: auto; }
.wi-scripts ins { background: #d8ecff; text-decoration: none; color: inherit; }
:root.z-theme-dark .wi-scripts ins { background: #1e3a5f; }
</style>
