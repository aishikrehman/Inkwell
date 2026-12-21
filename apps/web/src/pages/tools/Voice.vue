<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { target, targetWiki } from '@/lib/wikis';
import VoiceTyping from '@/components/VoiceTyping.vue';
import ZField from '@/components/z/ZField.vue';
import { voiceCommands } from '@/components/mediax/voice';
import { draftKey, type Draft } from '@/components/wikiedit/shared';

const router = useRouter();
const KEY = 'wi-voice-text';
const text = ref(readStore<string>(KEY, ''));
watch(text, (v) => writeStore(KEY, v));
const voiceLang = ref(readStore<string>('wi-voice-lang', ''));
const commands = ref(readStore<boolean>('wi-voice-commands', true));
watch(commands, (v) => writeStore('wi-voice-commands', v));
const title = ref('');
const busy = ref(false);
const note = ref<{ kind: 'ok' | 'error'; text: string } | null>(null);
const help = computed(() => voiceCommands(voiceLang.value || 'en'));
const words = computed(() => (text.value.trim() ? text.value.trim().split(/\s+/).length : 0));

async function copy() {
  try {
    await navigator.clipboard.writeText(text.value);
    note.value = { kind: 'ok', text: t('Copied.') };
  } catch {
    note.value = { kind: 'error', text: t('Copy failed: select the text and copy it yourself.') };
  }
}

function clear() {
  if (text.value.trim() && !window.confirm(t('Clear all the text?'))) return;
  text.value = '';
  note.value = null;
}

async function openInEditor() {
  const page = title.value.trim();
  if (!page || !target.value || !text.value.trim()) return;
  busy.value = true;
  note.value = null;
  try {
    const p = await post<{ title: string; exists: boolean; text: string; revid: number }>('/api/wikiedit/load', { wiki: target.value, title: page });
    const body = p.exists && p.text.trim() ? `${p.text.replace(/\s+$/, '')}\n\n${text.value.trim()}\n` : `${text.value.trim()}\n`;
    writeStore(draftKey(target.value, p.title), { text: body, revid: p.revid || 0, at: Date.now() } satisfies Draft);
    await router.push({ path: '/tool/wikiedit', query: { wiki: target.value, title: p.title } });
  } catch (e) {
    note.value = { kind: 'error', text: errText(e) };
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wi-tool wi-voice" data-wm="blue">
    <div class="row g-3">
      <div class="col-12 col-xl-8 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-microphone me-2"></i>{{ t('Voice typing') }}</h3></div>
          <div class="card-body">
            <VoiceTyping v-model="text" v-model:lang="voiceLang" :commands="commands" />
            <textarea v-model="text" class="form-control vo-text mt-3" rows="12" :aria-label="t('Text')" :placeholder="t('Press Speak and start talking.')"></textarea>
            <div class="wi-row mt-2">
              <span class="wi-hint wi-grow">{{ t('{n} words', { n: words }) }}</span>
              <button type="button" class="btn btn-ghost-secondary" :disabled="!text" @click="copy"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
              <button type="button" class="btn btn-ghost-danger" :disabled="!text" @click="clear"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
            </div>
            <p v-if="note" class="wi-msg mt-2 mb-0" :class="note.kind === 'ok' ? 'is-success' : 'is-error'"><i :class="['ti', note.kind === 'ok' ? 'ti-circle-check' : 'ti-alert-circle']"></i><span>{{ note.text }}</span></p>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-edit me-2"></i>{{ t('Open in WikiEdit') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page title')" for-id="vo-title" :help="t('The text is added at the end of the page. You review and save it in WikiEdit.')">
              <input id="vo-title" v-model="title" class="form-control" autocomplete="off" @keydown.enter.prevent="openInEditor" />
            </ZField>
            <button type="button" class="btn btn-primary w-100" :disabled="!title.trim() || !targetWiki || !text.trim() || busy" @click="openInEditor"><i class="ti ti-external-link me-1"></i>{{ busy ? t('Opening…') : t('Open in WikiEdit') }}</button>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-command me-2"></i>{{ t('Spoken commands') }}</h3></div>
          <div class="card-body">
            <label class="form-check"><input v-model="commands" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Turn spoken commands into wikitext') }}</span></label>
            <table v-if="help.length" class="table table-sm card-table mt-2 mb-0">
              <tbody><tr v-for="[say, gives] in help" :key="say"><td>{{ say }}</td><td class="wi-mono">{{ gives }}</td></tr></tbody>
            </table>
            <p v-else class="wi-hint mt-2 mb-0">{{ t('No commands for this language yet.') }}</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vo-text { font-size: 1rem; line-height: 1.6; }
</style>
