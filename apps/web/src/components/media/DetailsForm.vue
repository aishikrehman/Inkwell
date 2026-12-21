<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import { LICENSE_TEXT, keepDetails, type Details, type WikiMedia } from './shared';

const props = defineProps<{ d: Details; wm: WikiMedia | null; licenseMap: Record<string, string>; infoTemplate: string; uid: string }>();
const emit = defineEmits<{ 'update:infoTemplate': [v: string] }>();

const rows = computed(() => (props.wm?.licenses || []).filter((l) => props.d.own || !l.self));
const chosen = computed(() => props.wm?.licenses.find((l) => l.key === props.d.license) || null);
const needsMap = computed(() => !!props.wm && !props.wm.commons && !!chosen.value && !chosen.value.local);
const pick = (key: string) => { props.d.license = key; keepDetails(props.d); };
const setMap = (v: string) => { const k = props.d.license; if (v.trim()) props.licenseMap[k] = v.trim(); else delete props.licenseMap[k]; };
</script>

<template>
  <div class="md-details">
    <ZField :label="t('Description')" :for-id="`${uid}-desc`" :help="wm?.commons ? t('Say what the file shows, where and when. Required on Commons.') : t('Say what the file shows.')">
      <textarea :id="`${uid}-desc`" v-model="d.description" class="form-control" rows="3"></textarea>
    </ZField>
    <div class="wi-two">
      <ZField :label="t('Language')" :for-id="`${uid}-lang`" :help="t('Language code of the description.')">
        <input :id="`${uid}-lang`" v-model="d.descLang" class="form-control" :placeholder="wm?.commons ? 'en' : wm?.lang || ''" autocomplete="off" />
      </ZField>
      <ZField :label="t('Date')" :for-id="`${uid}-date`" :help="t('When the file was made. Empty means today.')">
        <input :id="`${uid}-date`" v-model="d.date" class="form-control" placeholder="YYYY-MM-DD" autocomplete="off" />
      </ZField>
    </div>
    <ZField :label="t('Who made it?')">
      <div class="btn-group w-100" role="group">
        <button type="button" class="btn" :class="d.own ? 'btn-primary' : 'btn-outline-secondary'" :aria-pressed="d.own" @click="d.own = true"><i class="ti ti-user me-1"></i>{{ t('My own work') }}</button>
        <button type="button" class="btn" :class="!d.own ? 'btn-primary' : 'btn-outline-secondary'" :aria-pressed="!d.own" @click="d.own = false"><i class="ti ti-users me-1"></i>{{ t('Someone else') }}</button>
      </div>
    </ZField>
    <div v-if="!d.own" class="wi-two">
      <ZField :label="t('Source')" :for-id="`${uid}-src`" :help="t('Where the file comes from, such as a link.')">
        <input :id="`${uid}-src`" v-model="d.source" class="form-control" autocomplete="off" />
      </ZField>
      <ZField :label="t('Author')" :for-id="`${uid}-author`">
        <input :id="`${uid}-author`" v-model="d.author" class="form-control" autocomplete="off" />
      </ZField>
    </div>
    <ZField :label="t('License')" :help="t('Only free licenses can be used.')">
      <div class="md-lics" role="radiogroup">
        <button v-for="l in rows" :key="l.key" type="button" class="md-lic" :class="{ 'is-on': d.license === l.key }" role="radio" :aria-checked="d.license === l.key" @click="pick(l.key)">
          <i :class="`ti ti-${LICENSE_TEXT[l.key]?.icon || 'license'}`" aria-hidden="true"></i>
          <span class="md-lic-text"><b>{{ t(LICENSE_TEXT[l.key]?.label || l.commons) }}</b><small>{{ t(LICENSE_TEXT[l.key]?.help || '') }}</small></span>
          <i v-if="d.license === l.key" class="ti ti-check md-lic-tick" aria-hidden="true"></i>
        </button>
      </div>
    </ZField>
    <ZField v-if="needsMap" :label="t('Local license template')" :for-id="`${uid}-map`" :help="t('This wiki has no copy of this license template linked on Wikidata. Give the name of the local one.')">
      <input :id="`${uid}-map`" :value="licenseMap[d.license] || ''" class="form-control" :placeholder="chosen?.commons" autocomplete="off" @change="setMap(($event.target as HTMLInputElement).value)" />
    </ZField>
    <ZField :label="t('Categories')" :for-id="`${uid}-cats`" :help="t('One per line, without the prefix.')">
      <textarea :id="`${uid}-cats`" v-model="d.categories" class="form-control" rows="2"></textarea>
    </ZField>
    <ZField v-if="wm && !wm.commons" :label="t('Information template')" :for-id="`${uid}-info`" :help="t('The local template for file descriptions. Empty uses the one linked on Wikidata.')">
      <input :id="`${uid}-info`" :value="infoTemplate" class="form-control" :placeholder="wm.information || ''" autocomplete="off" @change="emit('update:infoTemplate', ($event.target as HTMLInputElement).value)" />
    </ZField>
    <label v-if="wm?.commons" class="form-check"><input v-model="d.caption" class="form-check-input" type="checkbox" @change="keepDetails(d)" /><span class="form-check-label">{{ t('Use the description as the caption') }}</span></label>
  </div>
</template>

<style scoped>
.md-lics { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .5rem; }
.md-lic { all: unset; box-sizing: border-box; display: flex; align-items: flex-start; gap: .6rem; padding: .65rem .75rem; min-height: 44px; border: 1px solid var(--z-border); border-radius: .6rem; cursor: pointer; background: var(--z-surface); }
.md-lic:hover { background: var(--z-hover); }
.md-lic:focus-visible { outline: 2px solid var(--z-brand); outline-offset: 2px; }
.md-lic.is-on { border-color: var(--z-brand); background: color-mix(in srgb, var(--z-brand) 8%, var(--z-surface)); }
.md-lic > .ti { font-size: 1.25rem; color: var(--z-brand); flex: none; line-height: 1.4; }
.md-lic-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.4; }
.md-lic-text small { color: var(--z-fg-muted); font-size: .8125rem; }
.md-lic-tick { margin-inline-start: auto; }
</style>
