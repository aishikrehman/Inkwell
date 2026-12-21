<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { loadSet, type PresentTag, type TagSet } from '@/components/tagger/tags';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Answer { text: string; added: string[]; removed: string[]; skipped: string[]; present: PresentTag[]; grouped: boolean }

const set = ref<TagSet>(loadSet(props.ctx.wiki));
watch(() => props.ctx.wiki, (w) => { set.value = loadSet(w); present.value = null; });
const date = ref('');
const group = ref(true);
const busy = ref(false);
const error = ref('');
const present = ref<PresentTag[] | null>(null);
const want = ref<Record<string, boolean>>({});
const basis = ref('');
const stale = computed(() => present.value !== null && basis.value !== props.ctx.text);
const has = (key: string) => !!present.value?.some((p) => p.key === key);
const add = computed(() => set.value.tags.filter((tg) => want.value[tg.key] && !has(tg.key)).map((tg) => tg.key));
const remove = computed(() => set.value.tags.filter((tg) => !want.value[tg.key] && has(tg.key)).map((tg) => tg.key));

function reloadSet() { set.value = loadSet(props.ctx.wiki); }

async function call(addKeys: string[], removeKeys: string[]) {
  return post<Answer>('/api/wikiedit/tags', { wiki: props.ctx.wiki, text: props.ctx.text, set: set.value, add: addKeys, remove: removeKeys, date: date.value.trim(), group: group.value });
}

async function read() {
  reloadSet();
  if (!set.value.tags.length) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await call([], []);
    present.value = r.present;
    basis.value = text;
    want.value = Object.fromEntries(set.value.tags.map((tg) => [tg.key, r.present.some((p) => p.key === tg.key)]));
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function propose() {
  if (!add.value.length && !remove.value.length) return;
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const r = await call(add.value, remove.value);
    if (r.text === text) { error.value = t('No change needed'); return; }
    emit('propose', { tool: 'tags', label: t('Maintenance tags'), basis: text, text: r.text, use: { tagsAdded: r.added, tagsRemoved: r.removed } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <template v-if="!set.tags.length">
      <p class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('No tag set for this wiki yet. Set one up in the Tagger tool; it is kept in this browser.') }}</span></p>
      <div class="wi-actions">
        <router-link to="/tool/tagger" class="btn btn-sm" target="_blank"><i class="ti ti-tags me-1"></i>{{ t('Open Tagger') }}</router-link>
        <button type="button" class="btn btn-sm" @click="reloadSet"><i class="ti ti-refresh me-1"></i>{{ t('Read again') }}</button>
      </div>
    </template>
    <template v-else>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !ctx.text.trim()" @click="read"><i class="ti ti-search me-1"></i>{{ present ? t('Read again') : t('Read tags') }}</button>
      </div>
      <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <template v-if="present">
        <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
        <div class="we-checks we-scroll">
          <label v-for="tg in set.tags" :key="tg.key" class="form-check">
            <input v-model="want[tg.key]" class="form-check-input" type="checkbox" />
            <span class="form-check-label">{{ tg.label }} <code class="we-code">{{ tg.name }}</code><span v-if="has(tg.key)" class="badge bg-green-lt ms-1">{{ t('on the page') }}</span></span>
          </label>
        </div>
        <input v-model="date" class="form-control form-control-sm" :placeholder="t('Date (optional)')" :aria-label="t('Date')" />
        <label v-if="set.multiple" class="form-check mt-2"><input v-model="group" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Group in {name}', { name: set.multiple }) }}</span></label>
        <div class="wi-actions">
          <button type="button" class="btn btn-sm btn-primary" :disabled="busy || stale || (!add.length && !remove.length)" @click="propose"><i class="ti ti-arrows-diff me-1"></i>{{ t('Review changes') }} (+{{ add.length }} −{{ remove.length }})</button>
        </div>
      </template>
    </template>
  </div>
</template>
