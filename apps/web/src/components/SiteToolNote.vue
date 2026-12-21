<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { t } from '@/lib/i18n';
import { siteConfigInfo } from '@/lib/siteconfig';
import { toolByPath } from '@/lib/tools';
import { pageUrl, targetWiki } from '@/lib/wikis';

const route = useRoute();
const tool = computed(() => toolByPath(route.path));
const info = computed(() => siteConfigInfo(targetWiki.value?.dbname));
const off = computed(() => !!tool.value && !!info.value?.config.disabledTools.includes(tool.value.id.toLowerCase()));
</script>

<template>
  <div v-if="off && targetWiki && info" class="alert alert-warning wi-alert-row" role="status">
    <i class="ti ti-hand-stop"></i>
    <span>
      {{ t('{tool} is turned off on {wiki} by the wiki’s own settings.', { tool: t(tool!.name), wiki: targetWiki.dbname }) }}
      <a :href="pageUrl(targetWiki, info.page)" target="_blank" rel="noopener">{{ info.page }}</a>
    </span>
  </div>
</template>
