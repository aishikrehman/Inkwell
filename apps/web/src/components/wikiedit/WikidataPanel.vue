<script setup lang="ts">
import { ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';

const props = defineProps<{ wiki: string; title: string; exists: boolean }>();

interface Item { qid: string | null; label: string | null; description: string | null; sitelinks: { site: string; title: string; url: string | null }[] }

const busy = ref(false);
const error = ref('');
const item = ref<Item | null>(null);

async function load() {
  if (!props.exists || !props.title) { item.value = null; return; }
  busy.value = true;
  error.value = '';
  try {
    item.value = await post<Item>('/api/wikiedit/item', { wiki: props.wiki, title: props.title });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}
watch(() => [props.wiki, props.title, props.exists], () => { item.value = null; });
</script>

<template>
  <div class="we-panel">
    <p v-if="!exists" class="wi-hint">{{ t('The page is not saved yet, so it has no Wikidata item.') }}</p>
    <template v-else>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="load"><i class="ti ti-database me-1"></i>{{ busy ? t('Loading…') : item ? t('Read again') : t('Show the item') }}</button>
      </div>
      <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
      <template v-if="item">
        <p v-if="!item.qid" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('This page is not connected to a Wikidata item.') }}</span></p>
        <template v-else>
          <p class="we-item">
            <a :href="`https://www.wikidata.org/wiki/${item.qid}`" target="_blank" rel="noopener"><strong>{{ item.qid }}</strong></a>
            <span v-if="item.label"> · {{ item.label }}</span>
            <span v-if="item.description" class="wi-hint d-block">{{ item.description }}</span>
          </p>
          <details class="we-details">
            <summary>{{ t('{n} sitelinks', { n: item.sitelinks.length }) }}</summary>
            <ul class="we-plain we-scroll">
              <li v-for="s in item.sitelinks" :key="s.site"><code class="we-code">{{ s.site }}</code> <a v-if="s.url" :href="s.url" target="_blank" rel="noopener">{{ s.title }}</a><span v-else>{{ s.title }}</span></li>
            </ul>
          </details>
        </template>
      </template>
    </template>
    <div class="wi-actions">
      <router-link to="/tool/sitelinks" class="btn btn-sm" target="_blank"><i class="ti ti-link me-1"></i>{{ t('Sitelink manager') }}</router-link>
      <router-link to="/tool/labels" class="btn btn-sm" target="_blank"><i class="ti ti-tag me-1"></i>{{ t('Labels') }}</router-link>
    </div>
  </div>
</template>
