<script setup lang="ts">
import { computed, ref } from 'vue';
import { SITE_FILE, SITE_GLOBAL, SITE_NAME, SITE_URL, SURFACES, TOOL_INFO, type ToolId } from '@wi/shared';
import { t } from '@/lib/i18n';
import { CATEGORIES, TOOLS, categoryLabel, colorOf } from '@/lib/tools';

type Mode = 'gadget' | 'copy' | 'server';
type Scope = 'local' | 'global';

const surfaces = SURFACES as Record<string, (typeof SURFACES)[ToolId] | undefined>;
const usable = (id: string) => !!(surfaces[id]?.wiki || surfaces[id]?.editor?.transform);
const tools = TOOLS.filter((x) => usable(x.id));
const extra = Object.keys(surfaces).filter((id) => usable(id) && !tools.some((x) => x.id === id));
const groups = computed(() => CATEGORIES.map((c) => ({ ...c, tools: tools.filter((x) => x.category === c.id) })).filter((g) => g.tools.length));

const picked = ref<Set<string>>(new Set([...tools.map((x) => x.id), ...extra]));
const mode = ref<Mode>('gadget');
const scope = ref<Scope>('local');
const copied = ref('');
const busy = ref(false);
const error = ref('');

const origin = typeof window !== 'undefined' ? window.location.origin : SITE_URL;
const file = (suffix: string) => `/gadget/${SITE_FILE}${suffix}`;
const configPage = `MediaWiki:${SITE_NAME}.json`;
const all = computed(() => picked.value.size === tools.length + extra.length);
const list = computed(() => [...picked.value].sort());
const off = computed(() => [...tools.map((x) => x.id), ...extra].filter((id) => !picked.value.has(id)).sort());

function toggle(id: string) {
  const next = new Set(picked.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  picked.value = next;
}
function setAll(on: boolean) {
  picked.value = new Set(on ? [...tools.map((x) => x.id), ...extra] : []);
}

const configLine = computed(() => (all.value ? '' : `window.${SITE_GLOBAL}Config = { tools: ${JSON.stringify(list.value)} };\n`));
const serverLine = computed(() => `mw.loader.load('${origin}${file('.js')}${all.value ? '' : `?tools=${list.value.join(',')}`}');`);
const definition = `* ${SITE_FILE}[ResourceLoader|dependencies=mediawiki.api,mediawiki.ForeignApi,mediawiki.util,mediawiki.storage,mediawiki.user,jquery.textSelection,mediawiki.diff.styles]|${SITE_FILE}.js`;
const siteJson = computed(() => JSON.stringify({ disabledTools: off.value, stubTemplates: [], redlinkTemplates: [], welcomeTemplates: [], belowCategories: [] }, null, 2));
const target = computed(() => (scope.value === 'global' ? 'https://meta.wikimedia.org/wiki/Special:MyPage/global.js' : 'Special:MyPage/common.js'));

let bundle: string | null = null;
async function code(): Promise<string> {
  if (bundle) return bundle;
  const res = await fetch(file('-all.readable.js'));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  bundle = await res.text();
  return bundle;
}

async function copy(key: string, text: string | (() => Promise<string>)) {
  error.value = '';
  busy.value = true;
  try {
    await navigator.clipboard.writeText(typeof text === 'string' ? text : await text());
    copied.value = key;
    setTimeout(() => { if (copied.value === key) copied.value = ''; }, 2500);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wi-gi">
    <section class="card mb-3">
      <div class="card-body">
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
          <h2 class="h3 m-0"><i class="ti ti-tools me-2"></i>{{ t('Tools') }} <span class="text-secondary fs-5">{{ picked.size }}</span></h2>
          <div class="d-flex gap-1">
            <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('All') }}</button>
            <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('None') }}</button>
          </div>
        </div>
        <div v-for="g in groups" :key="g.id" class="wi-gi-group" :data-wm="g.color">
          <div class="wi-gi-cat wm-text">{{ t(categoryLabel(g.id)) }}</div>
          <div class="wi-gi-tiles">
            <button v-for="x in g.tools" :key="x.id" type="button" class="wi-gi-tile" :class="{ on: picked.has(x.id) }" :data-wm="colorOf(x.category)" :aria-pressed="picked.has(x.id)" @click="toggle(x.id)">
              <span class="wi-gi-ico wm-tint" aria-hidden="true"><i :class="`ti ti-${x.icon}`"></i></span>
              <span class="wi-gi-name">{{ t(x.name) }}</span>
              <i class="ti wi-gi-tick" :class="picked.has(x.id) ? 'ti-circle-check-filled' : 'ti-circle'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div v-if="extra.length" class="wi-gi-group" data-wm="blue">
          <div class="wi-gi-cat wm-text">{{ t('In the editor') }}</div>
          <div class="wi-gi-tiles">
            <button v-for="id in extra" :key="id" type="button" class="wi-gi-tile" :class="{ on: picked.has(id) }" data-wm="blue" :aria-pressed="picked.has(id)" @click="toggle(id)">
              <span class="wi-gi-ico wm-tint" aria-hidden="true"><i class="ti ti-language"></i></span>
              <span class="wi-gi-name">{{ t(TOOL_INFO[id as ToolId]?.name || id) }}</span>
              <i class="ti wi-gi-tick" :class="picked.has(id) ? 'ti-circle-check-filled' : 'ti-circle'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </div>
    </section>

    <section class="card mb-3">
      <div class="card-body">
        <div class="wi-gi-modes" role="tablist">
          <button type="button" role="tab" :aria-selected="mode === 'gadget'" :class="{ on: mode === 'gadget' }" @click="mode = 'gadget'">
            <i class="ti ti-shield-check"></i><span>{{ t('Wiki gadget') }}</span><small class="badge bg-green-lt">{{ t('Recommended') }}</small>
          </button>
          <button type="button" role="tab" :aria-selected="mode === 'copy'" :class="{ on: mode === 'copy' }" @click="mode = 'copy'">
            <i class="ti ti-user-code"></i><span>{{ t('My scripts') }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="mode === 'server'" :class="{ on: mode === 'server' }" @click="mode = 'server'">
            <i class="ti ti-cloud-download"></i><span>{{ t('Load from {site}') }}</span>
          </button>
        </div>

        <div v-if="error" class="alert alert-danger mt-3"><i class="ti ti-alert-triangle me-2"></i>{{ error }}</div>

        <ol v-if="mode === 'gadget'" class="wi-gi-steps">
          <li>
            <div class="wi-gi-step"><code>MediaWiki:Gadget-{{ SITE_FILE }}.js</code>
              <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="copy('code', code)"><i class="ti me-1" :class="copied === 'code' ? 'ti-check' : 'ti-copy'"></i>{{ copied === 'code' ? t('Copied') : t('Copy code') }}</button>
              <a class="btn btn-sm" :href="file('-all.readable.js')" :download="`${SITE_FILE}.js`"><i class="ti ti-download me-1"></i>{{ t('Download') }}</a>
            </div>
            <div class="text-secondary small">{{ t('A fixed copy that your interface administrators can review. It runs on the wiki only.') }}</div>
          </li>
          <li>
            <div class="wi-gi-step"><code>MediaWiki:Gadgets-definition</code>
              <button type="button" class="btn btn-sm" @click="copy('def', definition)"><i class="ti me-1" :class="copied === 'def' ? 'ti-check' : 'ti-copy'"></i>{{ copied === 'def' ? t('Copied') : t('Copy') }}</button>
            </div>
            <pre class="wi-gi-code">{{ definition }}</pre>
          </li>
          <li>
            <div class="wi-gi-step"><code>{{ configPage }}</code> <span class="text-secondary small">{{ t('optional') }}</span>
              <button type="button" class="btn btn-sm" @click="copy('json', siteJson)"><i class="ti me-1" :class="copied === 'json' ? 'ti-check' : 'ti-copy'"></i>{{ copied === 'json' ? t('Copied') : t('Copy') }}</button>
            </div>
            <div class="text-secondary small">{{ t('Unticked tools are turned off for everyone on the wiki.') }}</div>
            <pre class="wi-gi-code">{{ siteJson }}</pre>
          </li>
        </ol>

        <div v-else class="mt-3">
          <div class="btn-group mb-3" role="group">
            <button type="button" class="btn" :class="{ active: scope === 'local' }" @click="scope = 'local'"><i class="ti ti-file me-1"></i>common.js</button>
            <button type="button" class="btn" :class="{ active: scope === 'global' }" @click="scope = 'global'"><i class="ti ti-world me-1"></i>Meta global.js</button>
          </div>
          <div class="wi-gi-step">
            <code v-if="scope === 'local'">{{ target }}</code>
            <a v-else :href="target" target="_blank" rel="noopener"><code>{{ target }}</code></a>
          </div>
          <template v-if="mode === 'copy'">
            <button type="button" class="btn btn-primary" :disabled="busy" @click="copy('mine', async () => configLine + (await code()))"><i class="ti me-1" :class="copied === 'mine' ? 'ti-check' : 'ti-copy'"></i>{{ copied === 'mine' ? t('Copied') : t('Copy code') }}</button>
            <div class="text-secondary small mt-2">{{ t('The whole tool goes into your page. Nothing is loaded from {site}.') }}</div>
          </template>
          <template v-else>
            <pre class="wi-gi-code">{{ serverLine }}</pre>
            <button type="button" class="btn btn-primary" @click="copy('line', serverLine)"><i class="ti me-1" :class="copied === 'line' ? 'ti-check' : 'ti-copy'"></i>{{ copied === 'line' ? t('Copied') : t('Copy') }}</button>
            <div class="alert alert-warning mt-3 mb-0"><i class="ti ti-eye me-2"></i>{{ t('Your browser fetches the script from {site} on Toolforge, so {site} sees your IP address. Updates arrive on their own.') }}</div>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.wi-gi-group { margin-top: 0.75rem; }
.wi-gi-cat { font-weight: 600; font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 0.4rem; }
.wi-gi-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: 0.5rem; }
.wi-gi-tile {
  display: flex; align-items: center; gap: 0.6rem; min-height: 48px; padding: 0.4rem 0.6rem; text-align: left;
  border: 1px solid var(--tblr-border-color, #dce1e7); border-radius: 0.6rem; background: transparent; color: inherit; cursor: pointer;
}
.wi-gi-tile.on { border-color: color-mix(in srgb, var(--wm) 55%, transparent); background: color-mix(in srgb, var(--wm) 7%, transparent); }
.wi-gi-tile:focus-visible { outline: 2px solid var(--wm); outline-offset: 1px; }
.wi-gi-ico { display: inline-flex; align-items: center; justify-content: center; width: 2rem; height: 2rem; border-radius: 0.5rem; flex: none; }
.wi-gi-name { flex: 1; min-width: 0; }
.wi-gi-tick { font-size: 1.2rem; color: var(--wm); opacity: 0.35; }
.wi-gi-tile.on .wi-gi-tick { opacity: 1; }
.wi-gi-modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0.5rem; }
.wi-gi-modes button {
  display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-height: 48px; padding: 0.5rem 0.75rem; border-radius: 0.6rem;
  border: 1px solid var(--tblr-border-color, #dce1e7); background: transparent; color: inherit; font-weight: 600; cursor: pointer;
}
.wi-gi-modes button.on { border-color: var(--wm-blue); background: color-mix(in srgb, var(--wm-blue) 8%, transparent); color: var(--wm-blue); }
.wi-gi-modes .ti { font-size: 1.25rem; }
.wi-gi-steps { margin: 1rem 0 0; padding-left: 1.25rem; display: flex; flex-direction: column; gap: 1rem; }
.wi-gi-step { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.35rem; }
.wi-gi-code { white-space: pre-wrap; word-break: break-all; font-size: 0.8rem; padding: 0.6rem 0.75rem; border-radius: 0.5rem; background: var(--tblr-bg-surface-secondary, #f6f8fb); margin: 0 0 0.5rem; max-height: 14rem; overflow: auto; }
</style>
