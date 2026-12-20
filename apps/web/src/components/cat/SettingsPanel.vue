<script setup lang="ts" generic="T extends BaseSettings">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import { download, type BaseSettings, type SettingsHandle } from './shared';

const props = defineProps<{ handle: SettingsHandle<T>; name: string }>();
const s = props.handle.s;
const preset = ref<string | null>(null);
const presetName = ref('');
const importText = ref('');
const msg = ref<{ type: 'success' | 'error'; text: string } | null>(null);
const presetItems = computed(() => props.handle.presetNames.value.map((n) => ({ value: n, label: n })));
const delayText = computed({ get: () => String(s.delay), set: (v: string) => { const n = Number(v); s.delay = Number.isFinite(n) && n >= 0 ? Math.min(n, 120) : 0; } });
const confirmText = computed({ get: () => String(s.confirmOver), set: (v: string) => { const n = Math.floor(Number(v)); s.confirmOver = Number.isFinite(n) && n >= 0 ? n : 0; } });

function load(v: string | number | null) {
  preset.value = v === null ? null : String(v);
  if (preset.value) {
    props.handle.loadPreset(preset.value);
    presetName.value = preset.value;
  }
}
function savePreset() {
  props.handle.savePreset(presetName.value);
  preset.value = presetName.value.trim() || null;
  msg.value = { type: 'success', text: t('Preset saved.') };
}
function deletePreset() {
  if (!preset.value) return;
  props.handle.deletePreset(preset.value);
  preset.value = null;
}
function doImport() {
  const ok = props.handle.importJson(importText.value);
  msg.value = ok ? { type: 'success', text: t('Settings imported.') } : { type: 'error', text: t('That is not valid settings JSON.') };
  if (ok) importText.value = '';
}
async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) importText.value = await f.text();
}
</script>

<template>
  <ZFold class="wi-cat-settings" icon="settings" :title="t('Settings')">
    <slot />
    <div class="wi-grid-2">
      <ZField :label="t('Delay between edits (seconds)')" :help="t('Pause between saves in a batch, to stay within edit limits.')">
        <input v-model="delayText" class="form-control" type="number" min="0" max="120" step="0.5" />
      </ZField>
      <ZField :label="t('Ask before saving more than')" :help="t('pages automatically (0 = never ask)')">
        <input v-model="confirmText" class="form-control" type="number" min="0" />
      </ZField>
    </div>
    <ZField>
      <template #label>{{ t('Extra text for the edit summary') }} <span class="wi-hint">{{ t('(optional)') }}</span></template>
      <input v-model="s.note" class="form-control" maxlength="200" />
    </ZField>

    <ZField :label="t('Presets')">
      <div class="wi-actions">
        <select class="form-select wi-cat-auto" :value="preset ?? ''" :disabled="!presetItems.length" @change="load(($event.target as HTMLSelectElement).value || null)">
          <option value="" disabled>{{ t('Choose a preset') }}</option>
          <option v-for="o in presetItems" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <input v-model="presetName" class="form-control wi-cat-auto" :placeholder="t('Preset name')" :aria-label="t('Preset name')" />
        <button type="button" class="btn" :disabled="!presetName.trim()" @click="savePreset"><i class="ti ti-device-floppy me-1"></i>{{ t('Save preset') }}</button>
        <button type="button" class="btn btn-ghost-danger" :disabled="!preset" @click="deletePreset"><i class="ti ti-trash me-1"></i>{{ t('Delete') }}</button>
      </div>
    </ZField>

    <ZField :label="t('Back up settings')">
      <div class="wi-actions">
        <button type="button" class="btn" @click="handle.reset()"><i class="ti ti-refresh me-1"></i>{{ t('Reset') }}</button>
        <button type="button" class="btn" @click="download(`kitcat-${name}-settings.json`, handle.exportJson())"><i class="ti ti-download me-1"></i>{{ t('Export') }}</button>
        <label class="btn wi-cat-file"><i class="ti ti-upload me-1"></i>{{ t('Choose file') }}<input type="file" accept="application/json,.json" class="wi-visually-hidden" @change="readFile" /></label>
      </div>
      <textarea v-model="importText" class="form-control" rows="3" :placeholder="t('Paste exported settings here')" spellcheck="false"></textarea>
      <div class="wi-actions">
        <button type="button" class="btn" :disabled="!importText.trim()" @click="doImport">{{ t('Import') }}</button>
      </div>
    </ZField>
    <p v-if="msg" class="wi-msg" :class="msg.type === 'success' ? 'is-success' : 'is-error'"><i :class="msg.type === 'success' ? 'ti ti-circle-check' : 'ti ti-alert-circle'"></i><span>{{ msg.text }}</span></p>
  </ZFold>
</template>

<style scoped>
.wi-cat-settings { margin-top: 1rem; }
.wi-cat-file { cursor: pointer; margin: 0; }
.wi-cat-auto { flex: 1 1 10rem; width: auto; min-width: 0; }
</style>
