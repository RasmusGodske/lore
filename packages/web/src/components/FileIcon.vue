<script setup lang="ts">
import { File, FileText, Folder } from "lucide-vue-next";
defineProps<{ type: "dir" | "file"; name: string; class?: string }>();
</script>

<template>
  <Folder v-if="type === 'dir'" :class="$props.class" />
  <FileText v-else-if="/\.(md|markdown)$/i.test(name)" :class="$props.class" />
  <File v-else :class="$props.class" />
</template>
