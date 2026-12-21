<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { target } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import FileUsage from '@/pages/tools/FileUsage.vue';
import AccessNote from './AccessNote.vue';
import MdStatus from './MdStatus.vue';
import { useTargetAccess } from './shared';

interface NameStatus { name: string; exists: boolean; shared: boolean; url: string | null }
interface Check { from: NameStatus; to: NameStatus; sameExt: boolean; problems: string[] }

const props = defineProps<{ from?: string; to?: string }>();
const fromName = ref('');
const toName = ref('');
const reason = ref('');
const redirect = ref(true);
const checked = ref<Check | null>(null);
const moved = ref<{ from: string; to: string } | null>(null);
const usage = ref<{ from: string; to: string }>({ from: '', to: '' });
const error = ref('');
const busy = ref('');
const { state: access } = useTargetAccess(target, () => !!boot.user);

watch(() => [props.from, props.to], ([a, b]) => { if (a) fromName.value = a; if (b) toName.value = b; if (a || b) usage.value = { from: a || '', to: b || '' }; }, { immediate: true });
watch([fromName, toName, target], () => { checked.value = null; moved.value = null; });

const PROBLEM: Record<string, string> = {
  missing: 'The file was not found on this wiki.',
  shared: 'The file is on Commons; open Commons to rename it.',
  'target-exists': 'A file with the new name already exists.',
  'target-shared': 'A Commons file already has the new name.',
  extension: 'The new name must keep the file type.',
  same: 'The new name is the same.',
};
const canMove = computed(() => !!access.value.access?.can.movefile && !access.value.access.blocked);

async function check() {
  if (!target.value || !fromName.value.trim() || !toName.value.trim() || busy.value) return;
  busy.value = 'check';
  error.value = '';
  try {
    checked.value = await post<Check>('/api/media/move/check', { wiki: target.value, from: fromName.value, to: toName.value });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function move() {
  if (!checked.value || checked.value.problems.length || busy.value) return;
  busy.value = 'move';
  error.value = '';
  try {
    const r = await post<{ from: string; to: string; redirect: boolean }>('/api/media/move', { wiki: target.value, from: checked.value.from.name, to: checked.value.to.name, reason: reason.value, redirect: redirect.value });
    moved.value = r;
    usage.value = { from: checked.value.from.name, to: checked.value.to.name };
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <div class="wi-col">
    <div class="row g-3">
      <div class="col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-pencil me-2"></i>{{ t('Rename a file') }}</h3></div>
          <div class="card-body">
            <form @submit.prevent="check">
              <ZField :label="t('Current name')" for-id="mdr-from"><input id="mdr-from" v-model="fromName" class="form-control" placeholder="File:…" autocomplete="off" /></ZField>
              <ZField :label="t('New name')" for-id="mdr-to"><input id="mdr-to" v-model="toName" class="form-control" autocomplete="off" /></ZField>
              <ZField :label="t('Reason')" for-id="mdr-why"><input id="mdr-why" v-model="reason" class="form-control" autocomplete="off" /></ZField>
              <label class="form-check"><input v-model="redirect" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Leave a redirect') }}</span></label>
              <div class="wi-actions"><button type="submit" class="btn" :class="checked ? 'btn-outline-primary' : 'btn-primary'" :disabled="!target || !fromName.trim() || !toName.trim() || !!busy"><i class="ti ti-checks me-1"></i>{{ busy === 'check' ? t('Checking…') : t('Check') }}</button></div>
            </form>
          </div>
        </div>
      </div>
      <div class="col-xl-7 wi-col">
        <AccessNote :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.movefile" :error="access.error" />
        <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="checked" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-arrow-right me-2"></i>{{ t('Review') }}</h3></div>
          <div class="card-body">
            <div class="md-move">
              <div><span class="wi-hint">{{ t('Current name') }}</span><a :href="checked.from.url || '#'" target="_blank" rel="noopener" class="md-fname">{{ checked.from.name }}</a></div>
              <i class="ti ti-arrow-right" aria-hidden="true"></i>
              <div><span class="wi-hint">{{ t('New name') }}</span><span class="md-fname">{{ checked.to.name }}</span></div>
            </div>
            <ul v-if="checked.problems.length" class="list-unstyled mt-3 mb-0">
              <li v-for="p in checked.problems" :key="p" class="mb-1"><MdStatus kind="bad" :text="t(PROBLEM[p] || p)" /></li>
            </ul>
            <p v-else-if="!moved" class="mt-3 mb-0"><MdStatus kind="ok" :text="t('Ready to rename')" /></p>
            <div class="wi-actions">
              <MdStatus v-if="moved" kind="ok" :text="t('Renamed')" />
              <button v-else type="button" class="btn btn-primary" :disabled="!!checked.problems.length || !canMove || !!busy" @click="move"><i class="ti ti-file-pencil me-1"></i>{{ busy === 'move' ? t('Renaming…') : t('Rename') }}</button>
            </div>
            <p v-if="moved" class="wi-hint">{{ t('Now replace the old name on the pages below.') }}</p>
          </div>
        </div>
      </div>
    </div>
    <div class="md-sub"><i class="ti ti-replace me-2" aria-hidden="true"></i>{{ t('Replace file usage') }}</div>
    <FileUsage :from="usage.from" :to="usage.to" />
  </div>
</template>

<style scoped>
.md-move { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
.md-move > div { display: flex; flex-direction: column; min-width: 0; }
.md-move > .ti { color: var(--z-brand); font-size: 1.25rem; }
.md-fname { font-weight: 600; overflow-wrap: anywhere; }
.md-sub { display: flex; align-items: center; font-weight: 600; font-size: 1.05rem; margin-top: .5rem; }
.md-sub .ti { color: var(--z-brand); }
</style>
