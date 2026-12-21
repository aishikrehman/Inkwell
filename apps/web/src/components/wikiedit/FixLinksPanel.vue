<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { Change, FixOptions, MissingPage } from '@wi/shared';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { extraList } from '@/lib/wikis';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Answer { text: string; changes: Change[]; missing: MissingPage[] }

const opts = reactive<FixOptions>({ links: true, linksViaRedirect: true, cats: true, catsViaRedirect: true, templates: true, templatesViaRedirect: true, renameAllTemplates: false });
const OPTS: { key: keyof FixOptions; label: string }[] = [
  { key: 'links', label: 'Links' },
  { key: 'linksViaRedirect', label: 'Links that are redirects' },
  { key: 'cats', label: 'Categories' },
  { key: 'catsViaRedirect', label: 'Categories that are redirects' },
  { key: 'templates', label: 'Templates' },
  { key: 'templatesViaRedirect', label: 'Templates that are redirects' },
];
const busy = ref(false);
const error = ref('');
const result = ref<Answer | null>(null);
const basis = ref('');
const off = ref<Set<string>>(new Set());
const keyOf = (c: Change) => `${c.kind}\u0000${c.from}`;
const stale = computed(() => !!result.value && basis.value !== props.ctx.text);

async function run(skip: Change[] = []) {
  if (!props.ctx.source) { error.value = t('Choose a source wiki first.'); return; }
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await post<Answer>('/api/wikiedit/fixlinks', { wiki: props.ctx.wiki, source: props.ctx.source, text, options: opts, extraWrappers: extraList.value, skip: skip.map((c) => ({ kind: c.kind, from: c.from })) });
    return { r, text };
  } catch (e) {
    error.value = errText(e);
    return null;
  } finally {
    busy.value = false;
  }
}

async function find() {
  const got = await run();
  if (!got) return;
  result.value = got.r;
  basis.value = got.text;
  off.value = new Set();
}

async function propose() {
  if (!result.value) return;
  const skip = result.value.changes.filter((c) => off.value.has(keyOf(c)));
  const kept = result.value.changes.length - skip.length;
  if (!kept) return;
  const got = skip.length ? await run(skip) : { r: result.value, text: basis.value };
  if (!got) return;
  emit('propose', { tool: 'fixlinks', label: t('Link Fixer'), basis: got.text, text: got.r.text, use: { links: got.r.changes.length } });
}

function toggle(c: Change) {
  const next = new Set(off.value);
  if (next.has(keyOf(c))) next.delete(keyOf(c)); else next.add(keyOf(c));
  off.value = next;
}

const KIND: Record<string, string> = { link: 'Link', category: 'Category', template: 'Template', wrapper: 'Red-link template' };
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('Rewrites links, categories and templates that are missing or redirects on this wiki to the local pages found through the source wiki and Wikidata.') }}</p>
    <div class="we-checks">
      <label v-for="o in OPTS" :key="o.key" class="form-check"><input v-model="opts[o.key]" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t(o.label) }}</span></label>
    </div>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !ctx.text.trim()" @click="find"><i class="ti ti-search me-1"></i>{{ busy ? t('Working…') : t('Find') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="result">
      <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
      <p v-if="!result.changes.length" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('Nothing to fix.') }}</span></p>
      <ul v-else class="list-group list-group-flush we-list">
        <li v-for="c in result.changes" :key="keyOf(c)" class="list-group-item">
          <label class="form-check">
            <input class="form-check-input" type="checkbox" :checked="!off.has(keyOf(c))" @change="toggle(c)" />
            <span class="form-check-label"><span class="badge bg-blue-lt me-1">{{ t(KIND[c.kind] || c.kind) }}</span><span class="we-from">{{ c.from }}</span> → <strong>{{ c.to }}</strong><span v-if="c.viaRedirect" class="wi-hint"> ({{ t('redirect') }})</span></span>
          </label>
        </li>
      </ul>
      <details v-if="result.missing.length" class="we-details">
        <summary>{{ t('{n} pages have no local page yet', { n: result.missing.length }) }}</summary>
        <ul class="we-plain">
          <li v-for="m in result.missing" :key="m.title">{{ m.title }} <span class="wi-hint">({{ m.qid }})</span></li>
        </ul>
      </details>
      <div v-if="result.changes.length" class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || stale || off.size >= result.changes.length" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }}</button>
      </div>
    </template>
  </div>
</template>
