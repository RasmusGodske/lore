<script setup lang="ts">
import { onMounted } from "vue";
import { useRouter } from "vue-router";
import PageShell from "@/components/PageShell.vue";
import { useSession } from "@/composables/session";

const { reachable, isAdmin } = useSession();
const router = useRouter();
onMounted(() => { if (reachable.value.length) router.replace(`/k/${reachable.value[0].slug}`); });
</script>

<template>
  <PageShell :crumbs="[{ label: 'lore' }]">
    <div v-if="!reachable.length" class="flex max-w-lg flex-col gap-2">
      <h1 class="text-2xl font-semibold">Nothing here yet</h1>
      <p class="text-muted-foreground">
        You don't have access to any knowledge base. Ask an administrator to give you Read or Read &amp; write on one.
        <template v-if="isAdmin"> You can create one under <RouterLink to="/manage/knowledge-bases" class="underline underline-offset-4">Knowledge bases</RouterLink>.</template>
      </p>
    </div>
  </PageShell>
</template>
