<script setup lang="ts">
import { ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { diffUrl, pageUrl, targetWiki } from '@/lib/wikis';
import ZModal from '@/components/z/ZModal.vue';
import LoginCard from '@/components/LoginCard.vue';

const props = defineProps<{ kind: 'event' | 'signup' | 'digest'; title: string; text: string; mode: 'create' | 'section'; heading?: string; summary?: string; action: string }>();
const emit = defineEmits<{ saved: [title: string] }>();

const html = ref<string | null>(null);
const err = ref('');
const busy = ref(false);
const confirmOpen = ref(false);
const result = ref<{ title: string; revid: number | null; exists: boolean; nochange: boolean } | null>(null);

watch(() => [props.title, props.text, props.heading, props.mode], () => { html.value = null; result.value = null; err.value = ''; });

async function preview() {
  const wiki = targetWiki.value;
  if (!wiki || !props.title.trim() || !props.text.trim()) return;
  err.value = '';
  busy.value = true;
  try {
    html.value = (await post<{ html: string }>('/api/campaign/preview', { wiki: wiki.dbname, title: props.title, text: props.text, heading: props.mode === 'section' ? props.heading : '' })).html;
  } catch (e) {
    err.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function save() {
  const wiki = targetWiki.value;
  confirmOpen.value = false;
  if (!wiki) return;
  err.value = '';
  busy.value = true;
  try {
    const r = await post<{ title: string; revid: number | null; exists: boolean; nochange: boolean }>('/api/campaign/save', {
      wiki: wiki.dbname, kind: props.kind, title: props.title, text: props.text, mode: props.mode, heading: props.heading || '', summary: props.summary || '',
    });
    result.value = r;
    if (!r.exists) emit('saved', r.title);
  } catch (e) {
    err.value = errText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wi-cw">
    <div class="wi-actions">
      <button type="button" class="btn" :class="{ 'btn-primary': html === null }" :disabled="busy || !targetWiki || !title.trim() || !text.trim()" @click="preview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
      <button v-if="boot.user" type="button" class="btn" :class="{ 'btn-primary': html !== null }" :disabled="busy || html === null || !!result" @click="confirmOpen = true"><i class="ti ti-device-floppy me-1"></i>{{ action }}</button>
    </div>
    <LoginCard v-if="!boot.user && html !== null" :what="t('Log in to save changes.')" />
    <p v-if="err" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ err }}</span></p>
    <p v-if="result && result.exists" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The page already exists; nothing was changed.') }}</span></p>
    <p v-else-if="result && targetWiki" class="wi-msg is-success">
      <i class="ti ti-circle-check"></i>
      <span>{{ t('Saved') }}: <a :href="pageUrl(targetWiki, result.title)" target="_blank" rel="noopener">{{ result.title }}</a>
        <a v-if="result.revid" :href="diffUrl(targetWiki, result.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a></span>
    </p>
    <div v-if="html" class="wi-preview wi-cw-preview" v-html="html"></div>
    <ZModal :open="confirmOpen" :title="action" :primary="t('Save')" @primary="save" @default="confirmOpen = false" @update:open="(v: boolean) => { if (!v) confirmOpen = false; }">
      <p class="m-0">{{ mode === 'create' ? t('Creates {title}. An existing page is left alone.', { title }) : t('Adds a new section to {title}.', { title }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-cw-preview { max-height: 420px; overflow: auto; border: 1px solid var(--tblr-border-color, #e6e7e9); border-radius: 8px; padding: .75rem 1rem; margin-top: .75rem; }
</style>
