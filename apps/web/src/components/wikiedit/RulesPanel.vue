<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore } from '@/lib/store';
import { cleanRules, type ApplyResult, type Rule, type RulePack } from '@/components/batchedit/shared';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Source { id: string; name: string; rules: Rule[] }

const builtin = ref<RulePack[]>([]);
const pick = ref('quick');
const rules = ref<Rule[]>([]);
const quick = ref<Rule>({ kind: 'plain', name: '', find: '', replace: '', flags: '', enabled: true, mainOnly: false });
const busy = ref(false);
const error = ref('');
const hits = ref<ApplyResult['hits'] | null>(null);

function safe(v: unknown): Rule[] {
  try { return cleanRules(v); } catch { return []; }
}

const sources = computed<Source[]>(() => {
  const out: Source[] = [];
  const current = safe(readStore<{ rules?: unknown }>('wi-batchedit:settings', {}).rules ?? []);
  if (current.length) out.push({ id: 'current', name: t('Batch editor: current rules'), rules: current });
  for (const [name, list] of Object.entries(readStore<Record<string, unknown>>('wi-batchedit:packs', {}))) {
    const r = safe(list);
    if (r.length) out.push({ id: `saved:${name}`, name: `${t('Saved pack')}: ${name}`, rules: r });
  }
  for (const p of builtin.value) out.push({ id: `builtin:${p.id}`, name: `${t('Built-in pack')}: ${t(p.name)}`, rules: p.rules });
  return out;
});

onMounted(async () => {
  try { builtin.value = (await get<{ packs: RulePack[] }>('/api/batchedit/packs')).packs; } catch {}
});

function choose() {
  hits.value = null;
  const s = sources.value.find((x) => x.id === pick.value);
  rules.value = s ? s.rules.map((r) => ({ ...r })) : [];
}

const active = computed<Rule[]>(() => (pick.value === 'quick' ? (quick.value.find ? [{ ...quick.value, name: quick.value.name || t('Find and replace') }] : []) : rules.value.filter((r) => r.enabled !== false)));
const label = (r: Rule, i: number) => r.name || (r.kind === 'dupcats' ? t('Remove duplicate categories') : `${r.find || ''} → ${r.replace || ''}`) || `#${i + 1}`;

function toggleRegex() { quick.value.kind = quick.value.kind === 'regex' ? 'plain' : 'regex'; }
function toggleCase() { quick.value.flags = (quick.value.flags || '').includes('i') ? '' : 'i'; }

async function run() {
  if (!active.value.length) return;
  busy.value = true;
  error.value = '';
  hits.value = null;
  const text = props.ctx.text;
  try {
    const r = await post<ApplyResult>('/api/wikiedit/rules', { wiki: props.ctx.wiki, text, rules: active.value });
    hits.value = r.hits;
    if (!r.changed) return;
    const names = r.hits.filter((h) => h.count > 0 && !h.blocked && !h.error).map((h) => h.name);
    emit('propose', { tool: 'rules', label: t('Find & replace rules'), basis: text, text: r.text, use: { rules: names } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <select v-model="pick" class="form-select form-select-sm" :aria-label="t('Rules')" @change="choose">
      <option value="quick">{{ t('One find and replace') }}</option>
      <option v-for="s in sources" :key="s.id" :value="s.id">{{ s.name }} ({{ s.rules.length }})</option>
    </select>
    <div v-if="pick === 'quick'" class="we-sub">
      <input v-model="quick.find" class="form-control form-control-sm wi-mono" :placeholder="t('Find')" :aria-label="t('Find')" spellcheck="false" />
      <input v-model="quick.replace" class="form-control form-control-sm wi-mono mt-1" :placeholder="t('Replace with')" :aria-label="t('Replace with')" spellcheck="false" />
      <div class="we-checks mt-1">
        <label class="form-check"><input class="form-check-input" type="checkbox" :checked="quick.kind === 'regex'" @change="toggleRegex" /><span class="form-check-label">{{ t('Regular expression') }}</span></label>
        <label class="form-check"><input class="form-check-input" type="checkbox" :checked="(quick.flags || '').includes('i')" @change="toggleCase" /><span class="form-check-label">{{ t('Ignore case') }}</span></label>
        <label class="form-check"><input v-model="quick.mainOnly" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Main text only') }}</span></label>
      </div>
    </div>
    <ul v-else-if="rules.length" class="list-group list-group-flush we-list we-scroll">
      <li v-for="(r, i) in rules" :key="i" class="list-group-item">
        <label class="form-check"><input v-model="r.enabled" class="form-check-input" type="checkbox" /><span class="form-check-label wi-mono">{{ label(r, i) }}</span></label>
      </li>
    </ul>
    <p class="wi-hint mt-1"><router-link to="/tool/batchedit" target="_blank">{{ t('Make and save rule packs in the Batch editor.') }}</router-link></p>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !active.length || !ctx.text" @click="run"><i class="ti ti-player-play me-1"></i>{{ busy ? t('Working…') : t('Run') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <ul v-if="hits" class="we-plain">
      <li v-for="h in hits" :key="h.index">
        <span class="wi-mono">{{ h.name }}</span>:
        <span v-if="h.error" class="we-red">{{ h.error }}</span>
        <span v-else-if="h.blocked">{{ t('undone (it touched protected text)') }}</span>
        <span v-else>{{ t('{n} replacements', { n: h.count }) }}</span>
      </li>
      <li v-if="hits.every((h) => !h.count)" class="wi-hint">{{ t('Nothing to change.') }}</li>
    </ul>
  </div>
</template>
