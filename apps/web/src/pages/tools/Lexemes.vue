<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import { toast } from '@/components/z/toast';
import ItemPicker from '@/components/devdata/ItemPicker.vue';

interface Hit { id: string; label: string; description: string }
interface Lexeme { id: string; revid: number; lemmas: Record<string, string>; language: string; category: string; forms: { id: string; representations: Record<string, string>; features: string[] }[]; senses: { id: string; glosses: Record<string, string> }[]; labels: Record<string, string> }
interface Pattern { entry: string; sense: string; form: string }
interface Entry { title: string; exists: boolean; revid: number; before: string; after: string; entry: string; diff: string; lexeme: string }
interface Pending { title: string; lines: string[]; go: () => Promise<void> }

const DEFAULT: Pattern = { entry: "== {language} ==\n\n=== {category} ===\n'''{lemma}'''\n\n{senses}\n\n{forms}\n", sense: '# {gloss}', form: '* {form} ({features})' };
const route = useRoute();
const spell = ref(readStore<string>('wi-lexemes:lang', '') || targetWiki.value?.lang || 'en');
watch(spell, (v) => writeStore('wi-lexemes:lang', v));
const q = ref('');
const hits = ref<Hit[]>([]);
const lex = ref<Lexeme | null>(null);
const error = ref('');
const busy = ref(false);
const pending = ref<Pending | null>(null);
const saving = ref(false);
const fresh = reactive({ lemma: '', language: '', category: '', same: [] as Hit[], checked: false });
const form = reactive({ value: '', features: [] as { id: string; label: string }[] });
const sense = reactive({ value: '', lang: '' });
const patKey = () => `wi-lexemes:pattern:${target.value}`;
const pattern = reactive<Pattern>({ ...DEFAULT, ...readStore<Partial<Pattern>>(patKey(), {}) });
watch(pattern, (v) => { if (target.value) writeStore(patKey(), v); }, { deep: true });
watch(target, () => { Object.assign(pattern, DEFAULT, readStore<Partial<Pattern>>(patKey(), {})); entry.value = null; });
const patternPage = ref('');
const entryTitle = ref('');
const entry = ref<Entry | null>(null);
const preview = ref('');

const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
const lemma = computed(() => (lex.value ? lex.value.lemmas[spell.value] || Object.values(lex.value.lemmas)[0] || '' : ''));
const label = (id: string) => lex.value?.labels[id] || id;
const wd = (id: string) => `https://www.wikidata.org/wiki/${id.startsWith('L') ? `Lexeme:${id.replace(/-.*/, '')}${id.includes('-') ? `#${id}` : ''}` : id}`;
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');

let timer: ReturnType<typeof setTimeout> | null = null;
watch(q, (v) => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void search(v), 300);
});

async function search(v: string) {
  const s = v.trim();
  if (/^L[1-9]\d*$/i.test(s)) { await open(s.toUpperCase()); return; }
  if (s.length < 1) { hits.value = []; return; }
  try {
    hits.value = (await get<{ hits: Hit[] }>(`/api/lexemes/search?lang=${encodeURIComponent(spell.value)}&q=${encodeURIComponent(s)}`)).hits;
  } catch (e) {
    error.value = errText(e);
  }
}

async function open(id: string) {
  error.value = '';
  busy.value = true;
  entry.value = null;
  try {
    lex.value = await get<Lexeme>(`/api/lexemes/get?id=${encodeURIComponent(id)}&lang=${encodeURIComponent(uiLang.value)}`);
    entryTitle.value = lemma.value;
    sense.lang ||= uiLang.value;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

if (typeof route.query.id === 'string' && /^L[1-9]\d*$/i.test(route.query.id)) void open(route.query.id.toUpperCase());

async function checkNew() {
  error.value = '';
  fresh.checked = false;
  try {
    fresh.same = (await post<{ hits: Hit[] }>('/api/lexemes/same', { lemma: fresh.lemma, lemmaLang: spell.value, language: fresh.language, category: fresh.category })).hits;
    fresh.checked = true;
    pending.value = {
      title: t('Create lexeme'),
      lines: [`${t('Lemma')}: ${fresh.lemma} (${spell.value})`, `${t('Language')}: ${fresh.language}`, `${t('Lexical category')}: ${fresh.category}`],
      go: async () => {
        const r = await post<{ id: string }>('/api/lexemes/create', { lemma: fresh.lemma, lemmaLang: spell.value, language: fresh.language, category: fresh.category, uiLang: uiLang.value });
        toast('success', t('Created {id}.', { id: r.id }), { href: wd(r.id), link: r.id });
        fresh.lemma = '';
        fresh.checked = false;
        await open(r.id);
      },
    };
  } catch (e) {
    error.value = errText(e);
  }
}

function reviewForm() {
  if (!lex.value || !form.value.trim()) return;
  const id = lex.value.id;
  const value = form.value.trim();
  const features = form.features.map((f) => f.id);
  pending.value = {
    title: t('Add form'),
    lines: [`${id}: ${value} (${spell.value})`, ...form.features.map((f) => `${t('Feature')}: ${f.label} (${f.id})`)],
    go: async () => {
      await post('/api/lexemes/form', { id, lang: spell.value, value, features, baserevid: lex.value?.revid, uiLang: uiLang.value });
      form.value = '';
      form.features = [];
      await open(id);
    },
  };
}

function reviewSense() {
  if (!lex.value || !sense.value.trim() || !LANG.test(sense.lang)) return;
  const id = lex.value.id;
  const value = sense.value.trim();
  const gl = sense.lang;
  pending.value = {
    title: t('Add sense'),
    lines: [`${id}: ${value} (${gl})`],
    go: async () => {
      await post('/api/lexemes/sense', { id, lang: gl, value, baserevid: lex.value?.revid, uiLang: uiLang.value });
      sense.value = '';
      await open(id);
    },
  };
}

async function confirm() {
  const p = pending.value;
  if (!p) return;
  saving.value = true;
  error.value = '';
  try {
    await p.go();
    pending.value = null;
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

async function loadPattern() {
  if (!patternPage.value.trim()) return;
  try {
    const r = await get<{ title: string; text: string }>(`/api/lexemes/pattern?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(patternPage.value.trim())}`);
    pattern.entry = r.text;
    toast('success', t('Loaded {title}.', { title: r.title }));
  } catch (e) {
    error.value = errText(e);
  }
}

async function build() {
  if (!lex.value || !target.value) return;
  error.value = '';
  busy.value = true;
  try {
    entry.value = await post<Entry>('/api/lexemes/entry', { wiki: target.value, id: lex.value.id, lang: spell.value, pattern, title: entryTitle.value.trim() || undefined });
    preview.value = '';
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function saveEntry() {
  const e = entry.value;
  if (!e) return;
  saving.value = true;
  error.value = '';
  try {
    const r = await post<{ title: string; revid: number | null; nochange: boolean }>('/api/lexemes/save', { wiki: target.value, title: e.title, text: e.after, baseRevid: e.revid || undefined, lexeme: e.lexeme });
    toast('success', r.nochange ? t('No change') : t('Saved {title}.', { title: r.title }), r.revid && targetWiki.value ? { href: diffUrl(targetWiki.value, r.revid), link: t('diff') } : {});
    entry.value = null;
  } catch (err) {
    error.value = errText(err);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="wi-tool wi-lexemes" data-wm="green">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-search me-1"></i>{{ t('Find a lexeme') }}</h3></div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('Lemma or L-id')"><input v-model="q" class="form-control" :placeholder="'L1234'" /></ZField>
              <ZField :label="t('Spelling language')" :help="t('Language code of lemmas, forms and the entry, like en or bn.')"><input v-model.trim="spell" class="form-control wi-mono" maxlength="20" /></ZField>
            </div>
          </div>
          <div v-if="hits.length" class="list-group list-group-flush wi-lx-hits">
            <button v-for="h in hits" :key="h.id" type="button" class="list-group-item list-group-item-action" :class="{ active: lex?.id === h.id }" @click="open(h.id)">
              <strong>{{ h.label }}</strong> <span class="text-secondary">{{ h.id }}</span>
              <small v-if="h.description" class="d-block text-secondary">{{ h.description }}</small>
            </button>
          </div>
        </div>

        <ZFold :title="t('New lexeme')" icon="plus">
          <ZField :label="t('Lemma')"><input v-model="fresh.lemma" class="form-control" :lang="spell" /></ZField>
          <ZField :label="t('Language')"><ItemPicker v-model="fresh.language" :lang="uiLang" :label="t('Language')" /></ZField>
          <ZField :label="t('Lexical category')"><ItemPicker v-model="fresh.category" :lang="uiLang" :label="t('Lexical category')" :placeholder="t('noun, verb…')" /></ZField>
          <div v-if="fresh.checked && fresh.same.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i>
            <span>{{ t('Lexemes with the same lemma exist:') }} <template v-for="(h, i) in fresh.same" :key="h.id"><a :href="wd(h.id)" target="_blank" rel="noopener">{{ h.id }}</a><small class="text-secondary"> {{ h.description }}</small><template v-if="i < fresh.same.length - 1">, </template></template></span>
          </div>
          <LoginCard v-if="!boot.user" :what="t('Log in to change Wikidata.')" />
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="!boot.user || !fresh.lemma.trim() || !fresh.language || !fresh.category || !LANG.test(spell)" @click="checkNew"><i class="ti ti-checklist me-1"></i>{{ t('Check and review') }}</button>
          </div>
        </ZFold>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

        <div v-if="pending" class="card wi-lx-review" data-wm="green">
          <div class="card-header wm-tint" data-wm="green"><h3 class="card-title"><i class="ti ti-eye-check me-1"></i>{{ t('Review') }}: {{ pending.title }}</h3></div>
          <div class="card-body">
            <ul class="wi-lx-lines"><li v-for="(l, i) in pending.lines" :key="i"><ins>{{ l }}</ins></li></ul>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="saving" @click="pending = null">{{ t('Cancel') }}</button>
              <button type="button" class="btn btn-primary" :disabled="saving || !boot.user" @click="confirm"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save on Wikidata') }}</button>
            </div>
          </div>
        </div>

        <div v-if="!lex" class="card"><div class="card-body"><ZEmpty icon="vocabulary" :text="busy ? t('Loading…') : t('Find a lexeme or make a new one.')" wm="green" /></div></div>
        <template v-else>
          <div class="card">
            <div class="card-header">
              <h3 class="card-title wi-lx-lemma" :lang="spell">{{ lemma }}</h3>
              <div class="card-actions"><a class="btn btn-sm" :href="wd(lex.id)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ lex.id }}</a></div>
            </div>
            <div class="card-body">
              <div class="wi-lx-meta">
                <span class="badge bg-blue-lt"><i class="ti ti-language me-1"></i>{{ label(lex.language) }}</span>
                <span class="badge bg-purple-lt"><i class="ti ti-tag me-1"></i>{{ label(lex.category) }}</span>
                <span class="badge bg-secondary-lt">{{ t('{n} forms', { n: lex.forms.length }) }}</span>
                <span class="badge bg-secondary-lt">{{ t('{n} senses', { n: lex.senses.length }) }}</span>
              </div>
              <div class="row g-3 mt-1">
                <div class="col-12 col-lg-6">
                  <h4 class="wi-lx-h"><i class="ti ti-bulb me-1"></i>{{ t('Senses') }}</h4>
                  <ol v-if="lex.senses.length" class="wi-lx-senses">
                    <li v-for="s in lex.senses" :key="s.id">{{ s.glosses[uiLang] || s.glosses[spell] || Object.values(s.glosses)[0] }} <a class="text-secondary small" :href="wd(s.id)" target="_blank" rel="noopener">{{ s.id.split('-')[1] }}</a></li>
                  </ol>
                  <p v-else class="text-secondary">{{ t('No senses yet.') }}</p>
                  <div class="wi-lx-add">
                    <input v-model="sense.value" class="form-control" :placeholder="t('New gloss')" :aria-label="t('New gloss')" />
                    <input v-model.trim="sense.lang" class="form-control wi-mono wi-lx-code" :aria-label="t('Gloss language')" maxlength="20" />
                    <button type="button" class="btn" :disabled="!boot.user || !sense.value.trim() || !LANG.test(sense.lang)" @click="reviewSense"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
                  </div>
                </div>
                <div class="col-12 col-lg-6">
                  <h4 class="wi-lx-h"><i class="ti ti-forms me-1"></i>{{ t('Forms') }}</h4>
                  <div v-if="lex.forms.length" class="table-responsive wi-lx-forms">
                    <table class="table table-sm card-table">
                      <tbody>
                        <tr v-for="f in lex.forms" :key="f.id"><td :lang="spell"><strong>{{ f.representations[spell] || Object.values(f.representations)[0] }}</strong></td><td class="text-secondary">{{ f.features.map(label).join(', ') }}</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p v-else class="text-secondary">{{ t('No forms yet.') }}</p>
                  <input v-model="form.value" class="form-control" :lang="spell" :placeholder="t('New form')" :aria-label="t('New form')" />
                  <div class="wi-lx-feats">
                    <span v-for="(f, i) in form.features" :key="f.id" class="badge bg-blue-lt">{{ f.label }} <button type="button" class="btn-close ms-1" :aria-label="t('Remove')" @click="form.features.splice(i, 1)"></button></span>
                  </div>
                  <div class="wi-lx-add">
                    <ItemPicker model-value="" keep :lang="uiLang" :label="t('Grammatical feature')" :placeholder="t('Grammatical feature…')" @pick="form.features.push({ id: $event.id, label: $event.label })" />
                    <button type="button" class="btn" :disabled="!boot.user || !form.value.trim()" @click="reviewForm"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
                  </div>
                </div>
              </div>
              <LoginCard v-if="!boot.user" :what="t('Log in to change Wikidata.')" />
            </div>
          </div>

          <div class="card" data-wm="green">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-book me-1"></i>{{ t('Wiktionary entry') }}</h3></div>
            <div class="card-body">
              <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
              <ZFold :title="t('Entry template of this wiki')" :description="target" icon="template">
                <ZField :label="t('Load from a page')" :help="t('A page on this wiki with the layout new entries should follow, such as a preload or boilerplate page.')">
                  <div class="wi-lx-add"><input v-model="patternPage" class="form-control" /><button type="button" class="btn" :disabled="!patternPage.trim() || !target" @click="loadPattern"><i class="ti ti-download me-1"></i>{{ t('Load') }}</button></div>
                </ZField>
                <ZField :label="t('Entry')" :help="t('Placeholders: {lemma} {language} {category} {senses} {forms} {lexeme} {langcode}')"><textarea v-model="pattern.entry" class="form-control wi-mono" rows="8"></textarea></ZField>
                <div class="wi-two">
                  <ZField :label="t('Each sense')" :help="t('{gloss} {n}')"><input v-model="pattern.sense" class="form-control wi-mono" /></ZField>
                  <ZField :label="t('Each form')" :help="t('{form} {features}')"><input v-model="pattern.form" class="form-control wi-mono" /></ZField>
                </div>
                <button type="button" class="btn btn-sm btn-ghost-secondary" @click="Object.assign(pattern, DEFAULT)">{{ t('Reset') }}</button>
              </ZFold>
              <ZField :label="t('Page')"><input v-model="entryTitle" class="form-control" :lang="spell" /></ZField>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="busy || !target" @click="build"><i class="ti ti-hammer me-1"></i>{{ t('Build entry') }}</button>
              </div>
              <template v-if="entry">
                <p class="mt-3">
                  <span v-if="entry.exists" class="badge bg-yellow-lt"><i class="ti ti-file-plus me-1"></i>{{ t('Adds a section to the existing page') }}</span>
                  <span v-else class="badge bg-green-lt"><i class="ti ti-file-plus me-1"></i>{{ t('New page') }}</span>
                  <a class="ms-2" :href="wikiUrl(entry.title)" target="_blank" rel="noopener">{{ entry.title }}</a>
                </p>
                <DiffTable v-if="entry.diff" :html="entry.diff" />
                <pre v-else class="wi-lx-pre"><ins>{{ entry.after }}</ins></pre>
                <LoginCard v-if="!boot.user" :what="t('Log in to save the entry.')" />
                <div class="wi-actions">
                  <button type="button" class="btn btn-primary" :disabled="!boot.user || saving" @click="saveEntry"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {title}', { title: entry.title }) }}</button>
                </div>
              </template>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-lx-hits { max-height: 50vh; overflow: auto; }
.wi-lx-lemma { font-size: 1.5rem; }
.wi-lx-meta { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-lx-h { font-size: 1rem; margin-bottom: .5rem; }
.wi-lx-senses { padding-left: 1.25rem; line-height: 1.6; }
.wi-lx-forms { max-height: 18rem; overflow: auto; }
.wi-lx-add { display: flex; gap: .5rem; align-items: flex-start; margin-top: .5rem; flex-wrap: wrap; }
.wi-lx-add > :first-child { flex: 1 1 10rem; }
.wi-lx-code { flex: 0 0 5rem; }
.wi-lx-feats { display: flex; flex-wrap: wrap; gap: .25rem; margin-top: .5rem; }
.wi-lx-lines { list-style: none; padding: 0; line-height: 1.8; }
.wi-lx-pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 50vh; overflow: auto; }
.wi-lexemes ins { background: #d8ecff; text-decoration: none; color: inherit; }
:root.z-theme-dark .wi-lexemes ins { background: #1e3a5f; }
.wi-lx-review { border-width: 2px; }
</style>
