<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { lang, t } from '@/lib/i18n';
import { PROJECTS, TOOLS, categoryLabel, colorOf, statusInfo, type Tool } from '@/lib/tools';
import { compact, pinned, togglePin, toolStats } from '@/lib/toolprefs';
import { toast } from '@/components/z/toast';

const props = defineProps<{ tool: Tool | null }>();
const emit = defineEmits<{ close: []; open: [id: string] }>();
const router = useRouter();
const dlg = ref<HTMLDialogElement | null>(null);

watch(() => props.tool, async (v) => {
  await nextTick();
  const d = dlg.value;
  if (!d) return;
  if (v && !d.open) d.showModal();
  else if (!v && d.open) d.close();
  d.scrollTop = 0;
});

const stats = computed(() => (props.tool ? toolStats.value[props.tool.id] : undefined));
const similar = computed(() => (props.tool ? TOOLS.filter((x) => x.category === props.tool!.category && x.id !== props.tool!.id) : []));
const projects = computed(() => (props.tool ? (props.tool.projects.includes('any') ? [t('Any wiki')] : props.tool.projects.map((p) => t(PROJECTS.find((x) => x.id === p)?.label || p))) : []));
const added = computed(() => (props.tool ? new Date(props.tool.added).toLocaleDateString(lang.value, { year: 'numeric', month: 'long', day: 'numeric' }) : ''));
const num = (n: number) => compact(n, lang.value);

function go(path: string) {
  emit('close');
  router.push(path);
}

async function share() {
  if (!props.tool) return;
  const url = new URL(`/tools?tool=${props.tool.id}`, location.origin).toString();
  try {
    await navigator.clipboard.writeText(url);
    toast('success', t('Link copied.'));
  } catch {
    toast('info', url);
  }
}
</script>

<template>
  <dialog ref="dlg" class="wi-td" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div v-if="tool" class="wi-td-in" :data-wm="colorOf(tool.category)">
      <button type="button" class="btn btn-icon btn-ghost wi-td-x" :aria-label="t('Close')" @click="emit('close')"><i class="ti ti-x"></i></button>
      <div class="wi-td-head">
        <span class="wi-td-ico wm-tint" :data-wm="colorOf(tool.category)" aria-hidden="true"><i :class="`ti ti-${tool.icon}`"></i></span>
        <div class="min-w-0">
          <h2 class="wi-td-name">{{ t(tool.name) }}</h2>
          <div class="wm-text fw-medium" :data-wm="colorOf(tool.category)">{{ t(categoryLabel(tool.category)) }}</div>
          <div class="text-secondary small">{{ t(tool.short) }}</div>
        </div>
      </div>

      <div class="wi-td-stats">
        <div><b>{{ stats ? num(stats.edits) : '–' }}</b><span>{{ t('Edits') }}</span></div>
        <div><b>{{ stats ? num(stats.editors) : '–' }}</b><span>{{ t('Editors') }}</span></div>
        <div><b>{{ stats ? num(stats.wikis) : '–' }}</b><span>{{ t('Wikis') }}</span></div>
        <div><b><span :class="`badge bg-${statusInfo(tool.status).color}-lt`">{{ t(statusInfo(tool.status).label) }}</span></b><span>{{ t('Status') }}</span></div>
      </div>

      <div class="wi-td-actions">
        <button type="button" class="btn btn-primary flex-fill" @click="go(tool.path)"><i class="ti ti-player-play me-1"></i>{{ t('Open') }}</button>
        <button type="button" :class="['btn', pinned.includes(tool.id) ? 'active' : '']" :aria-pressed="pinned.includes(tool.id)" @click="togglePin(tool.id)"><i :class="`ti ti-${pinned.includes(tool.id) ? 'pinned-filled' : 'pin'} me-1`"></i>{{ pinned.includes(tool.id) ? t('Pinned') : t('Pin') }}</button>
        <button type="button" class="btn btn-icon" :aria-label="t('Copy link')" :title="t('Copy link')" @click="share"><i class="ti ti-share"></i></button>
      </div>

      <h3 class="wi-td-h">{{ t('About this tool') }}</h3>
      <p>{{ t(tool.description) }}</p>
      <ul v-if="tool.features.length" class="wi-td-feat">
        <li v-for="f in tool.features" :key="f"><i class="ti ti-check wm-text" :data-wm="colorOf(tool.category)"></i>{{ t(f) }}</li>
      </ul>
      <div v-if="tool.tags.length" class="d-flex flex-wrap gap-1 mb-3">
        <span v-for="tag in tool.tags" :key="tag" class="wi-td-tag">{{ tag }}</span>
      </div>

      <h3 class="wi-td-h">{{ t('Details') }}</h3>
      <dl class="wi-td-dl">
        <dt><i class="ti ti-world"></i>{{ t('Works on') }}</dt><dd>{{ projects.join(', ') }}</dd>
        <dt><i class="ti ti-lock"></i>{{ t('Login') }}</dt><dd>{{ tool.needsLogin ? t('Needed to save') : t('Not needed') }}</dd>
        <dt><i class="ti ti-calendar"></i>{{ t('Added') }}</dt><dd>{{ added }}</dd>
        <dt v-if="stats"><i class="ti ti-pencil"></i>{{ t('Changes made') }}</dt><dd v-if="stats">{{ num(stats.changes) }}</dd>
      </dl>

      <template v-if="similar.length">
        <h3 class="wi-td-h">{{ t('Similar tools') }}</h3>
        <div class="wi-td-sim">
          <button v-for="s in similar" :key="s.id" type="button" class="wi-td-simcard" @click="emit('open', s.id)">
            <span class="wi-td-simico wm-tint" :data-wm="colorOf(s.category)"><i :class="`ti ti-${s.icon}`"></i></span>
            <span class="wi-td-simname">{{ t(s.name) }}</span>
          </button>
        </div>
      </template>
    </div>
  </dialog>
</template>
