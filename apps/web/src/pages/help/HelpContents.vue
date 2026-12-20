<script setup lang="ts">
import { t } from '@/lib/i18n';
import { TOOLS } from '@/components/shell/nav';

const help: Record<string, string[]> = {
  linkfixer: [
    'Choose the target wiki and the source wiki, then add page titles or get them automatically.',
    'Links, categories and templates that are missing or redirects on the target wiki are matched to local pages through Wikidata.',
    'Every change is shown before saving.',
  ],
  importer: [
    'Copies pages from the source wiki to the target wiki, with optional MinT or Google translation of templates.',
    'Links are changed to local pages and the Wikidata sitelink is added.',
  ],
  kitcat: ['Adds, removes, moves and syncs categories on many pages at once.'],
};
const shortcuts = [
  ['Alt+Shift+S', 'Save'],
  ['Alt+Shift+P', 'Preview'],
  ['Alt+Shift+D', 'Show changes'],
  ['Alt+Shift+K', 'Skip'],
];
</script>

<template>
  <div class="row row-cards">
    <div v-for="x in TOOLS" :key="x.name" class="col-md-6 col-xl-4">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title"><i :class="`ti ti-${x.icon} me-2`"></i>{{ t(x.label) }}</h3></div>
        <div class="card-body d-flex flex-column">
          <ul class="ps-3 mb-3">
            <li v-for="line in help[x.name]" :key="line">{{ t(line) }}</li>
          </ul>
          <router-link :to="x.path" class="btn btn-sm mt-auto align-self-start">{{ t('Open {tool}', { tool: t(x.label) }) }}<i class="ti ti-arrow-right ms-1"></i></router-link>
        </div>
      </div>
    </div>
    <div class="col-md-6 col-xl-4">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-keyboard me-2"></i>{{ t('Keyboard shortcuts') }}</h3></div>
        <table class="table table-vcenter card-table">
          <tbody>
            <tr v-for="s in shortcuts" :key="s[0]"><td><kbd>{{ s[0] }}</kbd></td><td>{{ t(s[1]) }}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
