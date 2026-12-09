<script setup lang="ts">
import { Badge } from "@/components/ui/badge";

defineProps<{ changes: string }>();
const label: Record<string, string> = { open: "On close", committed: "Committed", none: "No changes", unmerged: "Kept on side branch", fixed: "Fixed", failed: "Failed" };
</script>

<template>
  <Badge :variant="changes === 'failed' ? 'destructive' : changes === 'unmerged' ? 'outline' : changes === 'committed' ? 'default' : 'secondary'"
    :class="changes === 'unmerged' ? 'border-amber-300 bg-amber-50 text-amber-900' : ''">{{ label[changes] ?? changes }}</Badge>
</template>
