<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { get } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { targetWiki } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import { loadCss, loadScript } from '@/components/mediax/google';

interface Item { id: string; label: string; description: string; lat: number; lon: number; image: string | null; distance: number }
interface View { lat: number; lon: number; z: number }

const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
const COLORS = { need: '#c28800', has: '#3366cc' };
const route = useRoute();
const router = useRouter();
const mapEl = ref<HTMLElement | null>(null);
const map = shallowRef<any>(null);
const layer = shallowRef<any>(null);
const mode = ref<'map' | 'list'>(readStore<'map' | 'list'>('wi-shootme-mode', 'map'));
watch(mode, (v) => writeStore('wi-shootme-mode', v));
const onlyNeed = ref(true);
const auto = ref(true);
const items = ref<Item[]>([]);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const mapFailed = ref(false);
const center = ref<View | null>(null);
let timer: number | undefined;

const lang = computed(() => targetWiki.value?.lang || uiLang.value || 'en');
const shown = computed(() => (onlyNeed.value ? items.value.filter((i) => !i.image) : items.value));
const needCount = computed(() => items.value.filter((i) => !i.image).length);

function startView(): View | null {
  const lat = Number(route.query.lat);
  const lon = Number(route.query.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon) && route.query.lat !== undefined) return { lat, lon, z: Number(route.query.z) || 15 };
  return readStore<View | null>('wi-shootme-view', null);
}

const wdUrl = (id: string) => `https://www.wikidata.org/wiki/${id}`;
const thumb = (file: string) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=200`;
const wizard = (i: Item) => `https://commons.wikimedia.org/wiki/Special:UploadWizard?${new URLSearchParams({ description: i.label, descriptionlang: lang.value, uselang: uiLang.value || 'en' })}`;
const km = (d: number) => (d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`);

function popup(i: Item): HTMLElement {
  const box = document.createElement('div');
  box.className = 'sm-pop';
  const a = document.createElement('a');
  a.href = wdUrl(i.id);
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = i.label;
  const b = document.createElement('b');
  b.append(a);
  box.append(b, ` ${i.id}`);
  if (i.description) { const d = document.createElement('div'); d.className = 'sm-pop-desc'; d.textContent = i.description; box.append(d); }
  if (i.image) {
    const img = document.createElement('img');
    img.src = thumb(i.image);
    img.alt = '';
    box.append(img);
  } else {
    const up = document.createElement('a');
    up.href = wizard(i);
    up.target = '_blank';
    up.rel = 'noopener';
    up.className = 'btn btn-sm btn-primary mt-1';
    up.textContent = t('Upload a photo');
    box.append(document.createElement('br'), up);
  }
  return box;
}

function draw() {
  const L = (window as any).L;
  if (!L || !map.value) return;
  layer.value?.clearLayers();
  for (const i of shown.value) {
    L.circleMarker([i.lat, i.lon], { radius: i.image ? 6 : 8, color: '#ffffff', weight: 1.5, fillColor: i.image ? COLORS.has : COLORS.need, fillOpacity: 0.9 })
      .bindPopup(popup(i), { maxWidth: 260 })
      .addTo(layer.value);
  }
}

async function refresh(v: View | null = center.value) {
  if (!v) return;
  if (v.z < 12) { notice.value = t('Zoom in closer to load places.'); return; }
  notice.value = '';
  loading.value = true;
  error.value = '';
  const radius = mapRadius() ?? Math.min(10, 40000 / 2 ** v.z);
  try {
    const r = await get<{ items: Item[] }>(`/api/mediax/nearby?${new URLSearchParams({ lat: v.lat.toFixed(5), lon: v.lon.toFixed(5), km: radius.toFixed(2), lang: lang.value })}`);
    items.value = r.items;
    draw();
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function mapRadius(): number | null {
  const m = map.value;
  if (!m) return null;
  const b = m.getBounds();
  return Math.max(0.2, Math.min(m.distance(b.getCenter(), b.getNorthEast()) / 1000, 10));
}

function setView(v: View) {
  center.value = v;
  writeStore('wi-shootme-view', v);
  void router.replace({ query: { ...route.query, lat: v.lat.toFixed(5), lon: v.lon.toFixed(5), z: String(v.z) } });
}

function locate() {
  error.value = '';
  if (!navigator.geolocation) { error.value = t('Your browser cannot share its location.'); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => {
      const v = { lat: p.coords.latitude, lon: p.coords.longitude, z: 15 };
      if (map.value) map.value.setView([v.lat, v.lon], v.z);
      else { setView(v); void refresh(v); }
    },
    (e) => { error.value = `${t('Location unavailable')}: ${e.message}`; },
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

async function initMap() {
  try {
    loadCss(`${LEAFLET}.css`);
    await loadScript(`${LEAFLET}.js`, 'the map');
  } catch {
    mapFailed.value = true;
    mode.value = 'list';
    const v = startView();
    if (v) { center.value = v; void refresh(v); }
    return;
  }
  const L = (window as any).L;
  const v = startView();
  const m = L.map(mapEl.value!, { zoomControl: true }).setView(v ? [v.lat, v.lon] : [20, 0], v ? v.z : 2);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
  layer.value = L.layerGroup().addTo(m);
  map.value = m;
  m.on('moveend', () => {
    const c = m.getCenter();
    setView({ lat: c.lat, lon: c.lng, z: m.getZoom() });
    if (!auto.value) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void refresh(); }, 700);
  });
  if (v) { center.value = v; void refresh(v); } else notice.value = t('Use your location or zoom in to a place.');
}

watch(onlyNeed, draw);
watch(mode, (v) => { if (v === 'map' && map.value) requestAnimationFrame(() => map.value.invalidateSize()); });

onMounted(() => { void initMap(); });
onBeforeUnmount(() => { window.clearTimeout(timer); map.value?.remove(); });
</script>

<template>
  <div class="wi-tool wi-shootme" data-wm="red">
    <div class="card">
      <div class="card-header sm-head">
        <ul class="nav nav-tabs card-header-tabs">
          <li class="nav-item"><button type="button" class="nav-link" :class="{ active: mode === 'map' }" :disabled="mapFailed" @click="mode = 'map'"><i class="ti ti-map me-1"></i>{{ t('Map') }}</button></li>
          <li class="nav-item"><button type="button" class="nav-link" :class="{ active: mode === 'list' }" @click="mode = 'list'"><i class="ti ti-list me-1"></i>{{ t('List') }}</button></li>
        </ul>
        <div class="wi-row sm-tools">
          <button type="button" class="btn btn-primary" @click="locate"><i class="ti ti-current-location me-1"></i>{{ t('Near me') }}</button>
          <button type="button" class="btn" :disabled="loading || !center" @click="refresh()"><i class="ti ti-refresh me-1"></i>{{ t('Search here') }}</button>
          <label class="form-check m-0"><input v-model="onlyNeed" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only places without a photo') }}</span></label>
          <label v-if="!mapFailed" class="form-check m-0"><input v-model="auto" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Search as the map moves') }}</span></label>
        </div>
      </div>
      <div class="card-body sm-status wi-row">
        <span class="badge bg-yellow-lt"><i class="ti ti-camera-plus me-1"></i>{{ t('{n} need a photo', { n: needCount }) }}</span>
        <span class="badge bg-blue-lt"><i class="ti ti-photo-check me-1"></i>{{ t('{n} have a photo', { n: items.length - needCount }) }}</span>
        <span v-if="loading" class="badge bg-azure-lt"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Loading…') }}</span>
        <span v-if="notice" class="wi-hint"><i class="ti ti-info-circle me-1"></i>{{ notice }}</span>
        <span v-if="mapFailed" class="wi-hint"><i class="ti ti-map-off me-1"></i>{{ t('The map could not load; showing the list.') }}</span>
      </div>
      <p v-if="error" class="wi-msg is-error mx-3"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <div v-show="mode === 'map'" ref="mapEl" class="sm-map" role="application" :aria-label="t('Map')"></div>
      <div v-if="mode === 'list'" class="sm-list">
        <ZEmpty v-if="!shown.length" icon="map-pin" :title="t('No places yet')" :text="t('Use your location or zoom in to a place.')" />
        <ul v-else class="list-group list-group-flush">
          <li v-for="i in shown" :key="i.id" class="list-group-item sm-item">
            <img v-if="i.image" :src="thumb(i.image)" alt="" class="sm-thumb" loading="lazy" />
            <span v-else class="sm-thumb sm-thumb-ico"><i class="ti ti-camera-plus"></i></span>
            <div class="sm-main">
              <a :href="wdUrl(i.id)" target="_blank" rel="noopener" class="fw-bold">{{ i.label }}</a> <span class="wi-hint">{{ i.id }} · {{ km(i.distance) }}</span>
              <div v-if="i.description" class="wi-hint">{{ i.description }}</div>
            </div>
            <a v-if="!i.image" :href="wizard(i)" target="_blank" rel="noopener" class="btn btn-sm btn-outline-primary"><i class="ti ti-upload me-1"></i>{{ t('Upload a photo') }}</a>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sm-head { flex-wrap: wrap; gap: .75rem; }
.sm-tools { flex-wrap: wrap; gap: .5rem 1rem; margin-inline-start: auto; }
.sm-status { padding-block: .6rem; }
.sm-map { height: min(70vh, 640px); min-height: 320px; }
.sm-list { max-height: 70vh; overflow: auto; }
.sm-item { display: flex; align-items: center; gap: .75rem; }
.sm-main { flex: 1; min-width: 0; }
.sm-thumb { width: 56px; height: 56px; object-fit: cover; border-radius: .4rem; flex: none; background: var(--z-hover); }
.sm-thumb-ico { display: flex; align-items: center; justify-content: center; font-size: 1.4rem; color: var(--z-fg-muted); }
:deep(.sm-pop img) { display: block; max-width: 200px; margin-top: .35rem; border-radius: .3rem; }
:deep(.sm-pop-desc) { font-size: .85rem; color: #54595d; }
</style>
