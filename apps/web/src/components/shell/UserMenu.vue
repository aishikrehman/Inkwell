<script setup lang="ts">
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';
import { logout } from '@/lib/session';
import { pathOf } from './nav';
</script>

<template>
  <template v-if="boot.user">
    <span class="dropdown-header text-truncate">{{ boot.user.username }}</span>
    <router-link :to="pathOf('myedits')" class="dropdown-item"><i class="ti ti-history me-2"></i>{{ t('My edits') }}</router-link>
    <router-link :to="pathOf('preferences')" class="dropdown-item"><i class="ti ti-settings me-2"></i>{{ t('Preferences') }}</router-link>
    <div class="dropdown-divider"></div>
    <button type="button" class="dropdown-item" @click="logout"><i class="ti ti-logout me-2"></i>{{ t('Log out') }}</button>
  </template>
</template>
