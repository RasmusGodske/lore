<script setup lang="ts">
import PageShell from "@/components/PageShell.vue";
import SessionsList from "@/components/SessionsList.vue";
</script>

<template>
  <PageShell :crumbs="[{ label: 'Administration' }, { label: 'All sessions' }]">
    <div class="flex flex-col gap-1.5">
      <h1 class="text-2xl font-semibold">All sessions</h1>
      <p class="max-w-prose text-muted-foreground">Every session from every person and machine account. Open one to see everything it did.</p>
    </div>
    <SessionsList scope="all" />
  </PageShell>
</template>
