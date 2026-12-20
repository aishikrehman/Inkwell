<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { CATEGORIES, TOOLS as REGISTRY, colorOf } from '@/lib/tools';
import { boot, loginHref } from '@/lib/api';
import { t } from '@/lib/i18n';
import DisplayMenu from './DisplayMenu.vue';
import UserMenu from './UserMenu.vue';
import SearchBox from './SearchBox.vue';
import { TOOLS, pathOf } from './nav';

const route = useRoute();
const MAIN = ['linkfixer', 'importer', 'kitcat', 'wikiedit', 'batchedit'];
const tabs = computed(() => TOOLS.filter((x) => MAIN.includes(x.name) || route.path === x.path));
const allPath = pathOf('tools');
const colorFor = (name: string) => { const x = REGISTRY.find((r) => r.id === name); return x ? colorOf(x.category) : undefined; };
const open = ref(false);
const menu = ref<HTMLElement | null>(null);
const groups = computed(() => CATEGORIES.map((c) => ({ ...c, tools: TOOLS.filter((x) => REGISTRY.find((r) => r.id === x.name)?.category === c.id) })).filter((g) => g.tools.length));
watch(() => route.fullPath, () => { open.value = false; });
const onDoc = (e: MouseEvent) => { if (open.value && menu.value && !menu.value.contains(e.target as Node)) open.value = false; };
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') open.value = false; };
onMounted(() => { document.addEventListener('click', onDoc); document.addEventListener('keydown', onKey); });
onBeforeUnmount(() => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey); });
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
      <div ref="menu" class="wi-navrow">
        <button type="button" :class="['z-navlink wi-megabtn', open ? 'active' : '']" :aria-expanded="open" aria-haspopup="true" @click="open = !open">
          <i class="ti ti-layout-grid"></i><span>{{ t('Tools') }}</span><i :class="`ti ti-chevron-${open ? 'up' : 'down'} wi-megachev`"></i>
        </button>
        <nav class="wi-tabs" :aria-label="t('Tools')">
          <router-link v-for="x in tabs" :key="x.path" :to="x.path" :class="['z-navlink', route.path === x.path ? 'active' : '']" :aria-current="route.path === x.path ? 'page' : undefined" :title="t(x.label)">
            <i :class="`ti ti-${x.icon} wm-text`" :data-wm="colorFor(x.name)"></i><span>{{ t(x.short || x.label) }}</span>
          </router-link>
        </nav>
        <router-link :to="allPath" :class="['z-navlink wi-allbtn', route.path === allPath ? 'active' : '']" :aria-current="route.path === allPath ? 'page' : undefined">
          <i class="ti ti-apps"></i><span>{{ t('All tools') }}</span>
        </router-link>
        <div v-if="open" class="wi-mega card" role="menu">
          <div class="wi-mega-grid">
            <section v-for="g in groups" :key="g.id" class="wi-mega-group" :data-wm="g.color">
              <h3 class="wi-mega-h"><span class="wi-mega-dot"></span>{{ t(g.label) }}</h3>
              <router-link v-for="x in g.tools" :key="x.path" :to="x.path" class="wi-mega-item" role="menuitem">
                <span class="wi-mega-ico wm-tint"><i :class="`ti ti-${x.icon}`"></i></span>
                <span class="wi-mega-txt"><b>{{ t(x.label) }}</b><small>{{ t(x.description) }}</small></span>
              </router-link>
            </section>
          </div>
          <router-link to="/tools" class="wi-mega-all"><i class="ti ti-apps me-1"></i>{{ t('All tools') }}<i class="ti ti-chevron-right ms-auto"></i></router-link>
        </div>
      </div>
    </div>
  </div>
</template>
