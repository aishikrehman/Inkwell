<script setup lang="ts">
import { SITE_NAME } from '@wi/shared';
import { computed, onMounted, watchEffect } from 'vue';
import { useRoute } from 'vue-router';
import { boot, loginHref, loginNeeded } from '@/lib/api';
import { t } from '@/lib/i18n';
import { bootError, loadBoot } from '@/lib/session';
import { loadWikis } from '@/lib/wikis';
import WikiChooser from '@/components/WikiChooser.vue';
import TopBar from '@/components/shell/TopBar.vue';
import OfflineBanner from '@/components/OfflineBanner.vue';
import SiteFooter from '@/components/shell/SiteFooter.vue';

const route = useRoute();
const kind = computed(() => route.meta.kind || 'special');
const bare = computed(() => route.meta.bare === true);
const heading = computed(() => t(route.meta.title || SITE_NAME));

watchEffect(() => {
  document.title = kind.value === 'main' ? SITE_NAME : `${heading.value} - ${SITE_NAME}`;
});

onMounted(() => {
  void loadBoot();
  void loadWikis();
});
</script>

<template>
  <OfflineBanner />
  <main v-if="bare" id="content" class="wi-bare">
    <router-view />
  </main>
  <template v-else>
  <a href="#content" class="visually-hidden-focusable skip-link">{{ t('Jump to content') }}</a>
  <TopBar />
  <main id="content" class="z-main">
    <div v-if="bootError || (loginNeeded && !boot.user)" class="container-xl pt-3">
      <div v-if="bootError" class="alert alert-danger wi-alert-row" role="alert">
        <i class="ti ti-cloud-off"></i><span>{{ t('Could not reach the server.') }}</span>
        <button type="button" class="btn btn-sm ms-auto" @click="loadBoot(); loadWikis()"><i class="ti ti-refresh me-1"></i>{{ t('Try again') }}</button>
      </div>
      <div v-if="loginNeeded && !boot.user" class="alert alert-warning wi-alert-row" role="alert">
        <i class="ti ti-alert-triangle"></i><span>{{ t('Your session has ended. Log in again to save.') }}</span>
        <a class="btn btn-sm btn-primary ms-auto" :href="loginHref(route.fullPath)"><i class="ti ti-login-2 me-1"></i>{{ t('Log in') }}</a>
      </div>
    </div>
    <div :class="kind === 'main' ? '' : 'page-body'">
      <div :class="kind === 'main' ? '' : 'container-xl'">
      <div v-if="kind !== 'main'" :class="route.meta.head === false ? 'visually-hidden' : 'wi-page-head'">
        <h1 class="page-title m-0">{{ heading }}</h1>
      </div>
      <WikiChooser v-if="kind === 'tool' && route.meta.chooser !== false" />
      <router-view v-slot="{ Component }">
        <keep-alive>
          <component :is="Component" />
        </keep-alive>
      </router-view>
      </div>
    </div>
  </main>
  <SiteFooter />
  </template>
</template>
