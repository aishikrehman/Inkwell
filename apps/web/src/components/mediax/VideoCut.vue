<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { errText, t } from '@/lib/i18n';
import { fmtTime, prettySize } from './av';

const emit = defineEmits<{ result: [file: File] }>();

const MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const mimes = MIMES.filter((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
const SIZES = [0, 1080, 720, 480];
const RATES = [8, 4, 2, 1];

const name = ref('');
const url = ref('');
const video = ref<HTMLVideoElement | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const ready = ref(false);
const duration = ref(0);
const now = ref(0);
const inPt = ref(0);
const outPt = ref(0);
const mime = ref(mimes[0] || '');
const size = ref(0);
const rate = ref(4);
const sound = ref(true);
const exporting = ref(false);
const progress = ref(0);
const error = ref('');
const result = shallowRef<{ file: File; url: string; w: number; h: number } | null>(null);
let actx: AudioContext | null = null;
let dest: MediaStreamAudioDestinationNode | null = null;
let monitor: GainNode | null = null;
let cancelled = false;
let previewTimer = 0;

const segment = computed(() => Math.max(0, outPt.value - inPt.value));

function open(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  teardown();
  error.value = '';
  ready.value = false;
  name.value = f.name.replace(/\.[^.]+$/, '');
  url.value = URL.createObjectURL(f);
}

function onMeta() {
  const v = video.value!;
  duration.value = v.duration;
  inPt.value = 0;
  outPt.value = v.duration;
  ready.value = true;
}

function clamp() {
  inPt.value = Math.min(Math.max(0, Number(inPt.value) || 0), duration.value);
  outPt.value = Math.min(Math.max(inPt.value + 0.1, Number(outPt.value) || duration.value), duration.value);
}
const setIn = () => { inPt.value = video.value?.currentTime || 0; clamp(); };
const setOut = () => { outPt.value = video.value?.currentTime || duration.value; clamp(); };

function seek(to: number): Promise<void> {
  const v = video.value!;
  return new Promise((res) => {
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done);
    v.currentTime = to;
  });
}

async function preview() {
  const v = video.value;
  if (!v) return;
  await seek(inPt.value);
  await v.play();
  window.clearInterval(previewTimer);
  previewTimer = window.setInterval(() => { if (v.currentTime >= outPt.value || v.paused) { v.pause(); window.clearInterval(previewTimer); } }, 50);
}

function audioGraph() {
  if (!actx) {
    actx = new AudioContext();
    const src = actx.createMediaElementSource(video.value!);
    monitor = actx.createGain();
    dest = actx.createMediaStreamDestination();
    src.connect(monitor).connect(actx.destination);
    src.connect(dest);
  }
  return { actx, dest: dest!, monitor: monitor! };
}

async function exportClip() {
  const v = video.value;
  if (!v || !mime.value) return;
  clamp();
  exporting.value = true;
  error.value = '';
  progress.value = 0;
  cancelled = false;
  window.clearInterval(previewTimer);
  let rec: MediaRecorder | null = null;
  try {
    v.pause();
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) throw new Error(t('The video has no picture to record.'));
    const k = (size.value ? Math.min(vh, size.value) : vh) / vh;
    const cw = Math.round((vw * k) / 2) * 2;
    const ch = Math.round((vh * k) / 2) * 2;
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const g = c.getContext('2d')!;
    const stream = c.captureStream(30);
    const tracks = [...stream.getVideoTracks()];
    if (sound.value) {
      const a = audioGraph();
      await a.actx.resume();
      a.monitor.gain.value = 0;
      tracks.push(...a.dest.stream.getAudioTracks());
    }
    const chunks: Blob[] = [];
    rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime.value, videoBitsPerSecond: rate.value * 1_000_000, audioBitsPerSecond: 128000 });
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const r = rec;
    const stopped = new Promise<void>((res) => { r.onstop = () => res(); });
    await seek(inPt.value);
    g.drawImage(v, 0, 0, cw, ch);
    rec.start(1000);
    const from = inPt.value;
    const to = outPt.value;
    await new Promise<void>((res, rej) => {
      const next = (cb: () => void) => { if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(cb); else requestAnimationFrame(cb); };
      const frame = () => {
        g.drawImage(v, 0, 0, cw, ch);
        progress.value = Math.min(1, (v.currentTime - from) / (to - from));
        if (cancelled || v.currentTime >= to || v.ended) { v.pause(); res(); return; }
        next(frame);
      };
      v.play().then(() => next(frame), rej);
    });
    rec.stop();
    await stopped;
    if (monitor) monitor.gain.value = 1;
    stream.getTracks().forEach((x) => x.stop());
    if (cancelled) throw new Error(t('Stopped.'));
    const blob = new Blob(chunks, { type: 'video/webm' });
    clearResult();
    const file = new File([blob], `${name.value || 'video'} (${fmtTime(from)}-${fmtTime(to)}).webm`.replace(/:/g, '.'), { type: 'video/webm' });
    result.value = { file, url: URL.createObjectURL(blob), w: cw, h: ch };
  } catch (err) {
    error.value = errText(err);
    if (rec && rec.state !== 'inactive') rec.stop();
  } finally {
    exporting.value = false;
  }
}

const cancel = () => { cancelled = true; };

function clearResult() {
  if (result.value) URL.revokeObjectURL(result.value.url);
  result.value = null;
}

function teardown() {
  window.clearInterval(previewTimer);
  clearResult();
  if (url.value) URL.revokeObjectURL(url.value);
  url.value = '';
  void actx?.close();
  actx = null;
  dest = null;
  monitor = null;
}

watch([inPt, outPt, size, rate, sound, mime], () => { if (!exporting.value) clearResult(); });
onBeforeUnmount(() => { cancelled = true; teardown(); });
</script>

<template>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-movie me-2"></i>{{ t('Video') }}</h3></div>
    <div class="card-body">
      <div class="wi-row">
        <button type="button" class="btn" :class="url ? 'btn-outline-primary' : 'btn-primary'" @click="picker?.click()"><i class="ti ti-folder-open me-1"></i>{{ t('Open a video file') }}</button>
        <span v-if="ready" class="wi-hint">{{ name }} · {{ fmtTime(duration) }}</span>
      </div>
      <input ref="picker" type="file" accept="video/*" class="wi-visually-hidden" @change="open" />
      <p v-if="!mimes.length" class="wi-msg is-notice mt-2"><i class="ti ti-info-circle"></i><span>{{ t('This browser cannot record WebM video.') }}</span></p>
      <p v-if="error" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <template v-if="url">
        <video ref="video" :src="url" controls playsinline class="vc-video mt-3" @loadedmetadata="onMeta" @timeupdate="now = video?.currentTime || 0" @error="error = t('This video cannot be played in your browser.')"></video>
        <template v-if="ready">
          <div class="wi-row mt-2">
            <button type="button" class="btn btn-sm" @click="setIn"><i class="ti ti-bracket-left me-1"></i>{{ t('Start here') }}</button>
            <button type="button" class="btn btn-sm" @click="setOut"><i class="ti ti-bracket-right me-1"></i>{{ t('End here') }}</button>
            <span class="wi-hint">{{ fmtTime(now) }}</span>
          </div>
          <div class="vc-grid mt-2">
            <label class="form-label">{{ t('Start (s)') }}<input v-model.number="inPt" class="form-control" type="number" min="0" step="0.1" @change="clamp" /></label>
            <label class="form-label">{{ t('End (s)') }}<input v-model.number="outPt" class="form-control" type="number" min="0" step="0.1" @change="clamp" /></label>
            <label class="form-label">{{ t('Size') }}
              <select v-model.number="size" class="form-select"><option v-for="s in SIZES" :key="s" :value="s">{{ s ? `≤ ${s}p` : t('Full size') }}</option></select>
            </label>
            <label class="form-label">{{ t('Quality') }}
              <select v-model.number="rate" class="form-select"><option v-for="r in RATES" :key="r" :value="r">{{ r }} Mbit/s</option></select>
            </label>
          </div>
          <label class="form-check mt-1"><input v-model="sound" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Keep the sound') }}</span></label>
          <div class="wi-row mt-2">
            <button type="button" class="btn" :disabled="exporting" @click="preview"><i class="ti ti-player-play me-1"></i>{{ t('Watch the part') }}</button>
            <span class="wi-hint">{{ t('Keeps {len}', { len: fmtTime(segment) }) }}</span>
            <button v-if="exporting" type="button" class="btn btn-outline-danger" @click="cancel"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            <button type="button" class="btn btn-primary" :disabled="exporting || !mimes.length" @click="exportClip"><i class="ti ti-scissors me-1"></i>{{ exporting ? t('Making…') : t('Make the clip') }}</button>
          </div>
          <div v-if="exporting" class="progress progress-sm mt-2"><div class="progress-bar" :style="{ width: `${Math.round(progress * 100)}%` }"></div></div>
          <p v-if="exporting" class="wi-hint mt-1">{{ t('The clip is recorded in real time; keep this tab open.') }}</p>
        </template>
        <div v-if="result" class="mt-3">
          <video :src="result.url" controls playsinline class="vc-video"></video>
          <div class="wi-row mt-2">
            <span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Ready') }}</span>
            <span class="wi-hint">{{ result.w }}×{{ result.h }} · {{ prettySize(result.file.size) }}</span>
            <a :href="result.url" :download="result.file.name" class="btn btn-sm btn-ghost-secondary"><i class="ti ti-download me-1"></i>{{ t('Download') }}</a>
            <button type="button" class="btn btn-sm btn-outline-primary" @click="emit('result', result.file)"><i class="ti ti-arrow-right me-1"></i>{{ t('Add to upload list') }}</button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.vc-video { display: block; width: 100%; max-height: 50vh; border-radius: .5rem; background: #000; }
.vc-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: .5rem; }
</style>
