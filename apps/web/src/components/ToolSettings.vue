<script setup lang="ts">
import { computed, ref } from 'vue';
import { errText, t } from '@/lib/i18n';
import type { SettingsControl } from '@/lib/settings';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';

const props = defineProps<{ ctl: SettingsControl; throttle?: boolean; confirm?: boolean }>();

const preset = ref<string | null>(null);
const newName = ref('');
const note = ref('');
const bad = ref('');
const file = ref<HTMLInputElement | null>(null);
const items = computed<{ value: string; label: string }[]>(() => props.ctl.presetNames.value.map((n) => ({ value: n, label: n })));

const throttle = computed({
  get: () => String(props.ctl.settings.throttle ?? 0),
  set: (v: string) => { props.ctl.settings.throttle = Math.max(0, Math.min(120, Number(v) || 0)); },
});
const confirmOver = computed({
  get: () => String(props.ctl.settings.confirmOver ?? 20),
  set: (v: string) => { props.ctl.settings.confirmOver = Math.max(1, Math.min(5000, Number(v) || 20)); },
});

function flash(text: string) {
  note.value = text;
  bad.value = '';
  setTimeout(() => { if (note.value === text) note.value = ''; }, 3000);
}
function pick(v: string | number | null) {
  if (typeof v !== 'string') return;
  preset.value = v;
  props.ctl.loadPreset(v);
  flash(t('Preset "{name}" loaded.', { name: v }));
}
function save() {
  const n = newName.value.trim();
  if (!n) return;
  props.ctl.savePreset(n);
  preset.value = n;
  newName.value = '';
  flash(t('Preset "{name}" saved.', { name: n }));
}
function remove() {
  if (!preset.value) return;
  props.ctl.deletePreset(preset.value);
  preset.value = null;
}
function reset() {
  props.ctl.reset();
  preset.value = null;
  flash(t('Settings reset to defaults.'));
}
async function imported(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  try {
    await props.ctl.importJson(f);
    flash(t('Settings imported.'));
  } catch (err) {
    bad.value = errText(err);
  } finally {
    (e.target as HTMLInputElement).value = '';
  }
}
</script>

<template>
  <ZFold class="wi-settings" icon="settings" :title="t('Settings')" :description="t('Presets, speed, reset, export and import')">
    <div class="wi-two">
      <ZField :label="t('Preset')">
        <div class="wi-row">
          <select class="form-select" :value="preset ?? ''" :disabled="!items.length" @change="pick(($event.target as HTMLSelectElement).value)">
            <option value="" disabled>{{ items.length ? t('Choose a preset') : t('No presets yet') }}</option>
            <option v-for="i in items" :key="i.value" :value="i.value">{{ i.label }}</option>
          </select>
          <button v-if="preset" type="button" class="btn btn-icon btn-ghost-danger" :aria-label="t('Delete preset')" :title="t('Delete preset')" @click="remove"><i class="ti ti-trash"></i></button>
        </div>
      </ZField>
      <ZField :label="t('Save current options as')">
        <div class="wi-row">
          <input v-model="newName" class="form-control" :placeholder="t('Preset name')" @keydown.enter="save" />
          <button type="button" class="btn" :disabled="!newName.trim()" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save preset') }}</button>
        </div>
      </ZField>
    </div>

    <div v-if="throttle || confirm" class="wi-two">
      <ZField v-if="throttle" :label="t('Wait between saves (seconds)')" :help="t('Slows the run down to go easy on the wiki.')">
        <input v-model="throttle" class="form-control" type="number" min="0" max="120" />
      </ZField>
      <ZField v-if="confirm" :label="t('Ask before saving automatically more than')" :help="t('pages in one run')">
        <input v-model="confirmOver" class="form-control" type="number" min="1" max="5000" />
      </ZField>
    </div>

    <slot />

    <div class="wi-actions">
      <button type="button" class="btn btn-ghost-secondary" @click="reset"><i class="ti ti-restore me-1"></i>{{ t('Reset to defaults') }}</button>
      <button type="button" class="btn btn-ghost-secondary" @click="ctl.exportJson()"><i class="ti ti-download me-1"></i>{{ t('Export settings') }}</button>
      <button type="button" class="btn btn-ghost-secondary" @click="file?.click()"><i class="ti ti-upload me-1"></i>{{ t('Import settings') }}</button>
      <input ref="file" type="file" accept="application/json,.json" class="wi-visually-hidden" @change="imported" />
    </div>
    <p v-if="note" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ note }}</span></p>
    <p v-if="bad" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ bad }}</span></p>
  </ZFold>
</template>
