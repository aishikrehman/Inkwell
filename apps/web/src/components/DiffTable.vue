<script setup lang="ts">
defineProps<{ html: string; inline?: boolean }>();
</script>

<template>
  <div class="wi-diff-wrap">
    <table class="diff" :class="{ 'wi-diff-inline': inline }">
      <colgroup>
        <col class="diff-marker" />
        <col class="diff-content" />
        <col class="diff-marker" />
        <col class="diff-content" />
      </colgroup>
      <tbody v-html="html"></tbody>
    </table>
  </div>
</template>
