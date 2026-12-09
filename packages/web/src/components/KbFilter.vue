<script setup lang="ts">
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSession } from "@/composables/session";

/** The knowledge base filter: "" is all of them. Admins see every knowledge base, others the ones they can reach. */
defineProps<{ modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [slug: string] }>();
const { knowledgeBases } = useSession();
</script>

<template>
  <Select :model-value="modelValue || '__all'" @update:model-value="(v) => emit('update:modelValue', v === '__all' ? '' : String(v))">
    <SelectTrigger class="w-52" aria-label="Knowledge base"><SelectValue placeholder="All knowledge bases" /></SelectTrigger>
    <SelectContent>
      <SelectItem value="__all">All knowledge bases</SelectItem>
      <SelectItem v-for="k in knowledgeBases" :key="k.slug" :value="k.slug">{{ k.name }}</SelectItem>
    </SelectContent>
  </Select>
</template>
