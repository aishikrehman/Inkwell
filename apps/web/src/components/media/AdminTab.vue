<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { target, targetWiki } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import FileBatch from '@/pages/tools/FileBatch.vue';
import AccessNote from './AccessNote.vue';
import MdStatus, { type StatusKind } from './MdStatus.vue';
import { fileUrl, prettyBytes, sleep } from './shared';

type View = 'nowcommons' | 'duplicates' | 'uploads' | 'dr' | 'file' | 'batch';
interface Rights { loggedIn: boolean; username: string | null; groups: string[]; blocked: boolean; can: { delete: boolean; protect: boolean; upload: boolean; reupload: boolean; revert: boolean }; missingGrants: string[] }
interface Info { rights: Rights | null; reasons: { group: string; reasons: string[] }[]; levels: string[]; nowCommons: string | null; commons: boolean; message: string }
interface NcItem { title: string; name: string; thumb: string | null; commonsName: string; commonsExists: boolean; commonsThumb: string | null; same: boolean; sameName: boolean; usage: number; state: '' | 'busy' | 'done' | 'failed'; message: string }
interface DupGroup { sha1: string; size: number; files: { name: string; timestamp: string | null }[] }
interface ScanItem { title: string; name: string; thumb: string | null; uploader: string | null; timestamp: string | null; noLicense: boolean; noSource: boolean; noDescription: boolean; tagged: string[]; pick: boolean; state: '' | 'busy' | 'done' | 'same' | 'failed'; message: string }
interface DrStep { kind: 'subpage' | 'tag' | 'log' | 'notify'; title: string; exists: boolean; revid: number | null; before: string; after: string; summary: string; state: '' | 'busy' | 'done' | 'failed'; message: string }
interface DrPlan { file: string; subpage: string; uploader: string | null; steps: DrStep[] }
interface Version { timestamp: string; user: string | null; comment: string; size: number; archivename: string | null; thumb: string | null; url: string | null; current: boolean }
interface History { title: string; exists: boolean; local: boolean; versions: Version[]; protection: { type: string; level: string; expiry: string }[] }

const props = defineProps<{ view?: string }>();
const emit = defineEmits<{ replace: [from: string, to: string] }>();
const VIEWS: { id: View; label: string; icon: string; local?: boolean }[] = [
  { id: 'nowcommons', label: 'Now on Commons', icon: 'cloud-check', local: true },
  { id: 'duplicates', label: 'Duplicates', icon: 'copy' },
  { id: 'uploads', label: 'Check uploads', icon: 'file-alert' },
  { id: 'dr', label: 'Deletion request', icon: 'trash-x' },
  { id: 'file', label: 'One file', icon: 'file-settings' },
  { id: 'batch', label: 'Batch changes', icon: 'photo-edit' },
];
const view = ref<View>(VIEWS.find((v) => v.id === props.view)?.id || 'nowcommons');
watch(() => props.view, (v) => { const f = VIEWS.find((x) => x.id === v); if (f) view.value = f.id; });

const info = ref<Info | null>(null);
const error = ref('');
const busy = ref('');
const can = computed(() => info.value?.rights?.can || { delete: false, protect: false, upload: false, reupload: false, revert: false });
const views = computed(() => VIEWS.filter((v) => !(v.local && info.value?.commons)));

async function loadInfo() {
  info.value = null;
  if (!target.value) return;
  try {
    info.value = await get<Info>(`/api/media/admin/rights?wiki=${encodeURIComponent(target.value)}`);
    if (info.value.commons && view.value === 'nowcommons') view.value = 'duplicates';
  } catch (e) {
    error.value = errText(e);
  }
}
watch([target, () => boot.user], loadInfo, { immediate: true });

const furl = (name: string) => fileUrl(targetWiki.value?.url, 'File', name);
const curl = (name: string) => fileUrl('https://commons.wikimedia.org', 'File', name);
const commonsPage = (title: string) => `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/')}`;

const nc = reactive({ template: '', items: [] as NcItem[], truncated: false, loaded: false });
async function loadNc() {
  busy.value = 'nc';
  error.value = '';
  try {
    const r = await post<{ template: string | null; items: Omit<NcItem, 'state' | 'message'>[]; truncated: boolean }>('/api/media/admin/nowcommons', { wiki: target.value, template: nc.template || undefined });
    nc.items = r.items.map((x) => ({ ...x, state: '', message: '' }));
    nc.truncated = r.truncated;
    nc.loaded = true;
    if (!r.template) error.value = t('No NowCommons template was found on this wiki; give its name.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}
function ncLook(i: NcItem): { kind: StatusKind; text: string } {
  if (!i.commonsExists) return { kind: 'bad', text: t('Not on Commons') };
  if (!i.same) return { kind: 'warn', text: t('Different file') };
  if (!i.sameName && i.usage) return { kind: 'warn', text: t('Same file, other name, in use') };
  return { kind: 'ok', text: t('Same file') };
}
async function ncDelete(i: NcItem) {
  i.state = 'busy';
  try {
    await post('/api/media/admin/delete', { wiki: target.value, title: i.title, commonsName: i.commonsName });
    i.state = 'done';
  } catch (e) {
    i.state = 'failed';
    i.message = errText(e);
  }
}

const dups = reactive({ groups: [] as DupGroup[], scanned: 0, truncated: false, loaded: false });
async function loadDups() {
  busy.value = 'dups';
  error.value = '';
  try {
    const r = await post<{ groups: DupGroup[]; scanned: number; truncated: boolean }>('/api/media/admin/duplicates', { wiki: target.value });
    Object.assign(dups, r, { loaded: true });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

const scan = reactive({ category: '', tags: '', limit: 100, items: [] as ScanItem[], scanned: 0, loaded: false, template: '', params: '', delay: 5, stop: false });
async function loadScan() {
  busy.value = 'scan';
  error.value = '';
  try {
    const r = await post<{ items: Omit<ScanItem, 'pick' | 'state' | 'message'>[]; scanned: number }>('/api/media/admin/scan', {
      wiki: target.value, limit: scan.limit, licenseCategory: scan.category, tagTemplates: scan.tags.split('\n').map((x) => x.trim()).filter(Boolean),
    });
    scan.items = r.items.map((x) => ({ ...x, pick: !x.tagged.length, state: '', message: '' }));
    scan.scanned = r.scanned;
    scan.loaded = true;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}
const picked = computed(() => scan.items.filter((x) => x.pick && x.state !== 'done' && x.state !== 'same'));
async function tagPicked() {
  if (!scan.template.trim() || !picked.value.length || busy.value) return;
  busy.value = 'tag';
  scan.stop = false;
  error.value = '';
  try {
    const list = picked.value.slice();
    for (let n = 0; n < list.length && !scan.stop; n += 50) {
      const part = list.slice(n, n + 50);
      const r = await post<{ plans: { title: string; revid: number | null; text: string; changed: boolean; tag: string; missing: boolean }[] }>('/api/media/admin/tag/plan', {
        wiki: target.value, titles: part.map((x) => x.title), template: scan.template, params: scan.params,
      });
      for (const [k, p] of r.plans.entries()) {
        if (scan.stop) break;
        const it = part[k];
        if (p.missing || !p.changed) { it.state = 'same'; continue; }
        it.state = 'busy';
        try {
          await post('/api/media/admin/tag/save', { wiki: target.value, title: p.title, text: p.text, baseRevid: p.revid, tag: p.tag });
          it.state = 'done';
        } catch (e) {
          it.state = 'failed';
          it.message = errText(e);
        }
        await sleep(scan.delay * 1000);
      }
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

const dr = reactive({ file: '', reason: '', plan: null as DrPlan | null, done: false });
const DR_KIND: Record<DrStep['kind'], string> = { subpage: 'Request page', tag: 'Tag on the file', log: 'Daily list', notify: 'Note to the uploader' };
function added(s: DrStep): string {
  if (s.before && s.after.endsWith(s.before)) return s.after.slice(0, s.after.length - s.before.length);
  const b = s.before.trimEnd();
  return s.after.startsWith(b) ? s.after.slice(b.length) : s.after;
}
async function planDr() {
  if (!dr.file.trim() || !dr.reason.trim() || busy.value) return;
  busy.value = 'drplan';
  error.value = '';
  dr.plan = null;
  dr.done = false;
  try {
    const r = await post<Omit<DrPlan, 'steps'> & { steps: Omit<DrStep, 'state' | 'message'>[] }>('/api/media/admin/dr/plan', { file: dr.file, reason: dr.reason });
    dr.plan = { ...r, steps: r.steps.map((s) => ({ ...s, state: '', message: '' })) };
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}
async function runDr() {
  const plan = dr.plan;
  if (!plan || busy.value) return;
  busy.value = 'dr';
  for (const s of plan.steps) {
    if (s.state === 'done') continue;
    s.state = 'busy';
    try {
      await post('/api/media/admin/dr/save', { file: plan.file, kind: s.kind, title: s.title, text: s.after, baseRevid: s.revid, summary: s.summary });
      s.state = 'done';
    } catch (e) {
      s.state = 'failed';
      s.message = errText(e);
      break;
    }
  }
  dr.done = plan.steps.every((s) => s.state === 'done');
  busy.value = '';
}

const fileName = ref('');
const hist = ref<History | null>(null);
const act = reactive({ reason: '', other: '', upload: '', move: '', expiry: 'infinite', note: '', msg: '', kind: 'ok' as StatusKind });
async function loadHist(keepMsg = false) {
  if (!fileName.value.trim()) return;
  busy.value = 'hist';
  error.value = '';
  if (!keepMsg) act.msg = '';
  try {
    const h = await post<History>('/api/media/admin/history', { wiki: target.value, title: fileName.value });
    hist.value = h;
    const p = (type: string) => h.protection.find((x) => x.type === type)?.level || '';
    act.upload = p('upload');
    act.move = p('move');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}
async function doAct(what: 'revert' | 'protect' | 'delete', v?: Version) {
  const h = hist.value;
  if (!h || busy.value) return;
  busy.value = what;
  act.msg = '';
  let ok = false;
  try {
    if (what === 'revert') await post('/api/media/admin/revert', { wiki: target.value, title: h.title, archivename: v?.archivename, comment: act.note });
    if (what === 'protect') await post('/api/media/admin/protect', { wiki: target.value, title: h.title, upload: act.upload, move: act.move, expiry: act.expiry, reason: act.note });
    if (what === 'delete') await post('/api/media/admin/delete', { wiki: target.value, title: h.title, reason: [act.reason, act.other.trim()].filter(Boolean).join(': ') });
    act.kind = 'ok';
    act.msg = t(what === 'revert' ? 'Reverted' : what === 'protect' ? 'Protected' : 'Deleted');
    ok = true;
  } catch (e) {
    act.kind = 'bad';
    act.msg = errText(e);
  } finally {
    busy.value = '';
  }
  if (ok && what !== 'delete') await loadHist(true);
}
const levelText = (l: string) => l || t('Everyone');

watch(target, () => { nc.items = []; nc.loaded = false; dups.groups = []; dups.loaded = false; scan.items = []; scan.loaded = false; hist.value = null; });
</script>

<template>
  <div class="wi-col">
    <AccessNote :loading="!info" :blocked="info?.rights?.blocked" :missing-grant="!!info?.message" />
    <div v-if="info?.rights" class="wi-row md-rights">
      <span class="wi-hint">{{ t('You can:') }}</span>
      <MdStatus v-for="k in (['delete', 'protect', 'revert'] as const)" :key="k" :kind="can[k] ? 'ok' : 'wait'" :text="t(k === 'delete' ? 'Delete' : k === 'protect' ? 'Protect' : 'Revert')" />
    </div>
    <nav class="md-views" :aria-label="t('Admin tasks')">
      <button v-for="v in views" :key="v.id" type="button" class="md-view" :class="{ 'is-on': view === v.id }" :aria-pressed="view === v.id" @click="view = v.id"><i :class="`ti ti-${v.icon}`" aria-hidden="true"></i>{{ t(v.label) }}</button>
    </nav>
    <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

    <template v-if="view === 'nowcommons'">
      <div class="card">
        <div class="card-body">
          <form class="wi-row" @submit.prevent="loadNc">
            <input v-model="nc.template" class="form-control" :aria-label="t('Template')" :placeholder="info?.nowCommons || 'NowCommons'" autocomplete="off" />
            <button type="submit" class="btn btn-primary" :disabled="!target || !!busy"><i class="ti ti-search me-1"></i>{{ busy === 'nc' ? t('Searching…') : t('Find files') }}</button>
          </form>
        </div>
      </div>
      <ZEmpty v-if="nc.loaded && !nc.items.length" icon="cloud-check" :title="t('Nothing to do')" />
      <div v-else-if="nc.items.length" class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-cloud-check me-2"></i>{{ t('{n} files', { n: nc.items.length }) }}</h3></div>
        <ul class="list-group list-group-flush md-list">
          <li v-for="i in nc.items" :key="i.title" class="list-group-item">
            <div class="md-pair">
              <a :href="furl(i.name)" target="_blank" rel="noopener" class="md-cell"><img v-if="i.thumb" :src="i.thumb" alt="" class="md-thumb" loading="lazy" /><span>{{ i.name }}</span></a>
              <i class="ti ti-arrow-right md-arrow" aria-hidden="true"></i>
              <a :href="curl(i.commonsName)" target="_blank" rel="noopener" class="md-cell"><img v-if="i.commonsThumb" :src="i.commonsThumb" alt="" class="md-thumb" loading="lazy" /><span>{{ i.commonsName }}</span></a>
            </div>
            <div class="wi-row mt-2">
              <MdStatus v-bind="ncLook(i)" />
              <span class="badge bg-secondary-lt"><i class="ti ti-link me-1"></i>{{ t('Used on {n} pages', { n: i.usage }) }}</span>
              <span class="wi-grow"></span>
              <MdStatus v-if="i.state === 'done'" kind="ok" :text="t('Deleted')" />
              <MdStatus v-else-if="i.state === 'failed'" kind="bad" :text="i.message || t('Failed')" />
              <template v-else>
                <button v-if="!i.sameName && i.usage" type="button" class="btn btn-sm btn-outline-primary" @click="emit('replace', i.name, i.commonsName)"><i class="ti ti-replace me-1"></i>{{ t('Replace usage') }}</button>
                <button v-if="can.delete" type="button" class="btn btn-sm btn-outline-danger" :disabled="!i.same || (!i.sameName && !!i.usage) || i.state === 'busy'" @click="ncDelete(i)"><i class="ti ti-trash me-1"></i>{{ t('Delete local copy') }}</button>
              </template>
            </div>
          </li>
        </ul>
      </div>
    </template>

    <template v-if="view === 'duplicates'">
      <div class="card"><div class="card-body wi-row">
        <span class="wi-grow wi-hint">{{ t('Files on this wiki that are exactly the same.') }}</span>
        <button type="button" class="btn btn-primary" :disabled="!target || !!busy" @click="loadDups"><i class="ti ti-search me-1"></i>{{ busy === 'dups' ? t('Searching…') : t('Find duplicates') }}</button>
      </div></div>
      <ZEmpty v-if="dups.loaded && !dups.groups.length" icon="copy-check" :title="t('No duplicates found')" :text="t('{n} files checked.', { n: dups.scanned })" />
      <div v-else-if="dups.groups.length" class="card">
        <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-copy me-2"></i>{{ t('{n} groups', { n: dups.groups.length }) }}</h3><span class="wi-hint">{{ t('{n} files checked.', { n: dups.scanned }) }}</span></div>
        <ul class="list-group list-group-flush md-list">
          <li v-for="g in dups.groups" :key="g.sha1" class="list-group-item">
            <div class="wi-row mb-1"><span class="badge bg-secondary-lt">{{ prettyBytes(g.size) }}</span></div>
            <div v-for="(f, k) in g.files" :key="f.name" class="wi-row">
              <a :href="furl(f.name)" target="_blank" rel="noopener" class="wi-grow md-name">{{ f.name }}</a>
              <span v-if="f.timestamp" class="wi-hint">{{ formatDate(f.timestamp) }}</span>
              <button v-if="k > 0" type="button" class="btn btn-sm btn-ghost-primary" @click="emit('replace', f.name, g.files[0].name)"><i class="ti ti-replace me-1"></i>{{ t('Replace with the first') }}</button>
            </div>
          </li>
        </ul>
      </div>
    </template>

    <template v-if="view === 'uploads'">
      <div class="row g-3">
        <div class="col-xl-4 wi-col">
          <div class="card"><div class="card-body">
            <form @submit.prevent="loadScan">
              <ZField :label="t('License category')" for-id="mda-cat" :help="t('The category that holds the license templates of this wiki. Empty skips the license check.')"><input id="mda-cat" v-model="scan.category" class="form-control" autocomplete="off" /></ZField>
              <ZField :label="t('Problem tags')" for-id="mda-tags" :help="t('Templates that already mark a problem, one per line.')"><textarea id="mda-tags" v-model="scan.tags" class="form-control" rows="2"></textarea></ZField>
              <ZField :label="t('Newest files to check')" for-id="mda-lim"><input id="mda-lim" v-model.number="scan.limit" type="number" min="10" max="500" class="form-control" /></ZField>
              <div class="wi-actions"><button type="submit" class="btn btn-primary" :disabled="!target || !!busy"><i class="ti ti-search me-1"></i>{{ busy === 'scan' ? t('Checking…') : t('Check') }}</button></div>
            </form>
          </div></div>
          <div v-if="scan.items.length" class="card"><div class="card-body">
            <ZField :label="t('Tag with')" for-id="mda-tpl"><input id="mda-tpl" v-model="scan.template" class="form-control" autocomplete="off" /></ZField>
            <ZField :label="t('Parameters')" for-id="mda-par" :help="t('Added after the template name, such as date=…')"><input id="mda-par" v-model="scan.params" class="form-control" autocomplete="off" /></ZField>
            <ZField :label="t('Seconds between edits')" for-id="mda-delay"><input id="mda-delay" v-model.number="scan.delay" type="number" min="0" max="120" class="form-control" /></ZField>
            <div class="wi-actions">
              <button v-if="busy === 'tag'" type="button" class="btn btn-outline-danger" @click="scan.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              <button type="button" class="btn btn-primary" :disabled="!boot.user || !scan.template.trim() || !picked.length || !!busy" @click="tagPicked"><i class="ti ti-tag me-1"></i>{{ t('Tag {n} files', { n: picked.length }) }}</button>
            </div>
            <p class="wi-hint">{{ t('Adds the tag at the top of each file page.') }}</p>
          </div></div>
        </div>
        <div class="col-xl-8 wi-col">
          <ZEmpty v-if="scan.loaded && !scan.items.length" icon="file-check" :title="t('No problems found')" :text="t('{n} files checked.', { n: scan.scanned })" />
          <div v-else-if="scan.items.length" class="card">
            <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-file-alert me-2"></i>{{ t('{n} files', { n: scan.items.length }) }}</h3><span class="wi-hint">{{ t('{n} files checked.', { n: scan.scanned }) }}</span></div>
            <ul class="list-group list-group-flush md-list">
              <li v-for="i in scan.items" :key="i.title" class="list-group-item">
                <div class="md-row">
                  <input v-model="i.pick" class="form-check-input" type="checkbox" :aria-label="t('Select')" />
                  <img v-if="i.thumb" :src="i.thumb" alt="" class="md-thumb" loading="lazy" />
                  <div class="wi-grow">
                    <a :href="furl(i.name)" target="_blank" rel="noopener" class="md-name">{{ i.name }}</a>
                    <div class="wi-row mt-1">
                      <MdStatus v-if="i.noLicense" kind="bad" :text="t('No license')" />
                      <MdStatus v-if="i.noSource" kind="warn" :text="t('No source')" />
                      <MdStatus v-if="i.noDescription" kind="warn" :text="t('No description')" />
                      <span v-for="g in i.tagged" :key="g" class="badge bg-blue-lt"><i class="ti ti-tag me-1"></i>{{ g }}</span>
                      <span v-if="i.uploader" class="wi-hint">{{ i.uploader }}</span>
                    </div>
                  </div>
                  <MdStatus v-if="i.state === 'busy'" kind="busy" :text="t('Saving')" />
                  <MdStatus v-else-if="i.state === 'done'" kind="ok" :text="t('Tagged')" />
                  <MdStatus v-else-if="i.state === 'same'" kind="wait" :text="t('Already tagged')" />
                  <MdStatus v-else-if="i.state === 'failed'" kind="bad" :text="i.message || t('Failed')" />
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </template>

    <template v-if="view === 'dr'">
      <div class="row g-3">
        <div class="col-xl-5 wi-col">
          <div class="card"><div class="card-body">
            <form @submit.prevent="planDr">
              <ZField :label="t('File on Commons')" for-id="mda-drf"><input id="mda-drf" v-model="dr.file" class="form-control" placeholder="File:…" autocomplete="off" /></ZField>
              <ZField :label="t('Reason')" for-id="mda-drr"><textarea id="mda-drr" v-model="dr.reason" class="form-control" rows="3"></textarea></ZField>
              <div class="wi-actions"><button type="submit" class="btn" :class="dr.plan ? 'btn-outline-primary' : 'btn-primary'" :disabled="!dr.file.trim() || !dr.reason.trim() || !!busy"><i class="ti ti-list-details me-1"></i>{{ busy === 'drplan' ? t('Preparing…') : t('Review') }}</button></div>
            </form>
          </div></div>
        </div>
        <div class="col-xl-7 wi-col">
          <div v-if="dr.plan" class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-trash-x me-2"></i>{{ dr.plan.subpage }}</h3></div>
            <ul class="list-group list-group-flush">
              <li v-for="s in dr.plan.steps" :key="s.kind" class="list-group-item">
                <div class="wi-row">
                  <b class="wi-grow">{{ t(DR_KIND[s.kind]) }}</b>
                  <MdStatus v-if="s.state === 'busy'" kind="busy" :text="t('Saving')" />
                  <MdStatus v-else-if="s.state === 'done'" kind="ok" :text="t('Saved')" />
                  <MdStatus v-else-if="s.state === 'failed'" kind="bad" :text="s.message || t('Failed')" />
                  <MdStatus v-else kind="wait" :text="t('Waiting')" />
                </div>
                <a :href="commonsPage(s.title)" target="_blank" rel="noopener" class="wi-hint">{{ s.title }}</a>
                <pre class="md-pre wi-mono mt-1">{{ added(s) }}</pre>
              </li>
            </ul>
            <div class="card-footer wi-row">
              <span class="wi-grow wi-hint">{{ t('Saved on Wikimedia Commons with your account.') }}</span>
              <MdStatus v-if="dr.done" kind="ok" :text="t('Request started')" />
              <button v-else type="button" class="btn btn-primary" :disabled="!boot.user || !!busy" @click="runDr"><i class="ti ti-send me-1"></i>{{ busy === 'dr' ? t('Saving…') : t('Start the request') }}</button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template v-if="view === 'file'">
      <div class="card"><div class="card-body">
        <form class="wi-row" @submit.prevent="loadHist()">
          <input v-model="fileName" class="form-control" :aria-label="t('File name')" placeholder="File:…" autocomplete="off" />
          <button type="submit" class="btn btn-primary" :disabled="!target || !fileName.trim() || !!busy"><i class="ti ti-history me-1"></i>{{ busy === 'hist' ? t('Opening…') : t('Open') }}</button>
        </form>
      </div></div>
      <template v-if="hist">
        <ZEmpty v-if="!hist.exists || !hist.local" icon="file-off" :title="hist.exists ? t('This file is on Commons, not on this wiki.') : t('The file was not found on this wiki.')" />
        <div v-else class="row g-3">
          <div class="col-xl-7 wi-col">
            <div class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i><a :href="furl(hist.title.slice(hist.title.indexOf(':') + 1))" target="_blank" rel="noopener">{{ hist.title }}</a></h3></div>
              <ul class="list-group list-group-flush md-list">
                <li v-for="v in hist.versions" :key="v.timestamp" class="list-group-item">
                  <div class="md-row">
                    <img v-if="v.thumb" :src="v.thumb" alt="" class="md-thumb" loading="lazy" />
                    <div class="wi-grow">
                      <div class="wi-row"><b>{{ formatDate(v.timestamp) }}</b><MdStatus v-if="v.current" kind="info" :text="t('Current')" /></div>
                      <div class="wi-hint">{{ v.user }} · {{ prettyBytes(v.size) }}<template v-if="v.comment"> · {{ v.comment }}</template></div>
                    </div>
                    <button v-if="can.revert && !v.current && v.archivename" type="button" class="btn btn-sm btn-outline-primary" :disabled="!!busy" @click="doAct('revert', v)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Revert to this') }}</button>
                  </div>
                </li>
              </ul>
            </div>
          </div>
          <div class="col-xl-5 wi-col">
            <div v-if="act.msg"><MdStatus :kind="act.kind" :text="act.msg" /></div>
            <template v-if="can.protect || can.delete || can.revert">
              <ZField :label="t('Reason')" for-id="mda-note"><input id="mda-note" v-model="act.note" class="form-control" autocomplete="off" /></ZField>
            </template>
            <div v-if="can.protect" class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-lock me-2"></i>{{ t('Protect') }}</h3></div>
              <div class="card-body">
                <div class="wi-two">
                  <ZField :label="t('Upload')" for-id="mda-pu"><select id="mda-pu" v-model="act.upload" class="form-select"><option v-for="l in info?.levels || []" :key="l" :value="l">{{ levelText(l) }}</option></select></ZField>
                  <ZField :label="t('Move')" for-id="mda-pm"><select id="mda-pm" v-model="act.move" class="form-select"><option v-for="l in info?.levels || []" :key="l" :value="l">{{ levelText(l) }}</option></select></ZField>
                </div>
                <ZField :label="t('Expiry')" for-id="mda-pe" :help="t('infinite, 1 week, or a date like 2027-01-31.')"><input id="mda-pe" v-model="act.expiry" class="form-control" autocomplete="off" /></ZField>
                <div class="wi-actions"><button type="button" class="btn btn-primary" :disabled="!!busy" @click="doAct('protect')"><i class="ti ti-lock me-1"></i>{{ t('Protect') }}</button></div>
              </div>
            </div>
            <div v-if="can.delete" class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-trash me-2"></i>{{ t('Delete') }}</h3></div>
              <div class="card-body">
                <ZField v-if="info?.reasons.length" :label="t('Reason for deletion')" for-id="mda-dr">
                  <select id="mda-dr" v-model="act.reason" class="form-select">
                    <option value="">{{ t('Other reason') }}</option>
                    <optgroup v-for="g in info.reasons" :key="g.group" :label="g.group"><option v-for="r in g.reasons" :key="r" :value="r">{{ r }}</option></optgroup>
                  </select>
                </ZField>
                <ZField :label="t('More detail')" for-id="mda-do"><input id="mda-do" v-model="act.other" class="form-control" autocomplete="off" /></ZField>
                <div class="wi-actions"><button type="button" class="btn btn-danger" :disabled="!!busy || (!act.reason && !act.other.trim())" @click="doAct('delete')"><i class="ti ti-trash me-1"></i>{{ t('Delete') }}</button></div>
              </div>
            </div>
            <p v-if="!can.protect && !can.delete && !can.revert" class="wi-hint">{{ t('Your account has no admin rights on this wiki.') }}</p>
          </div>
        </div>
      </template>
    </template>

    <FileBatch v-if="view === 'batch'" />
  </div>
</template>

<style scoped>
.md-rights { gap: .4rem; }
.md-views { display: flex; flex-wrap: wrap; gap: .4rem; }
.md-view { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: .4rem; min-height: 40px; padding: .4rem .85rem; border-radius: 999px; border: 1px solid var(--z-border); cursor: pointer; font-size: .9rem; background: var(--z-surface); }
.md-view:hover { background: var(--z-hover); }
.md-view:focus-visible { outline: 2px solid var(--z-brand); outline-offset: 2px; }
.md-view.is-on { border-color: var(--z-brand); color: var(--z-brand); background: color-mix(in srgb, var(--z-brand) 8%, var(--z-surface)); font-weight: 600; }
.md-list { max-height: 75vh; overflow: auto; }
.md-pair { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
.md-cell { display: flex; align-items: center; gap: .5rem; min-width: 0; flex: 1 1 12rem; overflow-wrap: anywhere; }
.md-arrow { color: var(--z-brand); }
.md-row { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
.md-name { font-weight: 600; overflow-wrap: anywhere; }
.md-thumb { width: 56px; height: 56px; object-fit: cover; border-radius: .4rem; flex: none; background: var(--z-hover); }
.md-pre { max-height: 10rem; overflow: auto; padding: .5rem .75rem; background: var(--z-hover); border-radius: .5rem; white-space: pre-wrap; margin: 0; }
</style>
