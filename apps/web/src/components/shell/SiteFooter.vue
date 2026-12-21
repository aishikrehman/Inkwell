<script setup lang="ts">
import { SITE_NAME } from '@wi/shared';
import { t } from '@/lib/i18n';
import { pathOf } from './nav';

const year = new Date().getFullYear();
</script>

<template>
  <footer class="gh-footer z-ft d-print-none">
    <div class="container-xl">
      <div class="z-ft-top">
        <div class="z-ft-id">
          <router-link to="/" class="z-ft-brand"><img class="wi-mark" src="/mark.svg" width="22" height="22" alt="">{{ SITE_NAME }}</router-link>
        </div>
        <nav class="z-ft-links" :aria-label="t('Footer')">
          <router-link :to="pathOf('tools')"><i class="ti ti-apps"></i>{{ t('All tools') }}</router-link>
          <router-link :to="pathOf('help')"><i class="ti ti-help-circle"></i>{{ t('Help') }}</router-link>
          <router-link :to="pathOf('specialpages')"><i class="ti ti-list-details"></i>{{ t('Special pages') }}</router-link>
          <a href="https://foundation.wikimedia.org/wiki/Policy:Privacy_policy" rel="noopener"><i class="ti ti-shield-lock"></i>{{ t('Wikimedia privacy policy') }}</a>
        </nav>
      </div>
      <div class="z-ft-bottom">
        <span class="z-credit">{{ t('Edits are saved with your own account and follow the rules of the wiki you edit.') }}</span>
        <span class="z-ft-copy">© {{ year }} {{ SITE_NAME }} · MIT</span>
      </div>
    </div>
  </footer>
</template>
