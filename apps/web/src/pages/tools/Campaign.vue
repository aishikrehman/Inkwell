<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { csv, downloadText } from '@/lib/settings';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import CampaignWrite from '@/components/campaign/CampaignWrite.vue';

interface Plan {
  name: string; start: string; end: string;
  eventTitle: string; eventTemplate: string;
  signupTitle: string; signupHeading: string; signupIntro: string;
  worklist: string; namespaces: string; participants: string;
  digestTitle: string; digestFrom: string; digestTo: string;
}
interface Person { name: string; missing: boolean; editcount: number; registration: string | null; blocked: boolean }
interface Row { user: string; edits: number; pages: number; created: number; added: number; net: number; last: string | null }
interface Created { title: string; user: string; timestamp: string; size: number }
interface Track {
  rows: Row[]; created: Created[]; truncated: boolean;
  totals: { edits: number; pages: number; created: number; added: number; net: number; active: number; participants: number };
  days: { day: string; edits: number; created: number; added: number; active: number }[];
}

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY: Plan = {
  name: '', start: '', end: '', eventTitle: '', eventTemplate: '', signupTitle: '', signupHeading: '', signupIntro: '',
  worklist: '', namespaces: '0', participants: '', digestTitle: '', digestFrom: '', digestTo: '',
};
const key = (w: string) => `wi-campaign:wiki:${w}`;
const plan = reactive<Plan>({ ...EMPTY });
let loading = false;
function load(w: string) {
  loading = true;
  const got = w ? readStore<Partial<Plan>>(key(w), {}) : {};
  for (const k of Object.keys(EMPTY) as (keyof Plan)[]) plan[k] = typeof got[k] === 'string' ? got[k]! : EMPTY[k];
  people.value = [];
  track.value = null;
  digest.text = '';
  eventText.value = '';
  signupText.value = '';
  loading = false;
}
watch(plan, (v) => { if (!loading && target.value) writeStore(key(target.value), v); }, { deep: true });

const STEPS = ['Event page', 'Sign-up', 'Worklist', 'Tracking', 'Digest'];
const step = ref(1);
const error = ref('');
const busy = ref(false);

const eventText = ref('');
const signupText = ref('');
const people = ref<Person[]>([]);
const peopleFrom = ref<'page' | 'paste'>('page');
const track = ref<Track | null>(null);
const onlyActive = ref(false);
const digest = reactive({ text: '', heading: '', edits: 0, created: 0, added: 0, active: 0, truncated: false });

load(target.value);
watch(target, (n) => load(n));

const users = computed(() => people.value.filter((p) => !p.missing).map((p) => p.name));
const namespaces = computed(() => plan.namespaces.split(/[,\s|]+/).map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number));
const datesOk = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(plan.start) && /^\d{4}-\d{2}-\d{2}$/.test(plan.end) && plan.start <= plan.end);
const vars = computed(() => ({ name: plan.name, start: plan.start, end: plan.end, signup: plan.signupTitle, worklist: plan.worklist }));
const worklistId = computed(() => (/^\d+$/.test(plan.worklist.trim()) ? plan.worklist.trim() : ''));
const shownRows = computed(() => (track.value ? (onlyActive.value ? track.value.rows.filter((r) => r.edits > 0) : track.value.rows) : []));

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  error.value = '';
  busy.value = true;
  try { return await fn(); } catch (e) { error.value = errText(e); return undefined; } finally { busy.value = false; }
}

async function buildEvent() {
  const wiki = targetWiki.value;
  if (!wiki || !plan.eventTemplate.trim()) return;
  const r = await run(() => post<{ text: string }>('/api/campaign/build', { wiki: wiki.dbname, kind: 'event', template: plan.eventTemplate, vars: vars.value }));
  if (r) eventText.value = r.text;
}

async function buildSignup() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  const r = await run(() => post<{ text: string }>('/api/campaign/build', { wiki: wiki.dbname, kind: 'signup', heading: plan.signupHeading, intro: plan.signupIntro || undefined }));
  if (r) signupText.value = r.text;
}

async function readPeople() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  const b = peopleFrom.value === 'page' ? { wiki: wiki.dbname, title: plan.signupTitle } : { wiki: wiki.dbname, text: plan.participants };
  const r = await run(() => post<{ users: Person[] }>('/api/campaign/participants', b));
  if (r) {
    people.value = r.users;
    if (peopleFrom.value === 'page') plan.participants = r.users.filter((u) => !u.missing).map((u) => u.name).join('\n');
  }
}

async function loadTrack() {
  const wiki = targetWiki.value;
  if (!wiki || !users.value.length || !datesOk.value) return;
  const r = await run(() => post<Track>('/api/campaign/track', { wiki: wiki.dbname, users: users.value, start: plan.start, end: plan.end, namespaces: namespaces.value }));
  if (r) track.value = r;
}

async function loadDigest() {
  const wiki = targetWiki.value;
  if (!wiki || !users.value.length) return;
  const from = plan.digestFrom || today();
  const to = plan.digestTo || from;
  const r = await run(() => post<{ text: string; heading: string; truncated: boolean; digest: { edits: number; created: unknown[]; added: number; active: string[] } }>('/api/campaign/digest', {
    wiki: wiki.dbname, users: users.value, start: from, end: to, namespaces: namespaces.value,
  }));
  if (r) Object.assign(digest, { text: r.text, heading: r.heading, edits: r.digest.edits, created: r.digest.created.length, added: r.digest.added, active: r.digest.active.length, truncated: r.truncated });
}

function exportCsv() {
  const tr = track.value;
  if (!tr) return;
  const rows: (string | number | null)[][] = [[t('User'), t('Edits'), t('Pages'), t('New articles'), t('Bytes added'), t('Net bytes'), t('Last edit')]];
  for (const r of tr.rows) rows.push([r.user, r.edits, r.pages, r.created, r.added, r.net, r.last]);
  downloadText(`${(plan.name || 'campaign').replace(/[^\p{L}\p{N}_-]+/gu, '_')}-${plan.start}-${plan.end}.csv`, csv(rows), 'text/csv');
}

function exportCreated() {
  const tr = track.value;
  if (!tr) return;
  downloadText('new-articles.txt', tr.created.map((c) => c.title).join('\n'));
}

const copied = ref(false);
async function copyDigest() {
  try { await navigator.clipboard.writeText(digest.text); copied.value = true; setTimeout(() => { copied.value = false; }, 1500); } catch {}
}

const contribsUrl = (name: string) => (targetWiki.value ? `${targetWiki.value.url}/wiki/Special:Contributions/${encodeURIComponent(name.replace(/ /g, '_'))}` : '#');
const fmt = (n: number) => n.toLocaleString();
</script>

<template>
  <div class="wi-tool wi-campaign">
    <ZSteps :step="step" :labels="STEPS" />
    <div class="wi-cp-tabs" role="tablist">
      <button v-for="(s, i) in STEPS" :key="s" type="button" role="tab" class="btn btn-sm" :class="{ 'btn-primary': step === i + 1 }" :aria-selected="step === i + 1" @click="step = i + 1">{{ i + 1 }}. {{ t(s) }}</button>
    </div>
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-1"></i>{{ t('Campaign') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Name')"><input v-model="plan.name" class="form-control" maxlength="200" /></ZField>
            <div class="wi-two">
              <ZField :label="t('Starts')"><input v-model="plan.start" type="date" class="form-control" /></ZField>
              <ZField :label="t('Ends')"><input v-model="plan.end" type="date" class="form-control" /></ZField>
            </div>
            <p v-if="plan.start && plan.end && !datesOk" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The start date must be before the end date.') }}</span></p>
            <ZField :label="t('Namespaces to count')" :help="t('Numbers, separated by commas. 0 = articles. Empty = all.')"><input v-model="plan.namespaces" class="form-control" inputmode="numeric" /></ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="step === 1" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-plus me-1"></i>{{ t('Event page') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page title')"><input v-model="plan.eventTitle" class="form-control" maxlength="255" /></ZField>
            <ZField :label="t('Page text')" :help="t('Wikitext. $name, $start, $end, $signup and $worklist are filled in. Kept for this wiki.')">
              <textarea v-model="plan.eventTemplate" class="form-control wi-wikitext" rows="8" spellcheck="false" placeholder="{{subst:Editathon|name=$name|start=$start|end=$end|signup=$signup}}"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :class="{ 'btn-primary': !eventText }" :disabled="busy || !targetWiki || !plan.eventTemplate.trim()" @click="buildEvent"><i class="ti ti-wand me-1"></i>{{ t('Fill in') }}</button>
            </div>
            <template v-if="eventText">
              <ZField :label="t('Text to save')"><textarea v-model="eventText" class="form-control wi-wikitext" rows="6" spellcheck="false"></textarea></ZField>
              <CampaignWrite kind="event" :title="plan.eventTitle" :text="eventText" mode="create" :action="t('Create event page')" />
            </template>
          </div>
        </div>

        <template v-if="step === 2">
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-clipboard-list me-1"></i>{{ t('Sign-up page') }}</h3></div>
            <div class="card-body">
              <ZField :label="t('Page title')"><input v-model="plan.signupTitle" class="form-control" maxlength="255" /></ZField>
              <div class="wi-two">
                <ZField :label="t('Heading')"><input v-model="plan.signupHeading" class="form-control" maxlength="200" /></ZField>
                <ZField :label="t('Note for participants')"><input v-model="plan.signupIntro" class="form-control" maxlength="500" /></ZField>
              </div>
              <div class="wi-actions">
                <button type="button" class="btn" :class="{ 'btn-primary': !signupText }" :disabled="busy || !targetWiki" @click="buildSignup"><i class="ti ti-wand me-1"></i>{{ t('Make the list') }}</button>
              </div>
              <template v-if="signupText">
                <ZField :label="t('Text to save')"><textarea v-model="signupText" class="form-control wi-wikitext" rows="5" spellcheck="false"></textarea></ZField>
                <CampaignWrite kind="signup" :title="plan.signupTitle" :text="signupText" mode="create" :action="t('Create sign-up page')" />
              </template>
            </div>
          </div>
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-users me-1"></i>{{ t('Participants') }}</h3></div>
            <div class="card-body">
              <div class="btn-group wi-cp-seg" role="group">
                <button type="button" class="btn btn-sm" :class="{ 'btn-primary': peopleFrom === 'page' }" @click="peopleFrom = 'page'">{{ t('From the sign-up page') }}</button>
                <button type="button" class="btn btn-sm" :class="{ 'btn-primary': peopleFrom === 'paste' }" @click="peopleFrom = 'paste'">{{ t('Pasted list') }}</button>
              </div>
              <ZField v-if="peopleFrom === 'paste'" :label="t('User names')" :help="t('One per line.')">
                <textarea v-model="plan.participants" class="form-control wi-mono" rows="5" spellcheck="false"></textarea>
              </ZField>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="busy || !targetWiki || (peopleFrom === 'page' ? !plan.signupTitle.trim() : !plan.participants.trim())" @click="readPeople"><i class="ti ti-user-check me-1"></i>{{ t('Read participants') }}</button>
              </div>
              <p v-if="people.length" class="wi-hint">{{ t('{n} participants', { n: users.length }) }}</p>
              <ul v-if="people.length" class="list-group wi-cp-people">
                <li v-for="p in people" :key="p.name" class="list-group-item">
                  <a :href="contribsUrl(p.name)" target="_blank" rel="noopener" class="wi-grow">{{ p.name }}</a>
                  <span v-if="p.missing" class="badge bg-red-lt"><i class="ti ti-user-x me-1"></i>{{ t('No such user') }}</span>
                  <span v-else-if="p.blocked" class="badge bg-orange-lt"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span>
                  <span v-else class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('{n} edits', { n: p.editcount }) }}</span>
                </li>
              </ul>
            </div>
          </div>
        </template>

        <div v-if="step === 3" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Worklist') }}</h3></div>
          <div class="card-body">
            <p class="wi-hint">{{ t('Articles to write or improve, shared with the participants.') }}</p>
            <div class="wi-actions">
              <router-link to="/tool/worklists?new=1" class="btn btn-primary"><i class="ti ti-plus me-1"></i>{{ t('New worklist') }}</router-link>
              <router-link to="/tool/worklists" class="btn"><i class="ti ti-list me-1"></i>{{ t('All worklists') }}</router-link>
            </div>
            <ZField :label="t('Worklist number')" :help="t('From the address of the worklist (…?id=12). Used for $worklist.')"><input v-model="plan.worklist" class="form-control" inputmode="numeric" maxlength="12" /></ZField>
            <router-link v-if="worklistId" :to="`/tool/worklists?id=${worklistId}`" class="btn"><i class="ti ti-external-link me-1"></i>{{ t('Open worklist {id}', { id: worklistId }) }}</router-link>
          </div>
        </div>

        <template v-if="step === 4">
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-bar me-1"></i>{{ t('Tracking') }}</h3></div>
            <div class="card-body">
              <p v-if="!users.length" class="wi-hint">{{ t('Read the participants first.') }}</p>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="busy || !users.length || !datesOk" @click="loadTrack"><i class="ti ti-refresh me-1"></i>{{ track ? t('Load again') : t('Load edits') }}</button>
                <template v-if="track">
                  <button type="button" class="btn" @click="exportCsv"><i class="ti ti-download me-1"></i>CSV</button>
                  <button type="button" class="btn" :disabled="!track.created.length" @click="exportCreated"><i class="ti ti-file-text me-1"></i>{{ t('New articles list') }}</button>
                </template>
              </div>
              <div v-if="busy" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
              <p v-if="track?.truncated" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Too many edits; the numbers are not complete.') }}</span></p>
              <div v-if="track" class="wi-cp-stats">
                <div class="wi-cp-stat"><b>{{ fmt(track.totals.edits) }}</b><span>{{ t('Edits') }}</span></div>
                <div class="wi-cp-stat"><b>{{ fmt(track.totals.created) }}</b><span>{{ t('New articles') }}</span></div>
                <div class="wi-cp-stat"><b>{{ fmt(track.totals.added) }}</b><span>{{ t('Bytes added') }}</span></div>
                <div class="wi-cp-stat"><b>{{ track.totals.active }}/{{ track.totals.participants }}</b><span>{{ t('Active') }}</span></div>
              </div>
            </div>
          </div>
          <div v-if="track" class="card">
            <div class="card-header wi-cp-head">
              <h3 class="card-title wi-grow"><i class="ti ti-users me-1"></i>{{ t('Participants') }}</h3>
              <label class="form-check m-0"><input v-model="onlyActive" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only active') }}</span></label>
            </div>
            <div class="table-responsive">
              <table class="table card-table table-vcenter">
                <thead><tr><th>{{ t('User') }}</th><th class="wi-cp-num">{{ t('Edits') }}</th><th class="wi-cp-num">{{ t('New') }}</th><th class="wi-cp-num">{{ t('Bytes added') }}</th><th class="wi-cp-num wi-cp-wide">{{ t('Pages') }}</th></tr></thead>
                <tbody>
                  <tr v-for="r in shownRows" :key="r.user">
                    <td class="wi-cp-name"><a :href="contribsUrl(r.user)" target="_blank" rel="noopener">{{ r.user }}</a></td>
                    <td class="wi-cp-num">{{ fmt(r.edits) }}</td>
                    <td class="wi-cp-num">{{ fmt(r.created) }}</td>
                    <td class="wi-cp-num">{{ fmt(r.added) }}</td>
                    <td class="wi-cp-num wi-cp-wide">{{ fmt(r.pages) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div v-if="track && track.created.length" class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-file-plus me-1"></i>{{ t('New articles') }} ({{ track.created.length }})</h3></div>
            <ul class="list-group list-group-flush wi-cp-list">
              <li v-for="c in track.created" :key="c.title + c.timestamp" class="list-group-item">
                <a v-if="targetWiki" :href="pageUrl(targetWiki, c.title)" target="_blank" rel="noopener" class="wi-grow">{{ c.title }}</a>
                <span class="wi-hint">{{ c.user }} · {{ c.timestamp.slice(0, 10) }}</span>
              </li>
            </ul>
          </div>
          <div v-if="track && track.days.length" class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-stats me-1"></i>{{ t('By day') }}</h3></div>
            <div class="table-responsive">
              <table class="table card-table table-vcenter">
                <thead><tr><th>{{ t('Day') }}</th><th class="wi-cp-num">{{ t('Edits') }}</th><th class="wi-cp-num">{{ t('New') }}</th><th class="wi-cp-num">{{ t('Bytes added') }}</th><th class="wi-cp-num">{{ t('Active') }}</th></tr></thead>
                <tbody>
                  <tr v-for="d in track.days" :key="d.day"><td>{{ d.day }}</td><td class="wi-cp-num">{{ fmt(d.edits) }}</td><td class="wi-cp-num">{{ fmt(d.created) }}</td><td class="wi-cp-num">{{ fmt(d.added) }}</td><td class="wi-cp-num">{{ d.active }}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>

        <div v-if="step === 5" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-news me-1"></i>{{ t('Daily digest') }}</h3></div>
          <div class="card-body">
            <p v-if="!users.length" class="wi-hint">{{ t('Read the participants first.') }}</p>
            <div class="wi-two">
              <ZField :label="t('From')"><input v-model="plan.digestFrom" type="date" class="form-control" /></ZField>
              <ZField :label="t('To')" :help="t('Empty = the same day.')"><input v-model="plan.digestTo" type="date" class="form-control" /></ZField>
            </div>
            <div class="wi-actions">
              <button type="button" class="btn" :class="{ 'btn-primary': !digest.text }" :disabled="busy || !users.length" @click="loadDigest"><i class="ti ti-report me-1"></i>{{ t('Make digest') }}</button>
            </div>
            <template v-if="digest.text">
              <div class="wi-cp-stats">
                <div class="wi-cp-stat"><b>{{ fmt(digest.edits) }}</b><span>{{ t('Edits') }}</span></div>
                <div class="wi-cp-stat"><b>{{ fmt(digest.created) }}</b><span>{{ t('New articles') }}</span></div>
                <div class="wi-cp-stat"><b>{{ fmt(digest.added) }}</b><span>{{ t('Bytes added') }}</span></div>
                <div class="wi-cp-stat"><b>{{ digest.active }}</b><span>{{ t('Active') }}</span></div>
              </div>
              <p v-if="digest.truncated" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Too many edits; the numbers are not complete.') }}</span></p>
              <ZField :label="t('Section heading')"><input v-model="digest.heading" class="form-control" maxlength="200" /></ZField>
              <ZField :label="t('Wikitext')">
                <textarea v-model="digest.text" class="form-control wi-wikitext" rows="8" spellcheck="false"></textarea>
              </ZField>
              <button type="button" class="btn btn-sm mb-3" @click="copyDigest"><i :class="['ti', copied ? 'ti-check' : 'ti-copy', 'me-1']"></i>{{ copied ? t('Copied') : t('Copy') }}</button>
              <ZField :label="t('Post to page')" :help="t('Added as a new section.')"><input v-model="plan.digestTitle" class="form-control" maxlength="255" /></ZField>
              <CampaignWrite kind="digest" :title="plan.digestTitle" :text="digest.text" mode="section" :heading="digest.heading" :action="t('Post digest')" />
            </template>
          </div>
        </div>

        <div class="wi-actions wi-cp-nav">
          <button type="button" class="btn" :disabled="step === 1" @click="step--"><i class="ti ti-arrow-left me-1"></i>{{ t('Back') }}</button>
          <button type="button" class="btn" :disabled="step === STEPS.length" @click="step++">{{ t('Next') }}<i class="ti ti-arrow-right ms-1"></i></button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-cp-tabs { display: flex; flex-wrap: wrap; gap: .5rem; margin: .5rem 0 1rem; }
.wi-cp-tabs .btn { min-height: 40px; }
.wi-cp-seg { display: flex; flex-wrap: wrap; margin-bottom: .75rem; }
.wi-cp-seg .btn { min-height: 40px; }
.wi-cp-people, .wi-cp-list { max-height: 360px; overflow-y: auto; }
.wi-cp-people .list-group-item, .wi-cp-list .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; overflow-wrap: anywhere; }
.wi-cp-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: .75rem; margin: .75rem 0; }
.wi-cp-stat { display: flex; flex-direction: column; padding: .75rem 1rem; border-radius: 8px; background: var(--z-brand-soft); }
.wi-cp-stat b { font-size: 1.35rem; line-height: 1.3; }
.wi-cp-stat span { font-size: .875rem; }
.wi-cp-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-cp-num { text-align: end; white-space: nowrap; }
.wi-cp-name { overflow-wrap: anywhere; min-width: 0; }
.wi-cp-nav { justify-content: space-between; margin-top: 1rem; }
@media (max-width: 575.98px) { .wi-cp-wide { display: none; } }
</style>
