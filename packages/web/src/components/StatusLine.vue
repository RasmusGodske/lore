<script setup lang="ts">
import { CircleAlert, CircleCheck, CircleX } from "lucide-vue-next";

/** A line saying whether something works: a title and what was found. */
defineProps<{ tone: "ok" | "warn" | "bad" | "idle"; title: string }>();
</script>

<template>
  <div class="flex flex-wrap items-start gap-2 text-sm" :data-tone="tone">
    <CircleCheck v-if="tone === 'ok'" class="mt-0.5 size-4 shrink-0 text-green-600" aria-hidden="true" />
    <CircleAlert v-else-if="tone === 'warn'" class="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
    <CircleX v-else-if="tone === 'bad'" class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
    <span v-else class="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/40" aria-hidden="true" />
    <div class="min-w-0 flex-1"><span class="font-medium">{{ title }}</span> <span class="text-muted-foreground"><slot /></span></div>
  </div>
</template>
