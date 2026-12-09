<script setup lang="ts">
import { computed } from "vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{ page: number; perPage: number; total: number; what?: string }>();
const emit = defineEmits<{ "update:page": [page: number] }>();
const first = computed(() => (props.total ? (props.page - 1) * props.perPage + 1 : 0));
const last = computed(() => Math.min(props.total, props.page * props.perPage));
</script>

<template>
  <div class="flex flex-wrap items-center gap-3 text-sm">
    <span class="flex-1 text-muted-foreground" data-testid="pager-range">Newest first · {{ first }}–{{ last }} of {{ total }}{{ what ? ` ${what}` : "" }}</span>
    <Button variant="outline" size="sm" :disabled="page <= 1" @click="emit('update:page', page - 1)">Previous</Button>
    <Button variant="outline" size="sm" :disabled="last >= total" @click="emit('update:page', page + 1)">Next</Button>
  </div>
</template>
