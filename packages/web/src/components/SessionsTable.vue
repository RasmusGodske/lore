<script setup lang="ts">
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import ChangesBadge from "@/components/ChangesBadge.vue";
import { ago, dateTime } from "@/lib/format";
import { useSession } from "@/composables/session";
import type { Dto } from "@/lib/api";

type Row = Dto<"SessionPageDto">["items"][number];
defineProps<{ items: Row[]; showPerson?: boolean }>();
const { knowledgeBases } = useSession();
const kbName = (slug: string | null) => knowledgeBases.value.find((k) => k.slug === slug)?.name ?? slug ?? "-";
const isOpen = (s: Row) => s.state === "created" || s.state === "active";
const via = (s: Row) => (s.token_label ? `via ${s.token_label}` : "");
</script>

<template>
  <div class="overflow-x-auto rounded-lg border">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Session</TableHead><TableHead v-if="showPerson">Person</TableHead><TableHead>Knowledge base</TableHead>
          <TableHead>Status</TableHead><TableHead>Last activity</TableHead><TableHead>Changes</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="s in items" :key="s.id" :data-session="s.id">
          <TableCell class="min-w-52 whitespace-normal">
            <RouterLink :to="`/my/sessions/${s.id}`" class="font-medium hover:underline">{{ s.purpose || "(no purpose given)" }}</RouterLink>
            <div class="font-mono text-xs text-muted-foreground">{{ s.id }}</div>
          </TableCell>
          <TableCell v-if="showPerson" class="whitespace-nowrap">{{ s.user_email ?? s.user }}</TableCell>
          <TableCell class="whitespace-nowrap">{{ kbName(s.knowledge_base) }}<div class="text-xs text-muted-foreground">{{ via(s) }}</div></TableCell>
          <TableCell class="whitespace-nowrap">
            <Badge v-if="isOpen(s)" variant="outline" class="gap-1.5 border-green-200 bg-green-50 text-green-900"><span class="size-1.5 rounded-full bg-green-600" />Open</Badge>
            <Badge v-else variant="secondary">Closed</Badge>
            <div v-if="!isOpen(s) && s.close_reason" class="text-xs text-muted-foreground">{{ s.close_reason }}</div>
          </TableCell>
          <TableCell class="whitespace-nowrap" :title="dateTime(s.last_activity_at)">{{ ago(s.last_activity_at) }}<div class="text-xs text-muted-foreground">started {{ dateTime(s.created_at) }}</div></TableCell>
          <TableCell class="whitespace-nowrap"><ChangesBadge :changes="s.changes" /></TableCell>
        </TableRow>
        <TableRow v-if="!items.length"><TableCell :colspan="showPerson ? 6 : 5" class="h-24 text-center text-muted-foreground">No sessions match.</TableCell></TableRow>
      </TableBody>
    </Table>
  </div>
</template>
