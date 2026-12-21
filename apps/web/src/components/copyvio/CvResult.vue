<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import type { CvResultData, CvSource } from './types';


const props = defineProps<{ result: CvResultData; compact?: boolean }>();
const emit = defineEmits<{ compare: [url: string] }>();

const VERDICT: Record<CvSource['verdict'], [string, string, string]> = {
  suspected: ['bg-red-lt', 'alert-octagon', 'Violation suspected'],
  possible: ['bg-yellow-lt', 'alert-triangle', 'Violation possible'],
  none: ['bg-green-lt', 'circle-check', 'Violation unlikely'],
};
const pct = (c: number) => `${Math.round(c * 100)}%`;
const best = computed(() => props.result.best);
const overlap = computed(() => (props.result.total ? Math.round((props.result.matched / props.result.total) * 100) : 0));
const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };
</script>

<template>
  <div class="wi-cv">
    <div class="wi-cv-top">
      <span v-if="best" class="badge wi-cv-verdict" :class="VERDICT[best.verdict][0]"><i :class="`ti ti-${VERDICT[best.verdict][1]} me-1`"></i>{{ t(VERDICT[best.verdict][2]) }} · {{ pct(best.confidence) }}</span>
      <span v-else class="badge bg-green-lt wi-cv-verdict"><i class="ti ti-circle-check me-1"></i>{{ t('No matching source found') }}</span>
      <span v-if="result.total" class="text-secondary small">{{ t('{p}% of the text matches', { p: overlap }) }}</span>
      <span v-if="result.time !== null" class="text-secondary small">{{ result.cached ? t('From cache') : t('{s} s', { s: result.time.toFixed(1) }) }}</span>
      <a class="small ms-auto" :href="result.checkUrl" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('Open in the detector') }}</a>
    </div>

    <div v-if="result.sources.length" class="table-responsive wi-cv-sources">
      <table class="table card-table table-vcenter">
        <thead><tr><th>{{ t('Source') }}</th><th class="w-1">{{ t('Match') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-for="s in result.sources" :key="s.url">
            <td class="wi-cv-url">
              <a :href="s.url" target="_blank" rel="noopener nofollow">{{ host(s.url) }}</a>
              <div class="small text-secondary wi-cv-path">{{ s.url }}</div>
              <span v-if="s.excluded" class="badge bg-secondary-lt">{{ t('Excluded') }}</span>
              <span v-else-if="s.skipped" class="badge bg-secondary-lt">{{ t('Skipped') }}</span>
            </td>
            <td><span class="badge" :class="VERDICT[s.verdict][0]"><i :class="`ti ti-${VERDICT[s.verdict][1]} me-1`"></i>{{ pct(s.confidence) }}</span></td>
            <td><button type="button" class="btn btn-sm" @click="emit('compare', s.url)"><i class="ti ti-arrows-diff me-1"></i>{{ t('Compare') }}</button></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="!compact && (result.article.length || result.source.length)" class="wi-cv-sides">
      <section>
        <h4 class="wi-cv-h"><i class="ti ti-file-text me-1"></i>{{ t('Page text') }}</h4>
        <div class="wi-cv-text"><template v-for="(s, i) in result.article" :key="i"><mark v-if="s.hl">{{ s.t }}</mark><template v-else>{{ s.t }}</template></template></div>
      </section>
      <section>
        <h4 class="wi-cv-h"><i class="ti ti-world me-1"></i>{{ best ? host(best.url) : t('Source') }}</h4>
        <div class="wi-cv-text"><template v-for="(s, i) in result.source" :key="i"><mark v-if="s.hl">{{ s.t }}</mark><template v-else>{{ s.t }}</template></template></div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.wi-cv-top { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; margin-bottom: 1rem; }
.wi-cv-verdict { font-size: .875rem; padding: .375rem .625rem; }
.wi-cv-sources { max-height: 22rem; overflow: auto; margin-bottom: 1rem; }
.wi-cv-url { overflow-wrap: anywhere; min-width: 10rem; }
.wi-cv-path { max-width: 32rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-cv-sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr)); gap: 1rem; }
.wi-cv-h { font-size: .9375rem; margin: 0 0 .5rem; overflow-wrap: anywhere; }
.wi-cv-text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 32rem; overflow: auto; padding: .75rem; border: 1px solid var(--z-border); border-radius: .5rem; font-size: .875rem; line-height: 1.6; }
.wi-cv-text mark { background: var(--z-amber-soft); color: inherit; padding: 0 .1em; border-radius: .2em; box-shadow: inset 0 -2px 0 var(--z-amber); }
</style>
