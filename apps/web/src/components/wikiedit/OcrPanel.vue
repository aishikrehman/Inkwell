<script setup lang="ts">
import { reactive, ref } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { cleanText } from '@/components/wsocr/clean';
import type { Ctx, Proposal } from './shared';

const props = defineProps<{ ctx: Ctx }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

const KEY = 'wi-wikiedit:ocr';
const s = reactive({ engine: 'tesseract' as 'tesseract' | 'google', langs: '', hyphens: true, unwrap: true, spaces: true, ...readStore<Record<string, unknown>>(KEY, {}) });
const busy = ref(false);
const error = ref('');
const image = ref<string | null>(null);

function bodyRange(text: string): [number, number] {
  const head = text.match(/^<noinclude>[\s\S]*?<\/noinclude>/);
  const footAt = text.lastIndexOf('<noinclude>');
  const from = head ? head[0].length : 0;
  const to = footAt > from && /<\/noinclude>\s*$/.test(text) ? footAt : text.length;
  return [from, to];
}

async function run() {
  writeStore(KEY, s);
  busy.value = true;
  error.value = '';
  const text = props.ctx.text;
  try {
    const langs = s.langs.split(/[\s,|]+/).filter(Boolean);
    const r = await post<{ image: { url: string | null }; text: string }>('/api/wsocr/ocr', { wiki: props.ctx.wiki, title: props.ctx.title, engine: s.engine, ...(langs.length > 0 && { langs }) });
    image.value = r.image.url;
    const body = cleanText(r.text, { hyphens: s.hyphens, unwrap: s.unwrap, spaces: s.spaces }, []).trim();
    if (!body) { error.value = t('The OCR found no text.'); return; }
    const [from, to] = bodyRange(text);
    const next = text.slice(0, from) + body + (to < text.length ? '\n' : '') + text.slice(to);
    emit('propose', { tool: 'ocr', label: t('OCR'), basis: text, text: next, use: { ocr: true }, note: t('The OCR text replaces the page body; the header and footer stay.') });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="we-panel">
    <div class="wi-row">
      <select v-model="s.engine" class="form-select form-select-sm" :aria-label="t('OCR engine')">
        <option value="tesseract">Tesseract</option>
        <option value="google">Google</option>
      </select>
      <input v-model="s.langs" class="form-control form-control-sm we-lang" :placeholder="ctx.lang" :aria-label="t('Languages')" />
    </div>
    <label class="form-check mb-0"><input v-model="s.hyphens" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Join words split by a hyphen at the line end') }}</span></label>
    <label class="form-check mb-0"><input v-model="s.unwrap" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove line breaks inside paragraphs') }}</span></label>
    <label class="form-check mb-0"><input v-model="s.spaces" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Tidy spaces and blank lines') }}</span></label>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="run"><i class="ti ti-scan me-1"></i>{{ busy ? t('Working…') : t('Run OCR') }}</button>
      <router-link :to="{ path: '/tool/wsocr', query: { wiki: ctx.wiki } }" class="btn btn-sm" target="_blank"><i class="ti ti-external-link me-1"></i>{{ t('Wikisource OCR') }}</router-link>
    </div>
    <img v-if="image" :src="image" class="we-scan" alt="" loading="lazy" />
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
  </div>
</template>
