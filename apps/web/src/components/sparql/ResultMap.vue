<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '@/lib/i18n';

interface Pin { lat: number; lon: number; label: string; href: string | null }
const props = defineProps<{ pins: Pin[] }>();
const host = ref<HTMLDivElement | null>(null);
const width = ref(640);
const HEIGHT = 380;
let ro: ResizeObserver | null = null;
onMounted(() => {
  if (!host.value) return;
  width.value = host.value.clientWidth || 640;
  ro = new ResizeObserver(() => { if (host.value) width.value = host.value.clientWidth || 640; });
  ro.observe(host.value);
});
onBeforeUnmount(() => ro?.disconnect());

const px = (lon: number, lat: number, z: number) => {
  const n = 256 * 2 ** z;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

const view = computed(() => {
  const pins = props.pins.slice(0, 3000);
  if (!pins.length) return null;
  const W = width.value;
  let z = 1;
  for (let k = 16; k >= 1; k--) {
    const a = pins.map((p) => px(p.lon, p.lat, k));
    const w = Math.max(...a.map((p) => p.x)) - Math.min(...a.map((p) => p.x));
    const h = Math.max(...a.map((p) => p.y)) - Math.min(...a.map((p) => p.y));
    if (w <= W - 48 && h <= HEIGHT - 48) { z = k; break; }
  }
  z = Math.min(z, 12);
  const all = pins.map((p) => ({ ...p, ...px(p.lon, p.lat, z) }));
  const cx = (Math.max(...all.map((p) => p.x)) + Math.min(...all.map((p) => p.x))) / 2;
  const cy = (Math.max(...all.map((p) => p.y)) + Math.min(...all.map((p) => p.y))) / 2;
  const left = cx - W / 2;
  const top = cy - HEIGHT / 2;
  const n = 2 ** z;
  const tiles: { key: string; src: string; x: number; y: number }[] = [];
  for (let ty = Math.floor(top / 256); ty <= Math.floor((top + HEIGHT) / 256); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(left / 256); tx <= Math.floor((left + W) / 256); tx++) {
      const wx = ((tx % n) + n) % n;
      tiles.push({ key: `${tx}/${ty}`, src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`, x: tx * 256 - left, y: ty * 256 - top });
    }
  }
  return { tiles, pins: all.map((p) => ({ ...p, x: p.x - left, y: p.y - top })) };
});
</script>

<template>
  <div ref="host" class="wi-sq-map" :style="{ height: `${HEIGHT}px` }" role="img" :aria-label="t('{n} places on a map', { n: pins.length })">
    <template v-if="view">
      <img v-for="tile in view.tiles" :key="tile.key" class="wi-sq-tile" :src="tile.src" alt="" loading="lazy" referrerpolicy="no-referrer-when-downgrade" :style="{ left: `${tile.x}px`, top: `${tile.y}px` }" />
      <component :is="p.href ? 'a' : 'span'" v-for="(p, i) in view.pins" :key="i" class="wi-sq-pin" :href="p.href || undefined" target="_blank" rel="noopener" :title="p.label" :style="{ left: `${p.x}px`, top: `${p.y}px` }"><span class="visually-hidden">{{ p.label }}</span></component>
    </template>
    <small class="wi-sq-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></small>
  </div>
</template>

<style scoped>
.wi-sq-map { position: relative; overflow: hidden; border-radius: 8px; background: #dfe9f3; }
.wi-sq-tile { position: absolute; width: 256px; height: 256px; user-select: none; }
.wi-sq-pin { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; background: var(--wm-red, #c33); border: 2px solid #fff; box-shadow: 0 1px 3px rgba(0,0,0,.4); }
.wi-sq-pin:hover, .wi-sq-pin:focus { transform: scale(1.4); z-index: 2; }
.wi-sq-attr { position: absolute; right: 4px; bottom: 2px; background: rgba(255,255,255,.85); color: #222; padding: 0 4px; border-radius: 4px; font-size: 11px; }
.wi-sq-attr a { color: #1d4ed8; }
@media (prefers-reduced-motion: reduce) { .wi-sq-pin:hover, .wi-sq-pin:focus { transform: none; } }
</style>
