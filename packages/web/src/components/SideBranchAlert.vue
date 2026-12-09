<script setup lang="ts">
import { TriangleAlert } from "lucide-vue-next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

defineProps<{ sessions: { id: string; purpose: string | null; unmerged_branch: string | null }[]; link?: boolean }>();
</script>

<template>
  <Alert v-for="s in sessions" :key="s.id" class="border-amber-300 bg-amber-50 text-amber-900" role="alert" data-testid="side-branch-alert">
    <TriangleAlert />
    <AlertTitle class="font-semibold">{{ link ? "One of your sessions couldn't be merged" : "This session couldn't be merged" }}</AlertTitle>
    <AlertDescription class="text-amber-900/90">
      <div class="flex flex-wrap items-center gap-3">
        <p class="min-w-0 flex-1">
          <template v-if="s.purpose">“{{ s.purpose }}” changed something another session changed too. </template>
          Nothing is lost: its changes are kept on the side branch <span class="font-mono">{{ s.unmerged_branch }}</span>.
          Ask your agent to open a session with <span class="font-mono">branch={{ s.unmerged_branch }}</span> and fix it.
        </p>
        <Button v-if="link" as-child variant="outline" size="sm"><RouterLink :to="`/my/sessions/${s.id}`">Open session</RouterLink></Button>
      </div>
    </AlertDescription>
  </Alert>
</template>
