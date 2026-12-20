<script setup lang="ts">
import { LANGUAGES } from '@wi/shared';
import { lang, switchLang, t } from '@/lib/i18n';
import { theme, wide, type Theme } from './theme';

const modes: [Theme, string, string][] = [
  ['auto', 'Automatic', 'device-desktop'],
  ['light', 'Light', 'sun'],
  ['dark', 'Dark', 'moon'],
];
</script>

<template>
  <div class="z-dpick">
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-language"></i>{{ t('Language') }}</span>
      <select class="form-select form-select-sm z-dpick-lang" :aria-label="t('Language')" :value="lang" @change="switchLang(($event.target as HTMLSelectElement).value)">
        <option v-for="l in LANGUAGES" :key="l.code" :value="l.code" :lang="l.code">{{ l.native }}</option>
      </select>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-sun-moon"></i>{{ t('Mode') }}</span>
      <div class="z-dpick-seg" role="group" :aria-label="t('Mode')">
        <a v-for="[key, label, ic] in modes" :key="key" href="#" :class="theme === key ? 'active' : ''" :aria-pressed="theme === key" :title="t(label)" :aria-label="t(label)" @click.prevent="theme = key"><i :class="`ti ti-${ic}`"></i></a>
      </div>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-arrows-horizontal"></i>{{ t('Width') }}</span>
      <div class="z-dpick-seg" role="group" :aria-label="t('Width')">
        <a href="#" :class="!wide ? 'active' : ''" :aria-pressed="!wide" :title="t('Standard')" :aria-label="t('Standard')" @click.prevent="wide = false"><i class="ti ti-layout-distribute-vertical"></i></a>
        <a href="#" :class="wide ? 'active' : ''" :aria-pressed="wide" :title="t('Wide')" :aria-label="t('Wide')" @click.prevent="wide = true"><i class="ti ti-arrows-horizontal"></i></a>
      </div>
    </div>
    <router-link class="z-dpick-more" to="/wiki/Special:Preferences"><i class="ti ti-settings"></i>{{ t('Preferences') }}<i class="ti ti-chevron-right ms-auto"></i></router-link>
  </div>
</template>
