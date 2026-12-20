<script setup lang="ts">
import { t } from '@/lib/i18n';
import { TOOLS, WIKI_PAGES, type NavPage } from '@/components/shell/nav';

const pick = (names: string[]): NavPage[] => WIKI_PAGES.filter((p) => names.includes(p.name));
const groups = [
  { heading: 'Tools', icon: 'tools', items: [...TOOLS, ...pick(['tools'])] },
  { heading: 'Your account', icon: 'user', items: pick(['myedits', 'preferences']) },
  { heading: 'Help', icon: 'help-circle', items: pick(['help', 'main']) },
];
</script>

<template>
  <div class="row row-cards">
    <div v-for="g in groups" :key="g.heading" class="col-md-6 col-xl-4">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title"><i :class="`ti ti-${g.icon} me-2`"></i>{{ t(g.heading) }}</h3></div>
        <div class="list-group list-group-flush">
          <router-link v-for="x in g.items" :key="x.path" :to="x.path" class="list-group-item list-group-item-action d-flex align-items-center gap-3">
            <i :class="`ti ti-${x.icon} text-secondary`"></i>
            <span class="d-flex flex-column min-w-0">
              <span>{{ t(x.label) }}</span>
              <small class="text-secondary">{{ t(x.description) }}</small>
            </span>
          </router-link>
        </div>
      </div>
    </div>
  </div>
</template>
