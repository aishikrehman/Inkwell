<script setup lang="ts">
import { boot, loginHref } from '@/lib/api';
import { t } from '@/lib/i18n';
import { TOOLS, colorOf, statusInfo } from '@/lib/tools';
import './home.css';

const tools = TOOLS.filter((x) => x.category !== 'lists');
</script>

<template>
  <section class="wi-hero">
    <div class="container-xl">
      <h1 class="wi-hero-title">{{ t('Tools for every Wikimedia wiki') }}</h1>
      <p class="wi-hero-sub">{{ t('Fix links, import pages and manage categories, matched through Wikidata.') }}</p>
      <div class="btn-list">
        <router-link to="/tools" class="btn btn-primary"><i class="ti ti-apps me-1"></i>{{ t('All tools') }}</router-link>
        <a v-if="!boot.user" :href="loginHref('/')" class="btn"><i class="ti ti-login-2 me-1"></i>{{ t('Log in') }}</a>
      </div>
    </div>
  </section>

  <section class="wi-home-tools">
    <div class="container-xl">
      <div class="wi-app-grid">
        <router-link v-for="x in tools" :key="x.id" :to="x.path" class="wi-app">
          <span class="wi-app-ico wm-tint" :data-wm="colorOf(x.category)"><i :class="`ti ti-${x.icon}`"></i></span>
          <span class="wi-app-text">
            <span class="wi-app-name">{{ t(x.name) }}</span>
            <span class="wi-app-short">{{ t(x.short) }}</span>
          </span>
          <span v-if="x.status !== 'stable'" :class="`badge bg-${statusInfo(x.status).color}-lt wi-app-badge`">{{ t(statusInfo(x.status).label) }}</span>
        </router-link>
      </div>
    </div>
  </section>
</template>
