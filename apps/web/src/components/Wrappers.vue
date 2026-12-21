<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { t } from '@/lib/i18n';
import { extraText, siteExtraList, targetWiki, userExtraList } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';

const names = ref<string[]>([]);
const loading = ref(false);
const failed = ref(false);

watch(targetWiki, async (w) => {
  names.value = [];
  failed.value = false;
  if (!w) return;
  loading.value = true;
  try {
    const r = await get<{ names: string[] }>(`/api/wrappers?wiki=${encodeURIComponent(w.dbname)}`);
    if (targetWiki.value?.dbname === w.dbname) names.value = r.names;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}, { immediate: true });
</script>

<template>
  <ZFold class="wi-wrappers" icon="template" :title="t('Red-link templates')" :description="t('{n} found automatically, {m} added by you', { n: names.length + siteExtraList.length, m: userExtraList.length })">
    <p class="wi-hint mb-2">{{ t('Templates that show a red link with a link to another language. Found automatically on the target wiki:') }}</p>
    <p v-if="!targetWiki" class="wi-hint">{{ t('Choose a target wiki first.') }}</p>
    <p v-else-if="loading" class="wi-hint">{{ t('Loading…') }}</p>
    <p v-else-if="failed" class="wi-hint wi-bad">{{ t('Could not load these templates.') }}</p>
    <p v-else-if="!names.length" class="wi-hint">{{ t('None found.') }}</p>
    <div v-else class="wi-chips">
      <span v-for="n in names" :key="n" class="badge bg-secondary-lt">{{ n }}</span>
    </div>
    <template v-if="siteExtraList.length">
      <p class="wi-hint mt-3 mb-2">{{ t('Set by the wiki in MediaWiki:{site}.json:') }}</p>
      <div class="wi-chips">
        <span v-for="n in siteExtraList" :key="n" class="badge bg-secondary-lt">{{ n }}</span>
      </div>
    </template>
    <ZField :disabled="!targetWiki" :label="t('Extra red-link templates')" :help="t('Template names, separated by commas or new lines')">
      <textarea v-model="extraText" class="form-control" rows="2" spellcheck="false"></textarea>
    </ZField>
  </ZFold>
</template>
