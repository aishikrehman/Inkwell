<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import { toast } from '@/components/z/toast';
import StepEditor from '@/components/recipes/StepEditor.vue';
import RunList from '@/components/recipes/RunList.vue';
import { addRecipes, currentId, DEFAULT_OPTIONS, exportJson, parseJson, recipes, toolOf, TOOLS, uniqueId, useRun, type Item, type Recipe, type RunResult, type Saved, type StepResult, type StepTool } from '@/components/recipes/shared';

interface Settings { title: string; titles: string; delay: number; note: string; minor: boolean; stopOnError: boolean; mode: 'one' | 'list'; wikiPage: string }
const KEY = 'wi-recipes:settings';
const s = reactive<Settings>({ title: '', titles: '', delay: 5, note: '', minor: false, stopOnError: false, mode: 'one', wikiPage: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const route = useRoute();
const starters = ref<Recipe[]>([]);
const current = computed(() => recipes.value.find((r) => r.id === currentId.value) || null);
const adding = ref<StepTool | ''>('');
const needsSource = computed(() => !!current.value?.steps.some((x) => x.enabled !== false && toolOf(x.tool).source) && !sourceWiki.value);

onMounted(async () => {
  if (typeof route.query.wiki === 'string' && route.query.wiki) target.value = route.query.wiki;
  if (typeof route.query.title === 'string' && route.query.title) { s.title = route.query.title; s.mode = 'one'; }
  try {
    starters.value = (await get<{ recipes: Recipe[] }>('/api/recipes/starters')).recipes;
    if (!recipes.value.length) addRecipes(starters.value);
  } catch {}
  if (!current.value && recipes.value.length) currentId.value = recipes.value[0].id;
});

function newRecipe() {
  const name = t('New recipe');
  const r: Recipe = { id: uniqueId(name), name, steps: [] };
  recipes.value.push(r);
  currentId.value = r.id;
}
function duplicate() {
  const c = current.value;
  if (!c) return;
  const copy = JSON.parse(JSON.stringify(c)) as Recipe;
  copy.name = `${c.name} (2)`;
  copy.id = uniqueId(copy.name);
  recipes.value.push(copy);
  currentId.value = copy.id;
}
function remove() {
  const c = current.value;
  if (!c || !confirm(t('Delete this recipe?'))) return;
  recipes.value = recipes.value.filter((r) => r !== c);
  currentId.value = recipes.value[0]?.id || '';
}
function addStep() {
  const c = current.value;
  const tool = adding.value;
  if (!c || !tool) return;
  c.steps.push({ tool, options: DEFAULT_OPTIONS[tool]() });
  adding.value = '';
}
function move(i: number, d: number) {
  const st = current.value!.steps;
  const [x] = st.splice(i, 1);
  st.splice(i + d, 0, x);
}
function restoreStarters() {
  addRecipes(starters.value, true);
  toast('success', t('Done'));
}

const shareOpen = ref(false);
const shareText = ref('');
const shareError = ref('');
const loadingWiki = ref(false);
function openShare() {
  shareText.value = exportJson(current.value ? [current.value] : recipes.value);
  shareError.value = '';
  shareOpen.value = !shareOpen.value;
}
async function copyShare() {
  try { await navigator.clipboard.writeText(shareText.value); toast('success', t('Copied')); } catch {}
}
function importShare() {
  try {
    const list = parseJson(shareText.value);
    if (!list.length) throw new Error('No recipes found.');
    addRecipes(list);
    currentId.value = recipes.value[recipes.value.length - 1].id;
    toast('success', t('{n} recipes added', { n: list.length }));
    shareError.value = '';
  } catch (e) {
    shareError.value = e instanceof SyntaxError ? t('Not valid JSON.') : errText(e);
  }
}
async function loadFromWiki() {
  if (!targetWiki.value || !s.wikiPage.trim()) return;
  loadingWiki.value = true;
  shareError.value = '';
  try {
    const r = await post<{ recipes: Recipe[] }>('/api/recipes/load', { wiki: target.value, title: s.wikiPage.trim() });
    addRecipes(r.recipes);
    if (r.recipes.length) currentId.value = recipes.value[recipes.value.length - 1].id;
    toast('success', t('{n} recipes added', { n: r.recipes.length }));
  } catch (e) {
    shareError.value = errText(e);
  } finally {
    loadingWiki.value = false;
  }
}

const running = ref(false);
const error = ref('');
const result = ref<RunResult | null>(null);
const saving = ref(false);
const saved = ref<Saved | null>(null);

const payload = (title: string) => ({ wiki: target.value, source: sourceWiki.value ? source.value : undefined, title, recipe: current.value, stopOnError: s.stopOnError });

async function runOne() {
  const title = s.title.trim();
  if (!title || !targetWiki.value || !current.value?.steps.length) return;
  running.value = true;
  error.value = '';
  result.value = null;
  saved.value = null;
  try {
    result.value = await post<RunResult>('/api/recipes/run', payload(title));
  } catch (e) {
    error.value = errText(e);
  } finally {
    running.value = false;
  }
}

async function saveOne() {
  const r = result.value;
  if (!r || !r.changed || !boot.user) return;
  saving.value = true;
  error.value = '';
  try {
    saved.value = await post<Saved>('/api/recipes/save', { wiki: target.value, title: r.title, text: r.text, baseRevid: r.revid, summary: r.summary, changes: r.changes, note: s.note, minor: s.minor });
    result.value = null;
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

const items = ref<Item[]>([]);
const prep = useRun();
const titleList = computed(() => lines(s.titles));
function addTitles(list: string[], replace = false) {
  s.titles = (replace ? list : [...titleList.value, ...list]).join('\n');
}
async function prepare() {
  if (!targetWiki.value || !current.value?.steps.length || prep.state.running) return;
  items.value = titleList.value.map((title) => ({ title, state: 'waiting', on: true, result: null, error: '', revid: null }));
  prep.begin(items.value.length);
  for (const i of items.value) {
    if (!(await prep.gate())) break;
    prep.state.current = i.title;
    try {
      const r = await post<RunResult>('/api/recipes/run', payload(i.title));
      i.result = r;
      i.state = r.changed ? 'ready' : 'unchanged';
      const failed = r.steps.filter((x) => x.error);
      if (failed.length) i.error = failed.map((x) => `${t(toolOf(x.tool).label)}: ${t(x.error!)}`).join('; ');
    } catch (e) {
      i.state = 'error';
      i.error = errText(e);
    }
    prep.state.done++;
  }
  items.value = items.value.filter((i) => i.state !== 'waiting');
  prep.end();
}

function stepState(x: StepResult): { icon: string; word: string; wm: string } {
  if (x.error) return { icon: 'alert-circle', word: 'Error', wm: 'red' };
  if (x.skipped) return { icon: 'player-skip-forward', word: 'Skipped', wm: 'blue' };
  if (x.changed) return { icon: 'check', word: 'Changed', wm: 'green' };
  return { icon: 'minus', word: 'No change', wm: 'blue' };
}
</script>

<template>
  <div class="wi-tool wi-recipes" data-wm="blue">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-chef-hat me-1"></i>{{ t('Recipe') }}</h3>
            <div class="card-actions wi-recipe-tools">
              <button type="button" class="btn btn-icon btn-ghost-secondary" :title="t('New recipe')" :aria-label="t('New recipe')" @click="newRecipe"><i class="ti ti-plus"></i></button>
              <button type="button" class="btn btn-icon btn-ghost-secondary" :disabled="!current" :title="t('Duplicate')" :aria-label="t('Duplicate')" @click="duplicate"><i class="ti ti-copy"></i></button>
              <button type="button" class="btn btn-icon btn-ghost-secondary" :aria-pressed="shareOpen" :title="t('Share')" :aria-label="t('Share')" @click="openShare"><i class="ti ti-share"></i></button>
              <button type="button" class="btn btn-icon btn-ghost-danger" :disabled="!current" :title="t('Delete')" :aria-label="t('Delete')" @click="remove"><i class="ti ti-trash"></i></button>
            </div>
          </div>
          <div class="card-body">
            <div class="wi-recipe-chips" role="tablist">
              <button v-for="r in recipes" :key="r.id" type="button" class="btn btn-sm" :class="r.id === currentId ? 'btn-primary' : 'btn-outline-secondary'" role="tab" :aria-selected="r.id === currentId" @click="currentId = r.id">{{ t(r.name) }}</button>
              <button v-if="starters.length" type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :title="t('Restore starter recipes')" :aria-label="t('Restore starter recipes')" @click="restoreStarters"><i class="ti ti-refresh"></i></button>
            </div>

            <template v-if="current">
              <ZField :label="t('Name')"><input v-model="current.name" class="form-control" maxlength="100" /></ZField>
              <ol class="wi-recipe-steps">
                <StepEditor v-for="(st, i) in current.steps" :key="i" :step="st" :index="i" :count="current.steps.length" @up="move(i, -1)" @down="move(i, 1)" @remove="current.steps.splice(i, 1)" />
              </ol>
              <select v-model="adding" class="form-select" :aria-label="t('Add a step')" @change="addStep">
                <option value="" disabled>+ {{ t('Add a step') }}</option>
                <option v-for="x in TOOLS" :key="x.id" :value="x.id">{{ t(x.label) }}</option>
              </select>
              <p v-if="needsSource" class="wi-msg is-notice mt-2"><i class="ti ti-info-circle"></i><span>{{ t('Choose a source wiki for Link Fixer.') }}</span></p>
            </template>
            <ZEmpty v-else icon="chef-hat" :title="t('No recipe')" wm="blue" />
          </div>
        </div>

        <div v-if="shareOpen" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-share me-1"></i>{{ t('Share') }}</h3></div>
          <div class="card-body">
            <textarea v-model="shareText" class="form-control wi-mono" rows="8" spellcheck="false" aria-label="JSON"></textarea>
            <div class="wi-actions">
              <button type="button" class="btn" @click="copyShare"><i class="ti ti-clipboard me-1"></i>{{ t('Copy') }}</button>
              <button type="button" class="btn" @click="importShare"><i class="ti ti-file-import me-1"></i>{{ t('Import') }}</button>
            </div>
            <ZField :label="t('Wiki page')" :help="t('A JSON page, for example User:Name/{site}-recipes.json. Paste the JSON above there to share.')">
              <div class="input-group">
                <input v-model="s.wikiPage" class="form-control" @keydown.enter.prevent="loadFromWiki" />
                <button type="button" class="btn" :disabled="!s.wikiPage.trim() || !targetWiki || loadingWiki" @click="loadFromWiki"><i class="ti ti-download me-1"></i>{{ t('Load') }}</button>
              </div>
            </ZField>
            <p v-if="shareError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ shareError }}</span></p>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'one' }" @click="s.mode = 'one'"><i class="ti ti-file me-1"></i>{{ t('One page') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'list' }" @click="s.mode = 'list'"><i class="ti ti-list me-1"></i>{{ t('Page list') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <div v-if="s.mode === 'one'" class="input-group">
              <input v-model="s.title" class="form-control" :placeholder="t('Page title')" :aria-label="t('Page title')" @keydown.enter.prevent="runOne" />
              <button type="button" class="btn btn-primary" :disabled="!s.title.trim() || !targetWiki || !current?.steps.length || running" @click="runOne"><i class="ti ti-player-play me-1"></i>{{ running ? t('Running…') : t('Run') }}</button>
            </div>
            <template v-else>
              <PageListPicker :wiki="target" @add="addTitles" @replace="(l) => addTitles(l, true)" />
              <textarea v-model="s.titles" class="form-control mt-2" rows="6" :placeholder="t('One title per line')" :aria-label="t('Page titles')"></textarea>
              <div class="wi-actions">
                <span class="wi-hint">{{ t('{n} pages', { n: titleList.length }) }}</span>
                <template v-if="prep.state.running">
                  <span class="badge bg-blue-lt"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ prep.state.done }} / {{ prep.state.total }}</span>
                  <button v-if="!prep.state.paused" type="button" class="btn" @click="prep.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                  <button v-else type="button" class="btn" @click="prep.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                  <button type="button" class="btn btn-outline-danger" @click="prep.stop()"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
                </template>
                <button v-else type="button" class="btn btn-primary ms-auto" :disabled="!titleList.length || !targetWiki || !current?.steps.length" @click="prepare"><i class="ti ti-player-play me-1"></i>{{ t('Run') }}</button>
              </div>
            </template>
            <details class="wi-recipe-opts">
              <summary><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</summary>
              <ZField :label="t('Edit summary note')"><input v-model="s.note" class="form-control" maxlength="200" /></ZField>
              <ZField v-if="s.mode === 'list'" :label="t('Delay between edits (seconds)')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="600" /></ZField>
              <label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Minor edit') }}</span></label>
              <label class="form-check"><input v-model="s.stopOnError" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Stop at the first failing step') }}</span></label>
            </details>
          </div>
        </div>

        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div v-if="saved" class="alert alert-success wi-alert">
          <i class="ti ti-circle-check"></i>
          <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }} <a v-if="targetWiki" :href="pageUrl(targetWiki, saved.title)" target="_blank" rel="noopener">{{ saved.title }}</a></span>
          <a v-if="saved.revid && targetWiki" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
        </div>

        <div v-if="s.mode === 'one' && result" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-check me-1"></i>{{ result.title }}</h3></div>
          <div class="card-body">
            <ul class="list-group list-group-flush wi-recipe-res">
              <li v-for="x in result.steps" :key="x.index" class="list-group-item">
                <span class="wi-recipe-state wm-tint" :data-wm="stepState(x).wm"><i :class="`ti ti-${stepState(x).icon}`" aria-hidden="true"></i>{{ t(stepState(x).word) }}</span>
                <span class="wi-grow">{{ t(toolOf(x.tool).label) }}</span>
                <span v-if="x.changes.length" class="badge bg-green-lt">{{ x.changes.length }}</span>
                <span v-if="x.error" class="wi-hint w-100">{{ t(x.error) }}</span>
              </li>
            </ul>
            <p v-for="n in result.notes" :key="n" class="wi-hint small m-0">{{ n }}</p>
            <template v-if="result.changed">
              <p class="wi-hint mt-2"><i class="ti ti-message me-1"></i>{{ result.summary }}</p>
              <DiffTable :html="result.diff" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || saving" @click="saveOne"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save') }}</button>
              </div>
              <LoginCard v-if="!boot.user" />
            </template>
            <ZEmpty v-else icon="circle-check" :title="t('No change needed')" wm="green" />
          </div>
        </div>

        <div v-if="s.mode === 'list' && items.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
          <div class="card-body">
            <RunList :items="items" :wiki="targetWiki" :delay="s.delay" :note="s.note" :minor="s.minor" @clear="items = []" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-recipe-tools { display: flex; gap: .15rem; }
.wi-recipe-chips { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: 1rem; }
.wi-recipe-steps { list-style: none; padding: 0; margin: .75rem 0; display: flex; flex-direction: column; gap: .6rem; }
.wi-recipe-res .list-group-item { display: flex; align-items: center; gap: .5rem; padding-left: 0; padding-right: 0; flex-wrap: wrap; line-height: 1.5; }
.wi-recipe-state { display: inline-flex; align-items: center; gap: .25rem; padding: .1rem .5rem; border-radius: 999px; font-size: .8rem; font-weight: 600; }
.wi-recipe-opts { margin-top: 1rem; }
.wi-recipe-opts summary { cursor: pointer; color: var(--z-fg-muted); font-size: .875rem; min-height: 40px; display: flex; align-items: center; }
.wi-mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .8rem; }
</style>
