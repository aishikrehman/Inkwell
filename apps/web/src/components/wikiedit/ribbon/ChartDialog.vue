<script lang="ts">
export type ChartType = 'line' | 'bar' | 'area' | 'pie';
export interface ChartSpec { type: ChartType; title: string; xTitle: string; yTitle: string; grid: string[][] }
export interface Scale { min: number; max: number; step: number; ticks: number[] }

const ZEROS = [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0x1040];

export function asciiDigits(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const z = ZEROS.find((z) => c >= z && c <= z + 9);
    out += z !== undefined ? String(c - z) : ch;
  }
  return out;
}

export function num(s: string | undefined): number | null {
  const v = asciiDigits(String(s ?? '')).replace(/[\s,\u00a0\u066c]/g, '').replace(/\u066b/g, '.').replace(/\u2212/g, '-');
  if (!v || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function parseTsv(text: string): string[][] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const sep = rows.some((r) => r.includes('\t')) ? '\t' : rows.every((r) => r.includes(';')) ? ';' : rows.every((r) => r.includes(',')) ? ',' : '\t';
  return rows.map((r) => r.split(sep).map((c) => c.trim()));
}

export interface Parsed { xs: string[]; xNumeric: boolean; series: { name: string; values: (number | null)[] }[] }

export function parse(grid: string[][]): Parsed {
  const head = grid[0] || [];
  const body = grid.slice(1).filter((r) => r.some((c) => c.trim()));
  const width = Math.max(head.length, ...body.map((r) => r.length));
  const xs = body.map((r) => (r[0] || '').trim());
  const series = [];
  for (let c = 1; c < width; c++) series.push({ name: (head[c] || '').trim() || `Series ${c}`, values: body.map((r) => num(r[c])) });
  return { xs, xNumeric: xs.length > 0 && xs.every((x) => num(x) !== null), series };
}

function nice(x: number, round: boolean): number {
  const e = Math.floor(Math.log10(x));
  const f = x / 10 ** e;
  const n = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return n * 10 ** e;
}

const tidy = (n: number) => Number(n.toPrecision(12));

export function niceScale(lo: number, hi: number, count = 5): Scale {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) { const d = lo === 0 ? 1 : Math.abs(lo) / 2; lo -= d; hi += d; }
  const step = nice(nice(hi - lo, false) / Math.max(1, count - 1), true);
  const min = tidy(Math.floor(lo / step) * step);
  const max = tidy(Math.ceil(hi / step) * step);
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(tidy(v));
  return { min, max, step: tidy(step), ticks };
}

export function valueScale(p: Parsed, type: ChartType): Scale {
  const all = p.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const lo = Math.min(...all, ...(type === 'bar' || type === 'area' ? [0] : []));
  const hi = Math.max(...all, ...(type === 'bar' || type === 'area' ? [0] : []));
  return all.length ? niceScale(lo, hi) : niceScale(0, 1);
}

export interface Box { w: number; h: number; left: number; right: number; top: number; bottom: number }
export const BOX: Box = { w: 480, h: 260, left: 48, right: 14, top: 14, bottom: 36 };

export function yPos(v: number, s: Scale, b: Box = BOX): number {
  const ph = b.h - b.top - b.bottom;
  return b.top + ((s.max - v) / (s.max - s.min || 1)) * ph;
}

export function xPos(i: number, n: number, b: Box = BOX, band = false): number {
  const pw = b.w - b.left - b.right;
  if (band) return b.left + (pw / Math.max(1, n)) * (i + 0.5);
  return n <= 1 ? b.left + pw / 2 : b.left + (pw / (n - 1)) * i;
}

export function linePath(values: (number | null)[], s: Scale, b: Box = BOX): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${xPos(i, values.length, b).toFixed(1)},${yPos(v, s, b).toFixed(1)}`;
    pen = true;
  });
  return d;
}

export function areaPath(values: (number | null)[], s: Scale, b: Box = BOX): string {
  const pts = values.map((v, i) => (v === null ? null : [xPos(i, values.length, b), yPos(v, s, b)] as const)).filter((p): p is readonly [number, number] => !!p);
  if (!pts.length) return '';
  const base = yPos(Math.max(s.min, Math.min(0, s.max)), s, b);
  return `M${pts[0][0].toFixed(1)},${base.toFixed(1)}` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join('') + `L${pts[pts.length - 1][0].toFixed(1)},${base.toFixed(1)}Z`;
}

export interface Rect { x: number; y: number; w: number; h: number; series: number; i: number }

export function barRects(p: Parsed, s: Scale, b: Box = BOX): Rect[] {
  const n = p.xs.length;
  const k = Math.max(1, p.series.length);
  const band = (b.w - b.left - b.right) / Math.max(1, n);
  const inner = band * 0.8;
  const bw = inner / k;
  const zero = yPos(Math.max(s.min, Math.min(0, s.max)), s, b);
  const out: Rect[] = [];
  p.series.forEach((ser, si) => ser.values.forEach((v, i) => {
    if (v === null) return;
    const y = yPos(v, s, b);
    out.push({ x: b.left + band * i + (band - inner) / 2 + bw * si, y: Math.min(y, zero), w: Math.max(1, bw - 1), h: Math.abs(zero - y), series: si, i });
  }));
  return out;
}

export interface Slice { d: string; label: string; value: number; share: number }

export function pieSlices(labels: string[], values: (number | null)[], cx: number, cy: number, r: number): Slice[] {
  const items = values.map((v, i) => ({ label: labels[i] || '', value: v ?? 0 })).filter((x) => x.value > 0);
  const total = items.reduce((a, x) => a + x.value, 0);
  if (!total) return [];
  let a0 = -Math.PI / 2;
  return items.map((x) => {
    const share = x.value / total;
    const a1 = a0 + share * 2 * Math.PI;
    const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
    const d = share >= 0.9999
      ? `M${(cx - r).toFixed(2)},${cy}A${r},${r} 0 1 1 ${(cx + r).toFixed(2)},${cy}A${r},${r} 0 1 1 ${(cx - r).toFixed(2)},${cy}Z`
      : `M${cx},${cy}L${p(a0)}A${r},${r} 0 ${share > 0.5 ? 1 : 0} 1 ${p(a1)}Z`;
    a0 = a1;
    return { d, label: x.label, value: x.value, share };
  });
}

export function fieldNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    let n = asciiDigits(raw).normalize('NFKD').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
    if (!n || !/^[A-Za-z_]/.test(n)) n = i === 0 ? 'x' : `series${i}${n ? '_' + n : ''}`;
    n = n.slice(0, 40);
    let u = n;
    for (let k = 2; used.has(u); k++) u = `${n}_${k}`;
    used.add(u);
    return u;
  });
}

const loc = (lang: string, text: string) => (text.trim() ? { [lang]: text.trim() } : undefined);

export function dataName(s: string): string {
  return s.replace(/[#<>[\]|{}:\\\n]+/g, ' ').replace(/\.(tab|chart)$/i, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function tabJson(spec: ChartSpec, lang: string, sources = ''): string {
  const p = parse(spec.grid);
  const head = spec.grid[0] || [];
  const labels = [spec.xTitle.trim() || (head[0] || '').trim() || 'x', ...p.series.map((s) => s.name)];
  const names = fieldNames(labels);
  const fields = names.map((name, i) => ({ name, type: i === 0 ? (p.xNumeric ? 'number' : 'string') : 'number', title: { [lang]: labels[i] } }));
  const data = p.xs.map((x, r) => [p.xNumeric ? num(x) : x, ...p.series.map((s) => s.values[r])]);
  const description: Record<string, string> = {};
  const d = spec.title.trim() || labels.slice(1).join(', ');
  if (d) { description[lang] = d; if (lang !== 'en') description.en = d; }
  const out: Record<string, unknown> = { license: 'CC0-1.0', description, ...(sources.trim() && { sources: sources.trim() }), schema: { fields }, data };
  return JSON.stringify(out, null, '\t');
}

export function chartJson(spec: ChartSpec, name: string, lang: string): string {
  const out: Record<string, unknown> = { license: 'CC0-1.0', version: 1, source: `${name}.tab`, type: spec.type };
  const title = loc(lang, spec.title);
  if (title) out.title = title;
  if (spec.type !== 'pie') {
    const x = loc(lang, spec.xTitle);
    const y = loc(lang, spec.yTitle);
    if (x) out.xAxis = { title: x };
    if (y) out.yAxis = { title: y };
  }
  return JSON.stringify(out, null, '\t');
}

const tlText = (s: string) => s.replace(/["\n]/g, ' ').trim();
const fmt = (n: number) => String(Number(n.toPrecision(12)));

export function timelineText(spec: ChartSpec): string {
  const p = parse(spec.grid);
  const ser = p.series[0];
  if (!ser) return '';
  const vals = ser.values;
  const present = vals.filter((v): v is number => v !== null);
  const s = niceScale(Math.min(0, ...present), Math.max(0, ...present));
  const width = Math.max(320, 80 + p.xs.length * 44);
  const lines = [
    '<timeline>',
    `ImageSize = width:${width} height:300`,
    'PlotArea = left:60 right:20 top:30 bottom:50',
    'AlignBars = justify',
    'DateFormat = x.y',
    `Period = from:${fmt(s.min)} till:${fmt(s.max)}`,
    'TimeAxis = orientation:vertical',
    `ScaleMajor = increment:${fmt(s.step)} start:${fmt(s.min)} gridcolor:lightgrey`,
    'Colors =',
    '  id:bar value:rgb(0.2,0.4,0.8)',
    '  id:lightgrey value:gray(0.9)',
    '',
    'BarData =',
    ...p.xs.map((x, i) => `  bar:b${i + 1} text:"${tlText(x) || String(i + 1)}"`),
    '',
    'PlotData =',
    '  color:bar width:25 align:center fontsize:S',
    ...vals.flatMap((v, i) => (v === null ? [] : [`  bar:b${i + 1} from:${fmt(Math.min(0, v))} till:${fmt(Math.max(0, v))} text:"${fmt(v)}" shift:(0,${v < 0 ? -12 : 4})`])),
  ];
  if (spec.title.trim()) lines.push('', 'TextData =', `  pos:(20,290) fontsize:M text:"${tlText(spec.title)}"`);
  lines.push('</timeline>');
  return lines.join('\n');
}

export function wikitable(spec: ChartSpec): string {
  const rows = spec.grid.filter((r, i) => i === 0 || r.some((c) => c.trim()));
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const cell = (c: string | undefined) => (c || '').replace(/\|/g, '{{!}}').replace(/\n/g, ' ').trim();
  const head = Array.from({ length: width }, (_, i) => cell(rows[0][i]));
  const out = ['{| class="wikitable"'];
  if (spec.title.trim()) out.push(`|+ ${cell(spec.title)}`);
  out.push(`! ${head.join(' !! ')}`);
  for (const r of rows.slice(1)) out.push('|-', `| ${Array.from({ length: width }, (_, i) => cell(r[i])).join(' || ')}`);
  out.push('|}');
  return out.join('\n');
}

export const COLORS = ['#3366cc', '#dd3333', '#14866d', '#fc3', '#6b4ba1', '#ff7f0e', '#00af89', '#a2a9b1'];
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { writeStore } from '@/lib/store';
import ZModal from '@/components/z/ZModal.vue';
import { draftKey } from '../shared';
import type { Ctx, Cursor, TextEdit } from './types';

const props = defineProps<{ open: boolean; ctx: Ctx; cursor: Cursor }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; edit: [e: TextEdit] }>();

interface Ext { chart: boolean; timeline: boolean; math: boolean; syntaxhighlight: boolean; graph: boolean }

const type = ref<ChartType>('bar');
const title = ref('');
const xTitle = ref('');
const yTitle = ref('');
const grid = ref<string[][]>([['', ''], ['', ''], ['', ''], ['', '']]);
const name = ref('');
const ext = ref<Ext | null>(null);
const error = ref('');
const output = ref<'chart' | 'timeline' | 'table'>('table');
const paste = ref('');
const showPaste = ref(false);

watch(() => props.open, async (o) => {
  if (!o) return;
  error.value = '';
  if (!grid.value[0][0] && !grid.value[0][1]) grid.value = [[t('Label'), t('Value')], ['', ''], ['', ''], ['', '']];
  try {
    ext.value = await get<Ext>(`/api/wikiedit/extensions?wiki=${encodeURIComponent(props.ctx.wiki)}`);
  } catch (e) {
    ext.value = null;
    error.value = errText(e);
  }
  output.value = ext.value?.chart ? 'chart' : ext.value?.timeline && type.value === 'bar' ? 'timeline' : 'table';
}, { immediate: true });

watch(type, (v) => { if (output.value === 'timeline' && v !== 'bar') output.value = ext.value?.chart ? 'chart' : 'table'; });

const spec = computed<ChartSpec>(() => ({ type: type.value, title: title.value, xTitle: xTitle.value, yTitle: yTitle.value, grid: grid.value }));
const parsed = computed(() => parse(grid.value));
const scale = computed(() => valueScale(parsed.value, type.value));
const cols = computed(() => Math.max(...grid.value.map((r) => r.length)));
const dname = computed(() => dataName(name.value || title.value || props.ctx.title));
const tab = computed(() => tabJson(spec.value, props.ctx.lang));
const chart = computed(() => chartJson(spec.value, dname.value, props.ctx.lang));
const slices = computed(() => pieSlices(parsed.value.xs, parsed.value.series[0]?.values || [], 130, 130, 110));
const bars = computed(() => barRects(parsed.value, scale.value));
const hasData = computed(() => parsed.value.xs.length > 0 && parsed.value.series.some((s) => s.values.some((v) => v !== null)));
const xEvery = computed(() => Math.max(1, Math.ceil(parsed.value.xs.length / 10)));
const fmtTick = (n: number) => new Intl.NumberFormat(props.ctx.lang || 'en', { maximumFractionDigits: 6 }).format(n);

function addRow() { grid.value.push(Array(cols.value).fill('')); }
function addCol() { grid.value.forEach((r, i) => { while (r.length < cols.value) r.push(''); r.push(i === 0 ? `${t('Series')} ${cols.value}` : ''); }); }
function delRow(i: number) { if (grid.value.length > 2) grid.value.splice(i, 1); }
function delCol(c: number) { if (cols.value > 2) grid.value.forEach((r) => r.splice(c, 1)); }

function fill(at: [number, number], rows: string[][]) {
  const [r0, c0] = at;
  rows.forEach((row, dr) => {
    const r = r0 + dr;
    while (grid.value.length <= r) grid.value.push(Array(cols.value).fill(''));
    row.forEach((v, dc) => {
      const c = c0 + dc;
      for (const line of grid.value) while (line.length <= c) line.push('');
      grid.value[r][c] = v;
    });
  });
}

function onCellPaste(e: ClipboardEvent, r: number, c: number) {
  const text = e.clipboardData?.getData('text/plain') || '';
  if (!/[\t\n]/.test(text.trim())) return;
  e.preventDefault();
  fill([r, c], parseTsv(text));
}

function applyPaste() {
  if (!paste.value.trim()) return;
  grid.value = parseTsv(paste.value);
  if (grid.value.length < 2) grid.value.push(Array(cols.value).fill(''));
  paste.value = '';
  showPaste.value = false;
}

function openDraft(kind: 'tab' | 'chart') {
  if (!dname.value) { error.value = t('Give the chart a name.'); return; }
  const page = `Data:${dname.value}.${kind}`;
  writeStore(draftKey('commonswiki', page), { text: kind === 'tab' ? tab.value : chart.value, revid: 0, at: Date.now() });
  window.open(`/tool/wikiedit?wiki=commonswiki&title=${encodeURIComponent(page)}`, '_blank', 'noopener');
}

const insertText = computed(() => {
  if (output.value === 'chart') return dname.value ? `{{#chart:${dname.value}.chart}}` : '';
  if (output.value === 'timeline') return timelineText(spec.value);
  return wikitable(spec.value);
});

function onPrimary() {
  error.value = '';
  if (!hasData.value) { error.value = t('Add some numbers first.'); return; }
  if (!insertText.value) { error.value = t('Give the chart a name.'); return; }
  emit('edit', { from: props.cursor.from, to: props.cursor.to, insert: insertText.value });
  emit('update:open', false);
}

const TYPES: { id: ChartType; icon: string; label: string }[] = [
  { id: 'bar', icon: 'chart-bar', label: 'Bar' },
  { id: 'line', icon: 'chart-line', label: 'Line' },
  { id: 'area', icon: 'chart-area-line', label: 'Area' },
  { id: 'pie', icon: 'chart-pie', label: 'Pie' },
];
</script>

<template>
  <ZModal class="we-chart" :open="open" :title="t('Chart')" icon="chart-bar" :primary="t('Insert')" @update:open="(v: boolean) => emit('update:open', v)" @primary="onPrimary">
    <div class="we-c-types" role="radiogroup" :aria-label="t('Chart type')">
      <button v-for="k in TYPES" :key="k.id" type="button" role="radio" class="we-c-type" :class="{ on: type === k.id }" :aria-checked="type === k.id" @click="type = k.id">
        <i class="ti" :class="`ti-${k.icon}`"></i><span>{{ t(k.label) }}</span>
      </button>
    </div>

    <div class="we-c-cols">
      <div class="we-c-left">
        <input v-model="title" class="form-control form-control-sm" :placeholder="t('Title')" :aria-label="t('Title')" />
        <div v-if="type !== 'pie'" class="we-c-two">
          <input v-model="xTitle" class="form-control form-control-sm" :placeholder="t('X axis')" :aria-label="t('X axis')" />
          <input v-model="yTitle" class="form-control form-control-sm" :placeholder="t('Y axis')" :aria-label="t('Y axis')" />
        </div>
        <div class="we-c-gridwrap">
          <table class="we-c-grid">
            <thead>
              <tr>
                <th v-for="c in cols" :key="c" scope="col">
                  <div class="we-c-hcell">
                    <input v-model="grid[0][c - 1]" class="form-control form-control-sm" :placeholder="c === 1 ? t('Label') : t('Series')" :aria-label="c === 1 ? t('Label') : t('Series')" @paste="onCellPaste($event, 0, c - 1)" />
                    <button v-if="c > 1 && cols > 2" type="button" class="btn btn-link btn-sm we-c-x" :title="t('Remove column')" @click="delCol(c - 1)"><i class="ti ti-x"></i></button>
                  </div>
                </th>
                <th class="we-c-tool"><button type="button" class="btn btn-link btn-sm" :title="t('Add column')" @click="addCol"><i class="ti ti-column-insert-right"></i></button></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in grid.length - 1" :key="r">
                <td v-for="c in cols" :key="c">
                  <input v-model="grid[r][c - 1]" class="form-control form-control-sm" :inputmode="c > 1 ? 'decimal' : 'text'" :aria-label="`${r}:${c}`" @paste="onCellPaste($event, r, c - 1)" />
                </td>
                <td class="we-c-tool"><button type="button" class="btn btn-link btn-sm" :title="t('Remove row')" :disabled="grid.length <= 2" @click="delRow(r)"><i class="ti ti-x"></i></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="we-c-acts">
          <button type="button" class="btn btn-sm btn-outline-secondary" @click="addRow"><i class="ti ti-row-insert-bottom me-1"></i>{{ t('Row') }}</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" @click="addCol"><i class="ti ti-column-insert-right me-1"></i>{{ t('Column') }}</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" :aria-expanded="showPaste" @click="showPaste = !showPaste"><i class="ti ti-clipboard me-1"></i>{{ t('Paste') }}</button>
        </div>
        <div v-if="showPaste" class="we-c-paste">
          <textarea v-model="paste" class="form-control form-control-sm" rows="4" :placeholder="t('Paste cells from a spreadsheet')" :aria-label="t('Paste cells from a spreadsheet')"></textarea>
          <button type="button" class="btn btn-sm btn-primary" :disabled="!paste.trim()" @click="applyPaste">{{ t('Use') }}</button>
        </div>
      </div>

      <div class="we-c-right">
        <svg v-if="type === 'pie'" class="we-c-svg" viewBox="0 0 400 260" role="img" :aria-label="title || t('Chart preview')">
          <path v-for="(s, i) in slices" :key="i" :d="s.d" :fill="COLORS[i % COLORS.length]" stroke="#fff" stroke-width="1.5"><title>{{ s.label }}: {{ s.value }}</title></path>
          <g v-for="(s, i) in slices.slice(0, 10)" :key="'l' + i" :transform="`translate(258,${20 + i * 22})`">
            <rect width="12" height="12" rx="2" :fill="COLORS[i % COLORS.length]" />
            <text x="18" y="10" class="we-c-lbl">{{ s.label.slice(0, 16) }} · {{ Math.round(s.share * 100) }}%</text>
          </g>
        </svg>
        <svg v-else class="we-c-svg" :viewBox="`0 0 ${BOX.w} ${BOX.h}`" role="img" :aria-label="title || t('Chart preview')">
          <g v-for="tk in scale.ticks" :key="tk">
            <line :x1="BOX.left" :x2="BOX.w - BOX.right" :y1="yPos(tk, scale)" :y2="yPos(tk, scale)" class="we-c-gridline" />
            <text :x="BOX.left - 6" :y="yPos(tk, scale) + 4" text-anchor="end" class="we-c-lbl">{{ fmtTick(tk) }}</text>
          </g>
          <template v-if="type === 'bar'">
            <rect v-for="(b, i) in bars" :key="i" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :fill="COLORS[b.series % COLORS.length]"><title>{{ parsed.xs[b.i] }}: {{ parsed.series[b.series].values[b.i] }}</title></rect>
          </template>
          <template v-else>
            <path v-for="(s, i) in parsed.series" v-show="type === 'area'" :key="'a' + i" :d="areaPath(s.values, scale)" :fill="COLORS[i % COLORS.length]" fill-opacity=".18" />
            <path v-for="(s, i) in parsed.series" :key="'p' + i" :d="linePath(s.values, scale)" fill="none" :stroke="COLORS[i % COLORS.length]" stroke-width="2" stroke-linejoin="round" />
          </template>
          <template v-for="(x, i) in parsed.xs" :key="'x' + i">
            <text v-if="i % xEvery === 0" :x="xPos(i, parsed.xs.length, BOX, type === 'bar')" :y="BOX.h - BOX.bottom + 15" text-anchor="middle" class="we-c-lbl">{{ x.slice(0, 12) }}</text>
          </template>
          <text v-if="xTitle" :x="(BOX.left + BOX.w - BOX.right) / 2" :y="BOX.h - 3" text-anchor="middle" class="we-c-lbl we-c-axis">{{ xTitle }}</text>
          <text v-if="yTitle" :transform="`translate(11,${(BOX.top + BOX.h - BOX.bottom) / 2}) rotate(-90)`" text-anchor="middle" class="we-c-lbl we-c-axis">{{ yTitle }}</text>
        </svg>
        <div v-if="type !== 'pie' && parsed.series.length > 1" class="we-c-legend">
          <span v-for="(s, i) in parsed.series" :key="i"><i :style="{ background: COLORS[i % COLORS.length] }"></i>{{ s.name }}</span>
        </div>
      </div>
    </div>

    <div class="we-c-out">
      <div class="btn-group btn-group-sm" role="group" :aria-label="t('Output')">
        <button v-if="ext?.chart" type="button" class="btn" :class="output === 'chart' ? 'btn-primary' : 'btn-outline-secondary'" @click="output = 'chart'"><i class="ti ti-chart-dots me-1"></i>{{ t('Chart') }}</button>
        <button v-if="ext?.timeline && type === 'bar'" type="button" class="btn" :class="output === 'timeline' ? 'btn-primary' : 'btn-outline-secondary'" @click="output = 'timeline'"><i class="ti ti-timeline me-1"></i>EasyTimeline</button>
        <button type="button" class="btn" :class="output === 'table' ? 'btn-primary' : 'btn-outline-secondary'" @click="output = 'table'"><i class="ti ti-table me-1"></i>{{ t('Table') }}</button>
      </div>
      <p v-if="ext && !ext.chart && !(ext.timeline && type === 'bar')" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('This wiki cannot show charts. You can still make the Commons data pages.') }}</span></p>
      <p v-if="output === 'timeline' && parsed.series.length > 1" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Only the first series is drawn.') }}</span></p>

      <details class="we-c-commons" :open="output === 'chart'">
        <summary><i class="ti ti-world me-1"></i>{{ t('Commons data pages') }}</summary>
        <input v-model="name" class="form-control form-control-sm" :placeholder="dname || t('Chart name')" :aria-label="t('Chart name')" />
        <div class="we-c-json">
          <div>
            <div class="we-c-jh"><code>Data:{{ dname }}.tab</code><button type="button" class="btn btn-sm btn-link" @click="openDraft('tab')"><i class="ti ti-external-link me-1"></i>{{ t('Open in a new editor tab') }}</button></div>
            <pre class="we-c-code">{{ tab }}</pre>
          </div>
          <div>
            <div class="we-c-jh"><code>Data:{{ dname }}.chart</code><button type="button" class="btn btn-sm btn-link" @click="openDraft('chart')"><i class="ti ti-external-link me-1"></i>{{ t('Open in a new editor tab') }}</button></div>
            <pre class="we-c-code">{{ chart }}</pre>
          </div>
        </div>
      </details>
      <pre class="we-c-code">{{ insertText }}</pre>
    </div>

    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
  </ZModal>
</template>

<style scoped>
.we-chart { width: min(60rem, calc(100vw - 1rem)); max-height: calc(100vh - 2rem); }
.we-chart :deep(.z-dlg-text) { white-space: normal; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: .6rem; }
.we-chart :deep(.z-dlg-text > strong) { margin-bottom: 0 !important; }
@media (max-width: 575.98px) { .we-chart :deep(.z-dlg-ico) { display: none; } }
.we-c-types { display: flex; flex-wrap: wrap; gap: .4rem; }
.we-c-type { display: inline-flex; flex-direction: column; align-items: center; gap: .15rem; min-width: 4.5rem; padding: .45rem .6rem; border: 1px solid var(--z-border); border-radius: 10px; background: var(--z-surface); font-size: .75rem; color: var(--z-fg-muted); }
.we-c-type > .ti { font-size: 1.4rem; }
.we-c-type.on { border-color: var(--z-brand); color: var(--z-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--z-brand) 25%, transparent); }
.we-c-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: .75rem; align-items: start; }
@media (max-width: 767.98px) { .we-c-cols { grid-template-columns: minmax(0, 1fr); } }
.we-c-left { display: flex; flex-direction: column; gap: .5rem; min-width: 0; }
.we-c-two { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
.we-c-gridwrap { overflow: auto; max-height: 16rem; border: 1px solid var(--z-border); border-radius: 8px; }
.we-c-grid { border-collapse: collapse; width: 100%; }
.we-c-grid th, .we-c-grid td { padding: 2px; min-width: 5.5rem; }
.we-c-grid thead th { position: sticky; top: 0; background: var(--z-surface-2); z-index: 1; }
.we-c-grid thead input { font-weight: 600; }
.we-c-grid .we-c-tool { min-width: 0; width: 1%; }
.we-c-hcell { display: flex; align-items: center; }
.we-c-x { padding: 0 .2rem; }
.we-c-grid input { border-radius: 4px; }
.we-c-acts { display: flex; flex-wrap: wrap; gap: .35rem; }
.we-c-paste { display: flex; flex-direction: column; gap: .35rem; align-items: flex-start; }
.we-c-right { min-width: 0; }
.we-c-svg { width: 100%; height: auto; border: 1px solid var(--z-border); border-radius: 8px; background: #fff; }
.we-c-lbl { font-size: 10px; fill: #54595d; }
.we-c-axis { font-weight: 600; }
.we-c-gridline { stroke: #eaecf0; stroke-width: 1; }
.we-c-legend { display: flex; flex-wrap: wrap; gap: .25rem .75rem; margin-top: .35rem; font-size: .75rem; }
.we-c-legend i { display: inline-block; width: .7rem; height: .7rem; border-radius: 2px; margin-right: .3rem; vertical-align: -1px; }
.we-c-out { display: flex; flex-direction: column; gap: .5rem; }
.we-c-commons > summary { cursor: pointer; color: var(--z-brand); font-weight: 500; font-size: .875rem; margin-bottom: .4rem; }
.we-c-commons > input { margin-bottom: .4rem; }
.we-c-json { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: .5rem; }
.we-c-jh { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .25rem; font-size: .8125rem; }
.we-c-code { margin: 0; padding: .5rem .65rem; background: var(--z-surface-2); border: 1px solid var(--z-border); border-radius: 8px; font-size: .75rem; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 10rem; overflow: auto; }
</style>
