import { computed, ref, watch } from 'vue';
import type { WikiRef } from '@wi/shared';
import { get } from './api';
import { readStore, writeStore } from './store';
import { mergeNames, siteConfigOf } from './siteconfig';

export const wikis = ref<WikiRef[]>([]);
export const wikisError = ref('');
export const wikisLoading = ref(false);

export const target = ref(readStore<string>('wi-target', ''));
export const source = ref(readStore<string>('wi-source', ''));

watch(target, (v) => writeStore('wi-target', v.trim()));
watch(source, (v) => writeStore('wi-source', v.trim()));

const byName = (name: string) => wikis.value.find((w) => w.dbname === name.trim()) || null;
export const targetWiki = computed(() => byName(target.value));
export const sourceWiki = computed(() => byName(source.value));
export const wikiByName = byName;

export const extraText = ref('');
watch(targetWiki, (w) => { extraText.value = w ? readStore<string>(`wi-extra:${w.dbname}`, '') : ''; }, { immediate: true });
watch(extraText, (v) => { if (targetWiki.value) writeStore(`wi-extra:${targetWiki.value.dbname}`, v); });
export const userExtraList = computed(() => [...new Set(extraText.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))]);
export const siteExtraList = computed(() => siteConfigOf(targetWiki.value?.dbname)?.redlinkTemplates || []);
export const extraList = computed(() => mergeNames(siteExtraList.value, userExtraList.value));

const WIKIS_CACHE = 'wi-wikis-v1';

export async function loadWikis(): Promise<void> {
  wikisError.value = '';
  try {
    const c = JSON.parse(localStorage.getItem(WIKIS_CACHE) || 'null') as { at: number; wikis: WikiRef[] } | null;
    if (c?.wikis?.length) {
      wikis.value = c.wikis;
      if (Date.now() - c.at < 86_400_000) return;
    }
  } catch {}
  wikisLoading.value = !wikis.value.length;
  try {
    wikis.value = (await get<{ wikis: WikiRef[] }>('/api/wikis')).wikis;
    try { localStorage.setItem(WIKIS_CACHE, JSON.stringify({ at: Date.now(), wikis: wikis.value })); } catch {}
  } catch (e) {
    wikisError.value = e instanceof Error ? e.message : String(e);
  } finally {
    wikisLoading.value = false;
  }
}

export function pageUrl(wiki: WikiRef, title: string): string {
  return `${wiki.url}/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/')}`;
}

export function diffUrl(wiki: WikiRef, revid: number): string {
  return `${wiki.url}/w/index.php?diff=${revid}`;
}
