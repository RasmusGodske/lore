<script setup lang="ts">
import { Card } from "@/components/ui/card";
import FileIcon from "@/components/FileIcon.vue";
import { ago } from "@/lib/format";

defineProps<{ entry: { name: string; type: "dir" | "file"; last_changed: string | null }; to: string }>();
</script>

<template>
  <RouterLink :to="to" class="group block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <Card class="items-center gap-3 px-4 py-6 text-center transition-colors group-hover:bg-accent">
      <FileIcon :type="entry.type" :name="entry.name" class="size-10 text-muted-foreground" />
      <div class="w-full min-w-0">
        <div class="truncate font-medium">{{ entry.name }}</div>
        <div class="truncate text-xs text-muted-foreground">{{ entry.last_changed ? `Changed ${ago(entry.last_changed)}` : "" }}</div>
      </div>
    </Card>
  </RouterLink>
</template>
