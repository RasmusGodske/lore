<script setup lang="ts">
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

defineProps<{ data: Record<string, unknown> }>();
const isList = (v: unknown): v is (string | number | boolean)[] => Array.isArray(v) && v.every((x) => ["string", "number", "boolean"].includes(typeof x));
const plain = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v, null, 1).replace(/[{}"\[\]]/g, "").replace(/,\n/g, "\n").trim() : String(v ?? ""));
</script>

<template>
  <Card class="py-4" aria-label="Front matter">
    <CardContent>
      <dl class="grid grid-cols-[minmax(6rem,10rem)_1fr] gap-x-6 gap-y-2 text-sm">
        <template v-for="(v, k) in data" :key="k">
          <dt class="font-mono text-xs leading-6 text-muted-foreground">{{ k }}</dt>
          <dd class="min-w-0 break-words">
            <span v-if="isList(v)" class="flex flex-wrap gap-1.5"><Badge v-for="(x, i) in v" :key="i" variant="secondary">{{ x }}</Badge></span>
            <span v-else class="whitespace-pre-line">{{ plain(v) }}</span>
          </dd>
        </template>
      </dl>
    </CardContent>
  </Card>
</template>
