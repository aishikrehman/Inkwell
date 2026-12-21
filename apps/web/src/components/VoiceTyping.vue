<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { joinVoice, speechSupported, voiceToWikitext, VOICE_LANGS } from '@/components/mediax/voice';

const props = withDefaults(defineProps<{ modelValue?: string; lang?: string; commands?: boolean; compact?: boolean }>(), { modelValue: undefined, lang: '', commands: true, compact: false });
const emit = defineEmits<{ 'update:modelValue': [v: string]; text: [t: string]; interim: [t: string]; state: [listening: boolean]; 'update:lang': [v: string] }>();

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Allow the microphone for this site and try again.',
  'service-not-allowed': 'Speech recognition is not allowed in this browser.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs a network connection.',
  'language-not-supported': 'This language is not supported by the browser.',
};

const supported = speechSupported();
const guess = VOICE_LANGS.find(([c]) => c.split('-')[0] === uiLang.value)?.[0] || navigator.language || 'en-US';
const voiceLang = ref(props.lang || readStore<string>('wi-voice-lang', guess));
watch(() => props.lang, (v) => { if (v) voiceLang.value = v; });
watch(voiceLang, (v) => { writeStore('wi-voice-lang', v); emit('update:lang', v); });
const listening = ref(false);
const interim = ref('');
const error = ref('');
let rec: any = null;
let wanted = false;

function phrase(raw: string) {
  const out = props.commands ? voiceToWikitext(raw, voiceLang.value) : raw.trim();
  if (!out) return;
  emit('text', out);
  if (props.modelValue !== undefined) emit('update:modelValue', joinVoice(props.modelValue, out));
}

function build() {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const r = new Ctor();
  r.lang = voiceLang.value;
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (e: any) => {
    let part = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const said = String(res[0]?.transcript ?? '');
      if (res.isFinal) phrase(said);
      else part += said;
    }
    interim.value = part;
    emit('interim', part);
  };
  r.onerror = (e: any) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    wanted = false;
    error.value = t(ERRORS[e.error] || 'Speech recognition stopped: {code}', { code: e.error });
  };
  r.onend = () => {
    interim.value = '';
    if (wanted) {
      try { r.start(); return; } catch { wanted = false; }
    }
    listening.value = false;
    emit('state', false);
  };
  return r;
}

function start() {
  if (!supported || listening.value) return;
  error.value = '';
  rec = build();
  wanted = true;
  try {
    rec.start();
    listening.value = true;
    emit('state', true);
  } catch (e) {
    wanted = false;
    error.value = (e as Error).message;
  }
}

function stop() {
  wanted = false;
  try { rec?.stop(); } catch { listening.value = false; }
}

const toggle = () => (listening.value ? stop() : start());

watch(voiceLang, () => {
  if (!listening.value) return;
  wanted = false;
  try { rec?.abort(); } catch { rec = null; }
  listening.value = false;
  setTimeout(start, 200);
});
onBeforeUnmount(() => { wanted = false; try { rec?.abort(); } catch { rec = null; } });
defineExpose({ start, stop, listening });
</script>

<template>
  <div class="vt" :class="{ 'is-compact': compact }">
    <p v-if="!supported" class="wi-msg is-notice m-0"><i class="ti ti-microphone-off"></i><span>{{ t('This browser has no speech recognition. Try Chrome or Edge.') }}</span></p>
    <template v-else>
      <div class="vt-bar">
        <button type="button" class="btn vt-mic" :class="listening ? 'btn-danger' : 'btn-primary'" :aria-pressed="listening" @click="toggle">
          <i :class="['ti', listening ? 'ti-player-stop' : 'ti-microphone', 'me-1']"></i>{{ listening ? t('Stop') : t('Speak') }}
        </button>
        <select v-model="voiceLang" class="form-select vt-lang" :aria-label="t('Language')">
          <option v-for="[code, label] in VOICE_LANGS" :key="code" :value="code">{{ label }}</option>
          <option v-if="!VOICE_LANGS.some(([c]) => c === voiceLang)" :value="voiceLang">{{ voiceLang }}</option>
        </select>
        <span v-if="listening" class="badge bg-red-lt vt-on"><i class="ti ti-point-filled me-1"></i>{{ t('Listening') }}</span>
      </div>
      <p v-if="interim" class="vt-interim" aria-live="polite">{{ interim }}</p>
      <p v-if="error" class="wi-msg is-error mt-2 mb-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    </template>
  </div>
</template>

<style scoped>
.vt-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.vt-mic { min-height: 40px; }
.vt-lang { width: auto; max-width: 14rem; }
.vt-interim { margin: .5rem 0 0; color: var(--z-fg-muted); font-style: italic; }
.vt-on .ti { animation: vt-blink 1.2s ease-in-out infinite; }
@keyframes vt-blink { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .vt-on .ti { animation: none; } }
</style>
