<script setup lang="ts">
import { onMounted, ref } from "vue";
import PageShell from "@/components/PageShell.vue";
import SessionsList from "@/components/SessionsList.vue";
import SideBranchAlert from "@/components/SideBranchAlert.vue";
import { get, type Dto } from "@/lib/api";

const stuck = ref<Dto<"SessionPageDto">["items"]>([]);
onMounted(async () => {
  try { stuck.value = (await get<Dto<"SessionPageDto">>("/sessions/search?scope=mine&changes=unmerged&per_page=5")).items; } catch { /* the list below shows the error */ }
});
</script>

<template>
  <PageShell :crumbs="[{ label: 'My sessions' }]">
    <div class="flex flex-col gap-1.5">
      <h1 class="text-2xl font-semibold">My sessions</h1>
      <p class="max-w-prose text-muted-foreground">Every session an agent opened as you, open or closed, with everything it did. An open session updates while the agent works.</p>
    </div>
    <SideBranchAlert :sessions="stuck" link />
    <SessionsList scope="mine" />
  </PageShell>
</template>
