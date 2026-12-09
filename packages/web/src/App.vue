<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import AppShell from "@/components/AppShell.vue";
import { Toaster } from "@/components/ui/sonner";

const route = useRoute();
const bare = computed(() => !!route.meta.bare || !!route.meta.public);
</script>

<template>
  <RouterView v-if="bare" />
  <AppShell v-else><RouterView /></AppShell>
  <Toaster />
</template>
