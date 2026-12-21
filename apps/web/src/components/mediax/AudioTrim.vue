<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { errText, t } from '@/lib/i18n';
import { encodeWav, fmtTime, prettySize } from './av';

const emit = defineEmits<{ result: [file: File] }>();

const name = ref('');
const buffer = shallowRef<AudioBuffer | null>(null);
const loading = ref(false);
const error = ref('');
const start = ref(0);
const end = ref(0);
const fadeIn = ref(0);
const fadeOut = ref(0);
const playing = ref(false);
const playhead = ref(-1);
const canvas = ref<HTMLCanvasElement | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const OPUS = 'audio/webm;codecs=opus';
const opusOk = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(OPUS);
const format = ref<'wav' | 'webm'>('wav');
const result = shallowRef<{ file: File; url: string } | null>(null);
const exporting = ref(false);
const progress = ref(0);
let ctx: AudioContext | null = null;
let src: AudioBufferSourceNode | null = null;
let raf = 0;
let peaks = new Float32Array(0);
const W = 900;
const H = 140;
const audio = () => (ctx ||= new AudioContext());

const duration = computed(() => buffer.value?.duration || 0);
const length = computed(() => Math.max(0, end.value - start.value));

async function open(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  stop();
  clearResult();
  error.value = '';
  loading.value = true;
  buffer.value = null;
  name.value = f.name.replace(/\.[^.]+$/, '');
  try {
    buffer.value = await audio().decodeAudioData(await f.arrayBuffer()).catch(() => { throw new Error(t('Your browser cannot read this audio file.')); });
    start.value = 0;
    end.value = buffer.value.duration;
    fadeIn.value = 0;
    fadeOut.value = 0;
    await nextTick();
    computePeaks();
    draw();
  } catch (err) {
    error.value = errText(err);
  } finally {
    loading.value = false;
  }
}

function clamp() {
  const d = duration.value;
  start.value = Math.min(Math.max(0, Number(start.value) || 0), d);
  end.value = Math.min(Math.max(start.value + 0.01, Number(end.value) || d), d);
  fadeIn.value = Math.min(Math.max(0, Number(fadeIn.value) || 0), length.value);
  fadeOut.value = Math.min(Math.max(0, Number(fadeOut.value) || 0), length.value - fadeIn.value);
}

function computePeaks() {
  const b = buffer.value;
  if (!b) return;
  peaks = new Float32Array(W * 2);
  const per = Math.max(1, Math.floor(b.length / W));
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let x = 0; x < W; x++) {
      let lo = 0;
      let hi = 0;
      const s1 = Math.min(d.length, (x + 1) * per);
      for (let i = x * per; i < s1; i += 4) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (lo < peaks[x * 2]) peaks[x * 2] = lo;
      if (hi > peaks[x * 2 + 1]) peaks[x * 2 + 1] = hi;
    }
  }
}

function draw() {
  const c = canvas.value;
  if (!c || !buffer.value) return;
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const css = getComputedStyle(c);
  const brand = css.getPropertyValue('--z-brand').trim() || '#3366cc';
  const muted = css.getPropertyValue('--z-fg-muted').trim() || '#a2a9b1';
  g.clearRect(0, 0, W, H);
  const x0 = (start.value / duration.value) * W;
  const x1 = (end.value / duration.value) * W;
  g.fillStyle = 'rgba(51, 102, 204, 0.12)';
  g.fillRect(x0, 0, x1 - x0, H);
  for (let x = 0; x < W; x++) {
    g.fillStyle = x >= x0 && x <= x1 ? brand : muted;
    const y0 = (1 - peaks[x * 2 + 1]) * (H / 2);
    const y1 = (1 - peaks[x * 2]) * (H / 2);
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  g.strokeStyle = '#c28800';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x0, H);
  g.lineTo(((start.value + fadeIn.value) / duration.value) * W, 2);
  g.lineTo(((end.value - fadeOut.value) / duration.value) * W, 2);
  g.lineTo(x1, H);
  g.stroke();
  g.fillStyle = brand;
  g.fillRect(x0 - 1, 0, 2, H);
  g.fillRect(x1 - 1, 0, 2, H);
  if (playhead.value >= 0) { g.fillStyle = css.color || '#202122'; g.fillRect((playhead.value / duration.value) * W, 0, 1, H); }
}
watch([start, end, fadeIn, fadeOut, playhead], draw);

let dragFrom: number | null = null;
let edge: 'start' | 'end' | null = null;
function timeAt(e: PointerEvent) {
  const r = canvas.value!.getBoundingClientRect();
  return Math.min(Math.max(0, (e.clientX - r.left) / r.width), 1) * duration.value;
}
function down(e: PointerEvent) {
  if (!buffer.value) return;
  const x = timeAt(e);
  const tol = (10 / (canvas.value!.getBoundingClientRect().width || W)) * duration.value;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  if (Math.abs(x - start.value) < tol) edge = 'start';
  else if (Math.abs(x - end.value) < tol) edge = 'end';
  else { dragFrom = x; start.value = x; end.value = x; }
}
function move(e: PointerEvent) {
  if (edge === null && dragFrom === null) return;
  const x = timeAt(e);
  if (edge === 'start') start.value = Math.min(x, end.value - 0.01);
  else if (edge === 'end') end.value = Math.max(x, start.value + 0.01);
  else if (dragFrom !== null) { start.value = Math.min(dragFrom, x); end.value = Math.max(dragFrom, x); }
}
function up() {
  if (dragFrom !== null && end.value - start.value < 0.01) { start.value = 0; end.value = duration.value; }
  dragFrom = null;
  edge = null;
  clamp();
}

function envelope(gain: GainNode, t0: number) {
  const g = gain.gain;
  g.setValueAtTime(fadeIn.value > 0 ? 0 : 1, t0);
  if (fadeIn.value > 0) g.linearRampToValueAtTime(1, t0 + fadeIn.value);
  if (fadeOut.value > 0) { g.setValueAtTime(1, t0 + length.value - fadeOut.value); g.linearRampToValueAtTime(0, t0 + length.value); }
}

function play() {
  stop();
  const b = buffer.value;
  if (!b) return;
  const ac = audio();
  void ac.resume();
  src = ac.createBufferSource();
  src.buffer = b;
  const gain = ac.createGain();
  src.connect(gain).connect(ac.destination);
  const t0 = ac.currentTime + 0.05;
  envelope(gain, t0);
  src.start(t0, start.value, length.value);
  playing.value = true;
  src.onended = () => stop();
  const tick = () => { playhead.value = start.value + Math.max(0, ac.currentTime - t0); raf = requestAnimationFrame(tick); };
  tick();
}

function stop() {
  cancelAnimationFrame(raf);
  if (src) { src.onended = null; try { src.stop(); } catch { playing.value = false; } src.disconnect(); src = null; }
  playing.value = false;
  playhead.value = -1;
}

async function render(): Promise<AudioBuffer> {
  const b = buffer.value!;
  const off = new OfflineAudioContext(b.numberOfChannels, Math.max(1, Math.round(length.value * b.sampleRate)), b.sampleRate);
  const s = off.createBufferSource();
  s.buffer = b;
  const gain = off.createGain();
  s.connect(gain).connect(off.destination);
  envelope(gain, 0);
  s.start(0, start.value, length.value);
  return off.startRendering();
}

async function opus(rendered: AudioBuffer): Promise<Blob> {
  const ac = audio();
  await ac.resume();
  const dest = ac.createMediaStreamDestination();
  const s = ac.createBufferSource();
  s.buffer = rendered;
  s.connect(dest);
  const chunks: Blob[] = [];
  const rec = new MediaRecorder(dest.stream, { mimeType: OPUS, audioBitsPerSecond: 128000 });
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start(1000);
  const t0 = ac.currentTime;
  s.start();
  const timer = window.setInterval(() => { progress.value = Math.min(1, (ac.currentTime - t0) / rendered.duration); }, 200);
  await new Promise<void>((r) => { s.onended = () => r(); });
  window.clearInterval(timer);
  rec.stop();
  await done;
  return new Blob(chunks, { type: 'audio/webm' });
}

async function exportClip() {
  if (!buffer.value) return;
  stop();
  clamp();
  exporting.value = true;
  error.value = '';
  progress.value = 0;
  try {
    const rendered = await render();
    const blob = format.value === 'wav' ? encodeWav(rendered) : await opus(rendered);
    clearResult();
    const file = new File([blob], `${name.value || 'audio'} (${fmtTime(start.value)}-${fmtTime(end.value)}).${format.value}`.replace(/:/g, '.'), { type: blob.type });
    result.value = { file, url: URL.createObjectURL(blob) };
  } catch (err) {
    error.value = errText(err);
  } finally {
    exporting.value = false;
  }
}

function clearResult() {
  if (result.value) URL.revokeObjectURL(result.value.url);
  result.value = null;
}

watch([start, end, fadeIn, fadeOut, format], () => { if (!exporting.value) clearResult(); });
onBeforeUnmount(() => { stop(); clearResult(); void ctx?.close(); });
</script>

<template>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-wave-sine me-2"></i>{{ t('Audio') }}</h3></div>
    <div class="card-body">
      <div class="wi-row">
        <button type="button" class="btn" :class="buffer ? 'btn-outline-primary' : 'btn-primary'" :disabled="loading" @click="picker?.click()"><i class="ti ti-folder-open me-1"></i>{{ loading ? t('Reading…') : t('Open an audio file') }}</button>
        <span v-if="name" class="wi-hint">{{ name }} · {{ fmtTime(duration) }}</span>
      </div>
      <input ref="picker" type="file" accept="audio/*,.ogg,.oga,.opus,.flac,.wav,.mp3" class="wi-visually-hidden" @change="open" />
      <p v-if="error" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <template v-if="buffer">
        <canvas ref="canvas" class="at-wave mt-3" :aria-label="t('Waveform: drag to choose the part to keep')" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up"></canvas>
        <div class="at-grid mt-2">
          <label class="form-label">{{ t('Start (s)') }}<input v-model.number="start" class="form-control" type="number" min="0" step="0.01" @change="clamp" /></label>
          <label class="form-label">{{ t('End (s)') }}<input v-model.number="end" class="form-control" type="number" min="0" step="0.01" @change="clamp" /></label>
          <label class="form-label">{{ t('Fade in (s)') }}<input v-model.number="fadeIn" class="form-control" type="number" min="0" step="0.1" @change="clamp" /></label>
          <label class="form-label">{{ t('Fade out (s)') }}<input v-model.number="fadeOut" class="form-control" type="number" min="0" step="0.1" @change="clamp" /></label>
        </div>
        <div class="wi-row mt-2">
          <button v-if="!playing" type="button" class="btn" @click="play"><i class="ti ti-player-play me-1"></i>{{ t('Listen') }}</button>
          <button v-else type="button" class="btn" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
          <span class="wi-hint">{{ t('Keeps {len}', { len: fmtTime(length) }) }}</span>
          <select v-model="format" class="form-select at-fmt" :aria-label="t('Format')">
            <option value="wav">WAV</option>
            <option v-if="opusOk" value="webm">WebM (Opus)</option>
          </select>
          <button type="button" class="btn btn-primary" :disabled="exporting" @click="exportClip"><i class="ti ti-scissors me-1"></i>{{ exporting ? t('Making…') : t('Make the clip') }}</button>
        </div>
        <div v-if="exporting && format === 'webm'" class="progress progress-sm mt-2"><div class="progress-bar" :style="{ width: `${Math.round(progress * 100)}%` }"></div></div>
        <div v-if="result" class="at-result mt-3">
          <audio :src="result.url" controls class="w-100"></audio>
          <div class="wi-row mt-2">
            <span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Ready') }}</span>
            <span class="wi-hint">{{ result.file.name }} · {{ prettySize(result.file.size) }}</span>
            <a :href="result.url" :download="result.file.name" class="btn btn-sm btn-ghost-secondary"><i class="ti ti-download me-1"></i>{{ t('Download') }}</a>
            <button type="button" class="btn btn-sm btn-outline-primary" @click="emit('result', result.file)"><i class="ti ti-arrow-right me-1"></i>{{ t('Add to upload list') }}</button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.at-wave { display: block; width: 100%; height: 140px; border-radius: .5rem; background: var(--z-hover); touch-action: none; cursor: crosshair; }
.at-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: .5rem; }
.at-fmt { width: auto; }
</style>
