<script setup lang="ts">
import { ref, watch } from "vue";
import { Input } from "@/components/ui/input";

/** From and to as days; emits the ISO times that cover them in the person's own time zone (empty when not set). */
const emit = defineEmits<{ change: [range: { from: string; to: string }] }>();
const from = ref(""); const to = ref("");
watch([from, to], () => emit("change", {
  from: from.value ? new Date(`${from.value}T00:00:00`).toISOString() : "",
  to: to.value ? new Date(`${to.value}T23:59:59.999`).toISOString() : "",
}));
</script>

<template>
  <div class="flex items-center gap-2 text-sm text-muted-foreground" role="group" aria-label="Date">
    <Input v-model="from" type="date" aria-label="From date" class="w-40" />
    <span>to</span>
    <Input v-model="to" type="date" aria-label="To date" class="w-40" />
  </div>
</template>
