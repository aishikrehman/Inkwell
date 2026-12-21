<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { wikiByName } from '@/lib/wikis';
import { belowList, parseCommands, useBelow } from '@/components/cat/shared';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Cat { name: string; sortkey: string | null; raw: string; inTemplate: boolean; exists: boolean | null; redirect: { to: string; kind: 'soft' | 'hard' } | null }
interface Listing { prefix: string; categories: Cat[]; defaultsort: string | null; defaultsortWord: string }
type Op = { op: 'add'; name: string; sortkey?: string | null } | { op: 'remove'; name: string } | { op: 'rename'; from: string; to: string } | { op: 'sortkey'; name: string; sortkey: string | null };
interface EditAnswer extends Listing { edit: { text: string; applied: Op[]; skipped: Op[]; red: string[]; sorted: boolean; defaultsort: { from: string | null; to: string | null } | null } | null }
interface Suggest { prefix: string; items: { name: string; exists: boolean }[] }

const busy = ref(false);
const error = ref('');
const list = ref<Listing | null>(null);
const basis = ref('');
const ops = ref<Op[]>([]);
const tidy = reactive({ sort: false, keepInPlace: false, removeRed: false, ds: 'keep' as 'keep' | 'set' | 'remove', defaultsort: '' });
const below = useBelow(computed(() => wikiByName(props.ctx.wiki) || null));
const commands = ref('');
const badCommands = ref<string[]>([]);
const addName = ref('');
const addKey = ref('');
const sugg = ref<{ name: string; exists: boolean }[]>([]);
const editing = ref<string | null>(null);
const editTo = ref('');
const editKey = ref('');
const stale = computed(() => !!list.value && basis.value !== props.ctx.text);
let timer: ReturnType<typeof setTimeout> | null = null;

async function read() {
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    list.value = await post<Listing>('/api/wikiedit/categories', { wiki: props.ctx.wiki, text });
    basis.value = text;
    ops.value = [];
    tidy.defaultsort = list.value.defaultsort || '';
    tidy.ds = 'keep';
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

watch(addName, (q) => {
  if (timer) clearTimeout(timer);
  const v = q.trim();
  if (!v) { sugg.value = []; return; }
  timer = setTimeout(async () => {
    try {
      const r = await get<Suggest>(`/api/cat/suggest?wiki=${encodeURIComponent(props.ctx.wiki)}&q=${encodeURIComponent(v)}`);
      if (addName.value.trim() === v) sugg.value = r.items;
    } catch { sugg.value = []; }
  }, 250);
});

function add(name = addName.value) {
  const n = name.trim();
  if (!n) return;
  ops.value = [...ops.value, { op: 'add', name: n, sortkey: addKey.value.trim() || null }];
  addName.value = '';
  addKey.value = '';
  sugg.value = [];
}

function remove(c: Cat) { ops.value = [...ops.value.filter((o) => !('name' in o && o.name === c.name)), { op: 'remove', name: c.name }]; }
function startEdit(c: Cat) { editing.value = c.name; editTo.value = c.name; editKey.value = c.sortkey || ''; }
function finishEdit(c: Cat) {
  const to = editTo.value.trim();
  const next = [...ops.value];
  if (to && to !== c.name) next.push({ op: 'rename', from: c.name, to });
  const key = editKey.value.trim() || null;
  if (key !== c.sortkey) next.push({ op: 'sortkey', name: to && to !== c.name ? to : c.name, sortkey: key });
  ops.value = next;
  editing.value = null;
}
function followRedirect(c: Cat) { if (c.redirect) ops.value = [...ops.value, { op: 'rename', from: c.name, to: c.redirect.to }]; }
function followAll() { for (const c of list.value?.categories || []) if (c.redirect && !c.inTemplate) followRedirect(c); }
function stageCommands() {
  const { ops: got, bad } = parseCommands(commands.value);
  ops.value = [...ops.value, ...got];
  badCommands.value = bad;
  if (!bad.length) commands.value = '';
}
function drop(i: number) { ops.value = ops.value.filter((_, k) => k !== i); }

const opLabel = (o: Op) => {
  if (o.op === 'add') return `+ ${o.name}${o.sortkey ? ` | ${o.sortkey}` : ''}`;
  if (o.op === 'remove') return `− ${o.name}`;
  if (o.op === 'rename') return `${o.from} → ${o.to}`;
  return `${o.name}: ${t('sort key')} “${o.sortkey || ''}”`;
};
const pendingRemove = (c: Cat) => ops.value.some((o) => o.op === 'remove' && o.name === c.name);
const redCount = computed(() => list.value?.categories.filter((c) => c.exists === false && !c.inTemplate).length || 0);
const redirCount = computed(() => list.value?.categories.filter((c) => c.redirect && !c.inTemplate).length || 0);
const dsValue = computed<string | null | undefined>(() => {
  if (tidy.ds === 'remove') return list.value?.defaultsort ? null : undefined;
  if (tidy.ds === 'set') { const k = tidy.defaultsort.trim(); return k && k !== list.value?.defaultsort ? k : undefined; }
  return undefined;
});
const hasWork = computed(() => ops.value.length > 0 || tidy.sort || tidy.removeRed || dsValue.value !== undefined);

async function propose() {
  if (!hasWork.value) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const tidyBody = tidy.sort || tidy.removeRed || dsValue.value !== undefined
      ? { sort: tidy.sort, keepInPlace: tidy.keepInPlace, removeRed: tidy.removeRed, below: belowList(below.value), ...(dsValue.value !== undefined && { defaultsort: dsValue.value }) }
      : null;
    const r = await post<EditAnswer>('/api/wikiedit/categories', { wiki: props.ctx.wiki, title: props.ctx.title, text, ops: ops.value, tidy: tidyBody });
    if (!r.edit) return;
    const a = r.edit.applied;
    const use = {
      catsAdded: a.filter((o) => o.op === 'add').length,
      catsRemoved: a.filter((o) => o.op === 'remove').length + r.edit.red.length,
      catsChanged: a.filter((o) => o.op === 'rename' || o.op === 'sortkey').length,
      catsSorted: r.edit.sorted,
      defaultsort: !!r.edit.defaultsort,
    };
    const note = r.edit.skipped.length ? t('{n} changes were not needed', { n: r.edit.skipped.length }) : undefined;
    emit('propose', { tool: 'categories', label: t('Categories'), basis: text, text: r.edit.text, use, note });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="read"><i class="ti ti-refresh me-1"></i>{{ list ? t('Read again') : t('Read categories') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="list">
      <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
      <p v-if="!list.categories.length" class="wi-hint">{{ t('No categories in the text.') }}</p>
      <ul v-else class="list-group list-group-flush we-list">
        <li v-for="c in list.categories" :key="c.name" class="list-group-item" :class="{ 'is-off': pendingRemove(c) }">
          <template v-if="editing === c.name">
            <div class="wi-row">
              <input v-model="editTo" class="form-control form-control-sm" :aria-label="t('Category')" />
              <input v-model="editKey" class="form-control form-control-sm" :placeholder="t('Sort key')" :aria-label="t('Sort key')" />
              <button type="button" class="btn btn-sm btn-primary" @click="finishEdit(c)">{{ t('OK') }}</button>
              <button type="button" class="btn btn-sm" @click="editing = null">{{ t('Cancel') }}</button>
            </div>
          </template>
          <div v-else class="we-catrow">
            <span class="wi-grow">
              <span :class="{ 'we-red': c.exists === false }">{{ c.name }}</span><span v-if="c.sortkey !== null" class="wi-hint"> | {{ c.sortkey }}</span>
              <span v-if="c.exists === false" class="badge bg-red-lt ms-1">{{ t('red') }}</span>
              <span v-if="c.redirect" class="badge bg-orange-lt ms-1">→ {{ c.redirect.to }}</span>
              <span v-if="c.inTemplate" class="badge bg-secondary-lt ms-1">{{ t('in a template') }}</span>
            </span>
            <template v-if="!c.inTemplate">
              <button v-if="c.redirect" type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Follow the redirect')" @click="followRedirect(c)"><i class="ti ti-arrow-forward-up"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Change')" @click="startEdit(c)"><i class="ti ti-pencil"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Remove')" @click="remove(c)"><i class="ti ti-x"></i></button>
            </template>
          </div>
        </li>
      </ul>
      <div v-if="redirCount" class="wi-actions"><button type="button" class="btn btn-sm" @click="followAll"><i class="ti ti-arrow-forward-up me-1"></i>{{ t('Follow all redirects ({n})', { n: redirCount }) }}</button></div>

      <div class="we-sub">
        <label class="form-label">{{ t('Add a category') }}</label>
        <div class="wi-row">
          <input v-model="addName" class="form-control form-control-sm" :placeholder="list.prefix + ':…'" :aria-label="t('Add a category')" @keydown.enter.prevent="add()" />
          <input v-model="addKey" class="form-control form-control-sm we-key" :placeholder="t('Sort key')" :aria-label="t('Sort key')" @keydown.enter.prevent="add()" />
          <button type="button" class="btn btn-sm" :disabled="!addName.trim()" @click="add()"><i class="ti ti-plus"></i></button>
        </div>
        <ul v-if="sugg.length" class="we-sugg">
          <li v-for="s in sugg" :key="s.name"><button type="button" class="btn btn-sm btn-ghost-secondary" @click="add(s.name)"><span :class="{ 'we-red': !s.exists }">{{ s.name }}</span></button></li>
        </ul>
      </div>

      <div class="we-sub">
        <label class="form-check"><input v-model="tidy.sort" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sort categories') }}</span></label>
        <div v-if="tidy.sort" class="ms-3 we-checks">
          <label class="form-check mb-0"><input v-model="tidy.keepInPlace" class="form-check-input" type="radio" :value="false" name="we-cat-sortmode" /><span class="form-check-label">{{ t('Gather them in one block') }}</span></label>
          <label class="form-check mb-0"><input v-model="tidy.keepInPlace" class="form-check-input" type="radio" :value="true" name="we-cat-sortmode" /><span class="form-check-label">{{ t('Keep them where they are') }}</span></label>
          <input v-if="!tidy.keepInPlace" v-model="below" class="form-control form-control-sm" :placeholder="t('Templates that stay below the categories')" :aria-label="t('Templates that stay below the categories')" />
        </div>
        <label class="form-check"><input v-model="tidy.removeRed" class="form-check-input" type="checkbox" :disabled="!redCount" /><span class="form-check-label">{{ t('Remove red categories ({n})', { n: redCount }) }}</span></label>
        <div class="wi-row">
          <label class="form-label mb-0 wi-grow">{{ list.defaultsortWord || 'DEFAULTSORT' }}</label>
          <select v-model="tidy.ds" class="form-select form-select-sm we-all" :aria-label="list.defaultsortWord || 'DEFAULTSORT'">
            <option value="keep">{{ list.defaultsort ? t('Keep') : t('None') }}</option>
            <option value="set">{{ list.defaultsort ? t('Change') : t('Add') }}</option>
            <option v-if="list.defaultsort" value="remove">{{ t('Remove') }}</option>
          </select>
        </div>
        <input v-if="tidy.ds === 'set'" v-model="tidy.defaultsort" class="form-control form-control-sm" :placeholder="t('Sort key')" :aria-label="list.defaultsortWord || 'DEFAULTSORT'" />
      </div>

      <details class="we-sub we-details">
        <summary>{{ t('Commands') }}</summary>
        <textarea v-model="commands" class="form-control form-control-sm wi-mono" rows="3" spellcheck="false" :placeholder="'+A\n-B\nC -> D\nE|key'" :aria-label="t('Commands')"></textarea>
        <p class="wi-hint">{{ t('One per line: +Category, -Category, Old → New (or Old -> New), Category|sort key.') }}</p>
        <p v-if="badCommands.length" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ t('Not understood:') }} {{ badCommands.join(' · ') }}</span></p>
        <div class="wi-actions"><button type="button" class="btn btn-sm" :disabled="!commands.trim()" @click="stageCommands"><i class="ti ti-terminal-2 me-1"></i>{{ t('Stage these changes') }}</button></div>
      </details>

      <div v-if="ops.length" class="we-sub">
        <label class="form-label">{{ t('Changes to make') }}</label>
        <ul class="we-plain">
          <li v-for="(o, i) in ops" :key="i" class="we-oprow"><span class="wi-grow">{{ opLabel(o) }}</span><button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Remove')" @click="drop(i)"><i class="ti ti-x"></i></button></li>
        </ul>
      </div>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !hasWork" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }}</button>
      </div>
    </template>
  </div>
</template>
