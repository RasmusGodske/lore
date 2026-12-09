<script setup lang="ts">
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type Level = "none" | "read" | "write";
defineProps<{ modelValue: Level; label: string; disabled?: boolean }>();
defineEmits<{ "update:modelValue": [Level] }>();
</script>

<template>
  <Select :model-value="modelValue" :disabled="disabled" @update:model-value="(v) => $emit('update:modelValue', v as Level)">
    <SelectTrigger class="w-40" :aria-label="`Access to ${label}`"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="none">No access</SelectItem>
      <SelectItem value="read">Read</SelectItem>
      <SelectItem value="write">Read &amp; write</SelectItem>
    </SelectContent>
  </Select>
</template>
