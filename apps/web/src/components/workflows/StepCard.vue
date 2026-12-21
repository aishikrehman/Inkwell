<script setup lang="ts">
import { t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import { STEP_TYPES, type WfStep } from './shared';

const props = defineProps<{ step: WfStep; index: number; count: number }>();
const emit = defineEmits<{ up: []; down: []; remove: [] }>();
const meta = () => STEP_TYPES.find((x) => x.value === props.step.type)!;
</script>

<template>
  <li class="wi-wfs" :class="{ 'is-off': step.enabled === false }">
    <div class="wi-wfs-head">
      <span class="wi-wfs-n">{{ index + 1 }}</span>
      <i :class="`ti ti-${meta().icon}`" aria-hidden="true"></i>
      <strong class="wi-wfs-grow">{{ t(meta().label) }}</strong>
      <label class="form-check form-switch m-0" :title="t('On')"><input class="form-check-input" type="checkbox" :checked="step.enabled !== false" :aria-label="t('On')" @change="step.enabled = ($event.target as HTMLInputElement).checked ? undefined : false" /></label>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="index === 0" :aria-label="t('Move up')" @click="emit('up')"><i class="ti ti-arrow-up"></i></button>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="index === count - 1" :aria-label="t('Move down')" @click="emit('down')"><i class="ti ti-arrow-down"></i></button>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" @click="emit('remove')"><i class="ti ti-x"></i></button>
    </div>
    <div class="wi-wfs-body">
      <template v-if="step.type === 'replace'">
        <div class="wi-wfs-grid">
          <ZField :label="t('Find')"><input v-model="step.find" class="form-control form-control-sm wi-mono" /></ZField>
          <ZField :label="t('Replace with')"><input v-model="step.replace" class="form-control form-control-sm wi-mono" /></ZField>
        </div>
        <div class="wi-wfs-checks">
          <label class="form-check"><input v-model="step.regex" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Regular expression') }}</span></label>
          <label class="form-check"><input v-model="step.caseSensitive" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Match case') }}</span></label>
        </div>
      </template>
      <ZField v-else-if="step.type === 'append' || step.type === 'prepend'" :label="t('Text')" :help="t('{title} and {name} become the page title.')">
        <textarea v-model="step.text" class="form-control form-control-sm wi-mono" rows="2"></textarea>
      </ZField>
      <template v-else-if="step.type === 'move'">
        <div class="wi-wfs-grid">
          <ZField :label="t('New title')" :help="t('{title} full title, {name} without namespace, {base} without the part in brackets, {ns} namespace.')"><input v-model="step.to" class="form-control form-control-sm" /></ZField>
          <ZField :label="t('Reason')"><input v-model="step.reason" class="form-control form-control-sm" maxlength="300" /></ZField>
        </div>
        <div class="wi-wfs-checks">
          <label class="form-check"><input v-model="step.movetalk" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Move the talk page') }}</span></label>
          <label class="form-check"><input v-model="step.noredirect" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Leave no redirect') }}</span></label>
        </div>
      </template>
      <template v-else-if="step.type === 'wikidata'">
        <div class="wi-wfs-grid">
          <ZField :label="t('Set')">
            <select v-model="step.op" class="form-select form-select-sm">
              <option value="label">{{ t('Label') }}</option>
              <option value="description">{{ t('Description') }}</option>
              <option value="alias">{{ t('Alias') }}</option>
            </select>
          </ZField>
          <ZField :label="t('Language code')"><input v-model.trim="step.lang" class="form-control form-control-sm wi-mono" maxlength="20" /></ZField>
        </div>
        <ZField :label="t('Value')" :help="t('{title} and {name} become the page title. Existing values are replaced; an alias is added.')"><input v-model="step.value" class="form-control form-control-sm" maxlength="250" /></ZField>
      </template>
    </div>
  </li>
</template>

<style scoped>
.wi-wfs { border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem .6rem; min-width: 0; }
.wi-wfs.is-off { opacity: .6; }
.wi-wfs-head { display: flex; align-items: center; gap: .4rem; }
.wi-wfs-grow { flex: 1; min-width: 0; }
.wi-wfs-n { display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: var(--wm-soft, var(--z-bg-muted, #f1f3f5)); font-size: .75rem; font-weight: 600; }
.wi-wfs-body { margin-top: .4rem; display: flex; flex-direction: column; gap: .35rem; }
.wi-wfs-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .4rem; }
.wi-wfs-checks { display: flex; flex-wrap: wrap; gap: .25rem .75rem; }
</style>
