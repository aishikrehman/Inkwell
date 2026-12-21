<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { diffUrl, pageUrl, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import ZModal from '@/components/z/ZModal.vue';
import ZField from '@/components/z/ZField.vue';
import { usePlainKeys } from '@/components/z/keys';
import { toast } from '@/components/z/toast';
import { LEVEL_BADGE, riskTone, type Change } from './patrol';

interface Warning { label: string; template: string }
const props = defineProps<{ change: Change | null; wiki: string; position: string; warnings: Warning[]; summaries: string[] }>();
const emit = defineEmits<{ next: []; prev: []; acted: [what: string] }>();

const diff = reactive({ html: '', text: null as string | null, loading: false, error: '', latest: null as number | null });
let seq = 0;

async function loadDiff() {
  const c = props.change;
  Object.assign(diff, { html: '', text: null, error: '', latest: null });
  if (!c || !c.revid) return;
  const s = ++seq;
  diff.loading = true;
  try {
    const r = await get<{ html: string; text: string | null; latest: number | null }>(`/api/patrol/diff?wiki=${encodeURIComponent(props.wiki)}&revid=${c.revid}${c.oldRevid ? `&oldid=${c.oldRevid}` : ''}`);
    if (s !== seq) return;
    Object.assign(diff, { html: r.html, text: r.text, latest: r.latest });
    if (r.latest && r.latest !== c.revid) c.stale = true;
  } catch (e) {
    if (s === seq) diff.error = errText(e);
  } finally {
    if (s === seq) diff.loading = false;
  }
}
watch(() => props.change?.key, loadDiff, { immediate: true });

const me = computed(() => boot.user?.username || '');
const own = computed(() => !!props.change && props.change.user === me.value);
const canAct = computed(() => !!boot.user && !!props.change && !own.value && !!props.change.revid);
const canPatrol = computed(() => !!boot.user && !!props.change?.rcid && props.change.patrolled !== 'yes' && props.change.patrolled !== 'auto');
const risk = computed(() => riskTone(props.change?.risk));
const level = computed(() => (props.change?.level ? LEVEL_BADGE[props.change.level] : null));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const busy = ref(false);

type Dialog = 'rollback' | 'undo' | 'warn' | 'thank' | null;
const dialog = ref<Dialog>(null);
const form = reactive({ reason: '', note: '', template: '', heading: '' });
const plan = ref<{ count: number; restoreUser: string; latest: number } | null>(null);
const planError = ref('');
const talk = ref<{ title: string; exists: boolean; heading: string; level: number } | null>(null);

function open(d: Exclude<Dialog, null>) {
  if (!canAct.value || busy.value) return;
  Object.assign(form, { reason: props.summaries[0] || '', note: '', template: '', heading: '' });
  dialog.value = d;
  if (d === 'rollback') loadPlan();
  if (d === 'warn') loadTalk();
}

async function loadPlan() {
  const c = props.change!;
  plan.value = null;
  planError.value = '';
  try {
    plan.value = await get(`/api/patrol/revert-plan?wiki=${encodeURIComponent(props.wiki)}&title=${encodeURIComponent(c.title)}&user=${encodeURIComponent(c.user)}`);
  } catch (e) {
    planError.value = errText(e);
  }
}

async function loadTalk() {
  const c = props.change!;
  talk.value = null;
  try {
    talk.value = await get(`/api/patrol/talk?wiki=${encodeURIComponent(props.wiki)}&user=${encodeURIComponent(c.user)}`);
    const next = Math.min(4, (talk.value?.level || 0) + 1);
    const pick = props.warnings.find((w) => new RegExp(`${next}(im)?\\s*(\\||$)`).test(w.template)) || props.warnings[0];
    if (pick && !form.template) form.template = pick.template;
  } catch {
    talk.value = null;
  }
}

const noteText = computed(() => [form.reason, form.note].map((x) => x.trim()).filter(Boolean).join('; '));

async function act(what: string, url: string, payload: Record<string, unknown>, ok: string) {
  const c = props.change;
  if (!c || busy.value) return;
  busy.value = true;
  try {
    const r = await post<{ revid?: number | null; title?: string }>(url, { wiki: props.wiki, ...payload });
    dialog.value = null;
    c.done = what;
    const link = r?.revid && targetWiki.value ? diffUrl(targetWiki.value, r.revid) : undefined;
    toast('success', ok, link ? { href: link, link: t('diff') } : {});
    emit('acted', what);
  } catch (e) {
    toast('error', errText(e));
  } finally {
    busy.value = false;
  }
}

const doRollback = () => plan.value && act('reverted', '/api/patrol/rollback', { title: props.change!.title, user: props.change!.user, latest: plan.value.latest, note: noteText.value }, t('Reverted {user} on {title}.', { user: props.change!.user, title: props.change!.title }));
const doUndo = () => act('undone', '/api/patrol/undo', { title: props.change!.title, user: props.change!.user, revid: props.change!.revid, note: noteText.value }, t('Undid the edit on {title}.', { title: props.change!.title }));
const doThank = () => act('thanked', '/api/patrol/thank', { revid: props.change!.revid }, t('Thanked {user}.', { user: props.change!.user }));
const doWarn = () => form.template && act('warned', '/api/patrol/warn', { user: props.change!.user, page: props.change!.title, revid: props.change!.revid, template: form.template, heading: form.heading || undefined }, t('Warned {user}.', { user: props.change!.user }));
function doPatrol() {
  const c = props.change;
  if (!c || !canPatrol.value || busy.value) return;
  act('patrolled', '/api/patrol/patrolled', { rcid: c.rcid, revid: c.revid }, t('Marked as patrolled.')).then(() => { if (c.done === 'patrolled') c.patrolled = 'yes'; });
}

usePlainKeys({
  j: () => emit('next'), arrowdown: () => emit('next'),
  k: () => emit('prev'), arrowup: () => emit('prev'),
  r: () => open('rollback'), u: () => open('undo'), w: () => open('warn'), t: () => open('thank'), m: doPatrol,
}, () => !!props.change && !dialog.value);

const DONE: Record<string, [string, string]> = {
  reverted: ['ti-arrow-back-up', 'Reverted'], undone: ['ti-arrow-back-up', 'Undone'], warned: ['ti-alert-triangle', 'Warned'], thanked: ['ti-heart', 'Thanked'], patrolled: ['ti-shield-check', 'Patrolled'],
};
</script>

<template>
  <div class="card wi-pt-panel">
    <div v-if="!change" class="card-body text-secondary wi-pt-empty"><i class="ti ti-hand-click me-1"></i>{{ t('Pick a change from the list, or press J.') }}</div>
    <template v-else>
      <div class="card-header wi-pt-head">
        <div class="wi-pt-title">
          <a :href="wikiUrl(change.title)" target="_blank" rel="noopener" class="fw-bold">{{ change.title }}</a>
          <span class="text-secondary small ms-2">{{ position }}</span>
        </div>
        <div class="wi-pt-meta">
          <a :href="wikiUrl(`Special:Contributions/${change.user}`)" target="_blank" rel="noopener"><i class="ti ti-user me-1"></i>{{ change.user }}</a>
          <span v-if="level" class="badge" :class="level[0]">{{ t(level[1]) }}</span>
          <span v-if="change.editcount !== null" class="text-secondary small">{{ t('{n} edits', { n: change.editcount }) }}</span>
          <span class="badge" :class="risk.cls"><i :class="`ti ti-${risk.icon} me-1`"></i>{{ t(risk.label) }}<template v-if="typeof change.risk === 'number'"> · {{ Math.round(change.risk * 100) }}%</template></span>
          <span v-if="change.type === 'new'" class="badge bg-blue-lt"><i class="ti ti-file-plus me-1"></i>{{ t('New page') }}</span>
          <span v-if="change.patrolled === 'no'" class="badge bg-yellow-lt"><i class="ti ti-eye-off me-1"></i>{{ t('Unpatrolled') }}</span>
          <span class="wi-pt-delta" :class="change.delta < 0 ? 'is-neg' : 'is-pos'">{{ change.delta > 0 ? '+' : '' }}{{ change.delta }}</span>
          <span class="text-secondary small">{{ formatDate(change.timestamp) }}</span>
          <span v-for="tg in change.tags" :key="tg" class="badge bg-secondary-lt">{{ tg }}</span>
        </div>
        <p v-if="change.comment" class="wi-pt-comment"><i class="ti ti-message me-1"></i>{{ change.comment }}</p>
      </div>
      <div v-if="change.stale" class="wi-msg is-notice m-3 mb-0"><i class="ti ti-refresh-alert"></i><span>{{ t('The page was edited again after this change. Check the latest version before acting.') }}</span></div>
      <div v-if="change.done" class="wi-msg is-success m-3 mb-0"><i :class="`ti ${DONE[change.done]?.[0] || 'ti-check'}`"></i><span>{{ t(DONE[change.done]?.[1] || 'Done') }}</span></div>

      <div class="wi-pt-bar" role="toolbar" :aria-label="t('Actions')">
        <button type="button" class="btn btn-sm" :title="t('Previous')" @click="emit('prev')"><i class="ti ti-arrow-up"></i><kbd>K</kbd></button>
        <button type="button" class="btn btn-sm" :title="t('Next')" @click="emit('next')"><i class="ti ti-arrow-down"></i><kbd>J</kbd></button>
        <span class="wi-pt-sep"></span>
        <template v-if="boot.user">
          <button type="button" class="btn btn-sm btn-outline-danger" :disabled="!canAct || busy" @click="open('rollback')"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Rollback') }}<kbd>R</kbd></button>
          <button type="button" class="btn btn-sm" :disabled="!canAct || busy" @click="open('undo')"><i class="ti ti-arrow-back me-1"></i>{{ t('Undo') }}<kbd>U</kbd></button>
          <button type="button" class="btn btn-sm" :disabled="!canAct || busy" @click="open('warn')"><i class="ti ti-alert-triangle me-1"></i>{{ t('Warn') }}<kbd>W</kbd></button>
          <button type="button" class="btn btn-sm" :disabled="!canAct || busy" @click="open('thank')"><i class="ti ti-heart me-1"></i>{{ t('Thank') }}<kbd>T</kbd></button>
          <button type="button" class="btn btn-sm" :disabled="!canPatrol || busy" @click="doPatrol"><i class="ti ti-shield-check me-1"></i>{{ t('Mark patrolled') }}<kbd>M</kbd></button>
        </template>
        <span v-else class="text-secondary small"><i class="ti ti-lock me-1"></i>{{ t('Log in to act on changes.') }}</span>
        <a v-if="change.revid && targetWiki" class="btn btn-sm btn-ghost-secondary ms-auto" :href="diffUrl(targetWiki, change.revid)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('On the wiki') }}</a>
      </div>

      <div class="wi-pt-diff">
        <div v-if="diff.loading" class="card-body text-secondary">{{ t('Loading…') }}</div>
        <div v-else-if="diff.error" class="wi-msg is-error m-3"><i class="ti ti-alert-circle"></i><span>{{ diff.error }}</span></div>
        <pre v-else-if="diff.text !== null" class="wi-pt-newtext">{{ diff.text }}</pre>
        <DiffTable v-else-if="diff.html" :html="diff.html" />
        <div v-else class="card-body text-secondary">{{ t('No visible change.') }}</div>
      </div>
    </template>

    <ZModal :open="dialog === 'rollback'" :title="t('Revert {user}?', { user: change?.user || '' })" :primary="t('Revert')" danger icon="arrow-back-up" @update:open="dialog = null" @primary="doRollback">
      <p v-if="planError" class="text-danger">{{ planError }}</p>
      <p v-else-if="!plan">{{ t('Loading…') }}</p>
      <p v-else>{{ t('Reverts {n} edits back to the version by {to}.', { n: plan.count, to: plan.restoreUser }) }}</p>
      <ZField v-if="summaries.length" :label="t('Reason')">
        <select v-model="form.reason" class="form-select"><option value="">—</option><option v-for="s in summaries" :key="s" :value="s">{{ s }}</option></select>
      </ZField>
      <ZField :label="t('Note')"><input v-model="form.note" class="form-control" maxlength="200" /></ZField>
    </ZModal>

    <ZModal :open="dialog === 'undo'" :title="t('Undo this edit?')" :primary="t('Undo')" icon="arrow-back" @update:open="dialog = null" @primary="doUndo">
      <ZField v-if="summaries.length" :label="t('Reason')">
        <select v-model="form.reason" class="form-select"><option value="">—</option><option v-for="s in summaries" :key="s" :value="s">{{ s }}</option></select>
      </ZField>
      <ZField :label="t('Note')"><input v-model="form.note" class="form-control" maxlength="200" /></ZField>
    </ZModal>

    <ZModal :open="dialog === 'warn'" :title="t('Warn {user}', { user: change?.user || '' })" :primary="t('Post warning')" icon="alert-triangle" @update:open="dialog = null" @primary="doWarn">
      <p v-if="talk" class="small">
        <span class="badge" :class="talk.level >= 3 ? 'bg-red-lt' : talk.level ? 'bg-yellow-lt' : 'bg-green-lt'">{{ talk.level ? t('Level {n} this month', { n: talk.level }) : t('No warning this month') }}</span>
      </p>
      <div v-if="!warnings.length" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Add warning templates under Warnings first.') }}</span></div>
      <ZField v-else :label="t('Template')">
        <select v-model="form.template" class="form-select"><option v-for="w in warnings" :key="w.template" :value="w.template">{{ w.label }}</option></select>
      </ZField>
      <ZField :label="t('Section heading')" :help="t('Empty: this month, as most wikis do. Warnings of the same month go under one heading.')">
        <input v-model="form.heading" class="form-control" :placeholder="talk?.heading || ''" maxlength="200" />
      </ZField>
    </ZModal>

    <ZModal :open="dialog === 'thank'" :title="t('Thank {user} for this edit?', { user: change?.user || '' })" :primary="t('Thank')" icon="heart" @update:open="dialog = null" @primary="doThank">
      <p class="small text-secondary">{{ t('The thanks are public in the thanks log.') }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-pt-panel { min-width: 0; }
.wi-pt-empty { padding: 3rem 1rem; text-align: center; }
.wi-pt-head { display: block; }
.wi-pt-title { font-size: 1.0625rem; overflow-wrap: anywhere; }
.wi-pt-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .375rem .5rem; margin-top: .375rem; }
.wi-pt-comment { margin: .5rem 0 0; font-size: .875rem; color: var(--z-fg-muted); overflow-wrap: anywhere; }
.wi-pt-delta { font-weight: 600; font-variant-numeric: tabular-nums; }
.wi-pt-delta.is-pos { color: var(--z-green); }
.wi-pt-delta.is-neg { color: var(--z-red); }
.wi-pt-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .375rem; padding: .75rem 1rem; border-bottom: 1px solid var(--z-border, #eaecf0); }
.wi-pt-bar .btn { min-height: 2.5rem; }
.wi-pt-bar kbd { margin-left: .375rem; font-size: .6875rem; padding: .05rem .3rem; opacity: .75; }
.wi-pt-sep { width: 1px; height: 1.5rem; background: var(--z-border, #eaecf0); margin: 0 .25rem; }
.wi-pt-diff { overflow: auto; max-height: 70vh; }
.wi-pt-newtext { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: 1rem; font-size: .875rem; line-height: 1.5; }
</style>
