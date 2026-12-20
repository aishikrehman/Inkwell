<script setup lang="ts">
import { useRoute } from 'vue-router';
import { boot, loginHref } from '@/lib/api';
import { t } from '@/lib/i18n';
import DisplayMenu from './DisplayMenu.vue';
import UserMenu from './UserMenu.vue';
import SearchBox from './SearchBox.vue';
import { TOOLS, pathOf } from './nav';

const route = useRoute();
const tabs = [...TOOLS, { name: 'tools', path: pathOf('tools'), label: 'All tools', description: '', icon: 'apps' }];
</script>

<template>
  <header class="z-topbar d-print-none">
    <div class="container-xl z-topbar-inner">
      <router-link to="/" class="z-brand" aria-label="Wikimedia ToolKIT">
        <img class="wi-mark" src="/mark.svg" width="28" height="28" alt="">
        <span class="wi-brand-name">Wikimedia ToolKIT</span>
      </router-link>
      <SearchBox />
      <div class="z-topbar-end">
        <div class="dropdown">
          <button class="z-bell-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false" :aria-label="t('Display')" :title="t('Display')"><i class="ti ti-palette"></i></button>
          <div class="dropdown-menu dropdown-menu-end z-dpick-menu"><DisplayMenu /></div>
        </div>
        <div v-if="boot.user" class="dropdown">
          <button class="z-user-btn" type="button" data-bs-toggle="dropdown" aria-expanded="false" :aria-label="t('Personal tools')">
            <span class="avatar avatar-sm rounded-circle bg-primary-lt">{{ boot.user.username.slice(0, 1).toUpperCase() }}</span>
            <span class="d-none d-md-inline text-truncate">{{ boot.user.username }}</span>
            <i class="ti ti-chevron-down d-none d-md-inline"></i>
          </button>
          <div class="dropdown-menu dropdown-menu-end"><UserMenu /></div>
        </div>
        <a v-else :href="loginHref(route.fullPath)" class="btn btn-primary"><i class="ti ti-login-2 me-1"></i>{{ t('Log in') }}</a>
      </div>
    </div>
  </header>
  <div class="z-navbar d-print-none">
    <div class="container-xl">
      <nav class="wi-tabs" :aria-label="t('Tools')">
        <router-link v-for="x in tabs" :key="x.path" :to="x.path" :class="['z-navlink', route.path === x.path ? 'active' : '']" :aria-current="route.path === x.path ? 'page' : undefined">
          <i :class="`ti ti-${x.icon}`"></i><span>{{ t(x.label) }}</span>
        </router-link>
      </nav>
    </div>
  </div>
</template>
