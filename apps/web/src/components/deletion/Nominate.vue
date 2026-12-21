<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import PlanView from './PlanView.vue';
import type { Config, Plan, SaveResult } from './types';

const props = defineProps<{ wiki: string; config: Config; title?: string }>();

const step = ref(1);
const page = ref(props.title || '');
const info = ref<{ title: string; ns: number; creator: string | null } | null>(null);
const f = reactive({ kind: '' as '' | 'speedy' | 'prod' | 'discussion', criteria: [] as string[], venue: '', reason: '', notify: true, note: '' });
const logKey = () => `wi-deletion-log:${props.wiki}`;
const userLog = ref(readStore<string>(logKey(), ''));
watch(userLog, (v) => writeStore(logKey(), v));
watch(() => props.wiki, () => { userLog.value = readStore<string>(logKey(), ''); reset(); });

const plan = ref<Plan | null>(null);
const result = ref<SaveResult | null>(null);
const busy = ref(false);
const error = ref('');

const KINDS = computed(() => [
  { id: 'speedy' as const, icon: 'bolt', label: 'Speedy deletion', on: !!props.config.speedy, ns: props.config.speedy?.namespaces || [] },
  { id: 'prod' as const, icon: 'clock-hour-4', label: 'Proposed deletion', on: !!props.config.prod, ns: props.config.prod?.namespaces || [] },
  { id: 'discussion' as const, icon: 'messages', label: 'Deletion discussion', on: props.config.venues.length > 0, ns: [] as number[] },
]);
const fits = (ns: number[]) => !info.value || !ns.length || ns.includes(info.value.ns);
const venues = computed(() => props.config.venues.filter((v) => fits(v.namespaces)));
const criteria = computed(() => props.config.speedy?.criteria || []);
const ready = computed(() => !!f.kind && (f.kind === 'speedy' ? !criteria.value.length || f.criteria.length > 0 : !!f.reason.trim() && (f.kind !== 'discussion' || !!f.venue)));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');

function reset() {
  step.value = 1;
  info.value = null;
  plan.value = null;
  result.value = null;
  error.value = '';
}

async function findPage() {
  error.value = '';
  if (!page.value.trim()) return;
  busy.value = true;
  try {
    info.value = await get(`/api/deletion/page?wiki=${encodeURIComponent(props.wiki)}&title=${encodeURIComponent(page.value.trim())}`);
    step.value = 2;
    if (!f.kind) f.kind = KINDS.value.find((k) => k.on && fits(k.ns))?.id || '';
    if (!f.venue) f.venue = venues.value[0]?.id || '';
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

const payload = () => ({ wiki: props.wiki, title: info.value?.title, kind: f.kind, criteria: f.criteria, venue: f.venue, reason: f.reason, notify: f.notify, userLog: userLog.value.trim() || undefined, note: f.note });

async function preview() {
  error.value = '';
  busy.value = true;
  try {
    plan.value = await post<Plan>('/api/deletion/plan', payload());
    step.value = 3;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function save() {
  if (!plan.value) return;
  error.value = '';
  busy.value = true;
  try {
    result.value = await post<SaveResult>('/api/deletion/save', { ...payload(), expect: plan.value.edits.map((e) => ({ title: e.title, revid: e.revid })) });
    step.value = 4;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

function again() {
  page.value = '';
  Object.assign(f, { criteria: [], reason: '', note: '' });
  reset();
}
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-5 wi-col">
      <ZSteps :step="step" :labels="['Page', 'Process', 'Review', 'Saved']" />
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-1"></i>{{ t('Page') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Page to nominate')">
            <div class="input-group">
              <input v-model="page" class="form-control" :disabled="step > 2" @keydown.enter="findPage" />
              <button v-if="step <= 2" type="button" class="btn" :class="step === 1 ? 'btn-primary' : ''" :disabled="busy || !page.trim()" @click="findPage"><i class="ti ti-search me-1"></i>{{ t('Find') }}</button>
            </div>
          </ZField>
          <p v-if="info" class="small mb-0">
            <a :href="wikiUrl(info.title)" target="_blank" rel="noopener">{{ info.title }}</a>
            <span class="text-secondary"> · {{ t('Created by') }} </span>
            <a v-if="info.creator" :href="wikiUrl(`User:${info.creator}`)" target="_blank" rel="noopener">{{ info.creator }}</a><span v-else class="text-secondary">—</span>
          </p>
        </div>
      </div>

      <div v-if="step >= 2" class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Process') }}</h3></div>
        <div class="card-body">
          <div class="wi-del-kinds" role="radiogroup" :aria-label="t('Process')">
            <label v-for="k in KINDS" :key="k.id" class="wi-del-kind" :class="{ 'is-on': f.kind === k.id, 'is-off': !k.on }">
              <input v-model="f.kind" type="radio" name="wi-del-kind" :value="k.id" :disabled="!k.on || step > 2" class="visually-hidden" />
              <i :class="`ti ti-${k.icon}`"></i>
              <span>{{ t(k.label) }}</span>
              <small v-if="!k.on" class="text-secondary">{{ t('Not set up') }}</small>
              <small v-else-if="!fits(k.ns)" class="text-warning"><i class="ti ti-alert-triangle"></i> {{ t('Not for this namespace') }}</small>
            </label>
          </div>

          <fieldset :disabled="step > 2">
            <ZField v-if="f.kind === 'speedy' && criteria.length" :label="t('Criteria')">
              <div class="wi-del-crit">
                <label v-for="c in criteria" :key="c.code" class="form-check" :class="{ 'text-secondary': !fits(c.namespaces) }">
                  <input v-model="f.criteria" class="form-check-input" type="checkbox" :value="c.code" />
                  <span class="form-check-label"><strong>{{ c.code }}</strong> {{ c.label }}</span>
                </label>
              </div>
            </ZField>
            <ZField v-if="f.kind === 'discussion'" :label="t('Venue')">
              <select v-model="f.venue" class="form-select">
                <option v-for="v in config.venues" :key="v.id" :value="v.id">{{ v.label }}{{ fits(v.namespaces) ? '' : ' ⚠' }}</option>
              </select>
            </ZField>
            <ZField v-if="f.kind" :label="t('Reason')" :help="f.kind === 'speedy' ? t('Optional for speedy deletion.') : t('Your signature is added by the template text set for this wiki.')">
              <textarea v-model="f.reason" class="form-control" rows="3" maxlength="2000"></textarea>
            </ZField>
            <label class="form-check"><input v-model="f.notify" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Notify the creator') }}</span></label>
            <ZField :label="t('Your log page')" :help="t('Optional. A page in your user space where each nomination is listed. Kept for this wiki.')">
              <input v-model="userLog" class="form-control" :placeholder="boot.user ? `User:${boot.user.username}/…` : ''" />
            </ZField>
            <ZField :label="t('Edit summary note')"><input v-model="f.note" class="form-control" maxlength="200" /></ZField>
          </fieldset>
          <div class="wi-actions">
            <button v-if="step === 2" type="button" class="btn btn-primary" :disabled="busy || !ready" @click="preview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
            <button v-else-if="step === 3" type="button" class="btn" :disabled="busy" @click="step = 2"><i class="ti ti-pencil me-1"></i>{{ t('Change') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="col-12 col-xl-7 wi-col">
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
        <div v-if="!plan" class="card-body text-secondary">{{ t('Find the page, pick a process and preview the edits.') }}</div>
        <div v-else class="card-body">
          <PlanView :plan="plan" :wiki="wiki" :result="result" />
          <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
          <div class="wi-actions">
            <button v-if="step === 3" type="button" class="btn btn-danger" :disabled="busy || !boot.user" @click="save"><i class="ti ti-send me-1"></i>{{ t('Save {n} edits', { n: plan.edits.length }) }}</button>
            <button v-else-if="step === 4" type="button" class="btn btn-primary" @click="again"><i class="ti ti-plus me-1"></i>{{ t('Nominate another page') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-del-kinds { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .5rem; margin-bottom: 1rem; }
.wi-del-kind { display: flex; flex-direction: column; align-items: center; gap: .25rem; padding: .75rem .5rem; min-height: 5rem; border: 1px solid var(--z-border); border-radius: .75rem; cursor: pointer; text-align: center; }
.wi-del-kind .ti { font-size: 1.375rem; color: var(--z-brand); }
.wi-del-kind.is-on { border-color: var(--z-brand); background: var(--z-brand-soft); }
.wi-del-kind.is-off { opacity: .55; cursor: not-allowed; }
.wi-del-kind:focus-within { outline: 2px solid var(--z-brand); outline-offset: 2px; }
.wi-del-crit { max-height: 16rem; overflow: auto; display: flex; flex-direction: column; gap: .25rem; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
</style>
