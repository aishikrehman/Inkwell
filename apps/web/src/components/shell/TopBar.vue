<script setup lang="ts">
import { SITE_NAME } from '@wi/shared';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { TOOLS as REGISTRY, colorOf } from '@/lib/tools';
import { boot, loginHref } from '@/lib/api';
import { t } from '@/lib/i18n';
import DisplayMenu from './DisplayMenu.vue';
import UserMenu from './UserMenu.vue';
import SearchBox from './SearchBox.vue';
import CommandPalette from './CommandPalette.vue';
import { TOOLS, pathOf } from './nav';

const route = useRoute();
const MAIN = ['linkfixer', 'importer', 'kitcat', 'wikiedit', 'batchedit'];
const tabs = computed(() => TOOLS.filter((x) => MAIN.includes(x.name) || route.path === x.path));
const allPath = pathOf('tools');
const colorFor = (name: string) => { const x = REGISTRY.find((r) => r.id === name); return x ? colorOf(x.category) : undefined; };
</script>

<template>
  <header class="z-topbar d-print-none">
    <div class="container-xl z-topbar-inner">
      <router-link to="/" class="z-brand" :aria-label="SITE_NAME">
        <img class="wi-mark" src="/mark.svg" width="28" height="28" alt="">
        <span class="wi-brand-name">{{ SITE_NAME }}</span>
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
      <div class="wi-navrow">
        <router-link :to="allPath" :class="['z-navlink wi-allbtn', route.path === allPath ? 'active' : '']" :aria-current="route.path === allPath ? 'page' : undefined">
          <i class="ti ti-apps"></i><span>{{ t('All tools') }}</span>
        </router-link>
        <span class="wi-navsep" aria-hidden="true"></span>
        <nav class="wi-tabs" :aria-label="t('Tools')">
          <router-link v-for="x in tabs" :key="x.path" :to="x.path" :class="['z-navlink', route.path === x.path ? 'active' : '']" :aria-current="route.path === x.path ? 'page' : undefined" :title="t(x.label)">
            <i :class="`ti ti-${x.icon} wm-text`" :data-wm="colorFor(x.name)"></i><span>{{ t(x.short || x.label) }}</span>
          </router-link>
        </nav>
      </div>
    </div>
  </div>
  <CommandPalette />
</template>
