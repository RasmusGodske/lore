<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import PageShell from "@/components/PageShell.vue";
import DiffView from "@/components/DiffView.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get, qs, type Dto } from "@/lib/api";
import { ago, dateTime } from "@/lib/format";
import { useSession } from "@/composables/session";

const route = useRoute();
const { knowledgeBases } = useSession();
const slug = computed(() => String(route.params.slug));
const path = computed(() => ([] as string[]).concat((route.params.path as string | string[] | undefined) ?? []).join("/"));
const kb = computed(() => knowledgeBases.value.find((k) => k.slug === slug.value));
const commits = ref<Dto<"CommitDto">[] | null>(null);
const selected = ref<string | null>(null);
const diff = ref<string | null>(null);
const error = ref<string | null>(null);
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

watch([slug, path], async () => {
  commits.value = null; selected.value = null; diff.value = null; error.value = null;
  try {
    const list = await get<Dto<"CommitDto">[]>(`/knowledge-bases/${encodeURIComponent(slug.value)}/history${qs({ path: path.value })}`);
    commits.value = list;
    if (list.length) selected.value = list[0].sha;
  } catch (e) { error.value = e instanceof Error ? e.message : String(e); }
}, { immediate: true });

watch(selected, async (sha) => {
  diff.value = null;
  if (!sha) return;
  try { diff.value = (await get<Dto<"DiffDto">>(`/knowledge-bases/${encodeURIComponent(slug.value)}/diff${qs({ path: path.value, sha })}`)).diff; }
  catch (e) { error.value = e instanceof Error ? e.message : String(e); }
});

const crumbs = computed(() => [{ label: kb.value?.name ?? slug.value, to: `/k/${slug.value}` }, { label: path.value.split("/").pop() ?? "", to: `/k/${slug.value}/file/${enc(path.value)}` }, { label: "History" }]);
</script>

<template>
  <PageShell :crumbs="crumbs" wide>
    <div class="flex max-w-6xl flex-col gap-6">
      <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
      <div v-else-if="!commits" class="flex flex-col gap-2"><Skeleton v-for="i in 4" :key="i" class="h-10 w-full" /></div>
      <template v-else>
        <div class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Who</TableHead><TableHead>Session</TableHead><TableHead>Purpose</TableHead><TableHead class="w-px" /></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="c in commits" :key="c.sha" class="cursor-pointer" :data-state="selected === c.sha ? 'selected' : undefined" @click="selected = c.sha">
                <TableCell :title="dateTime(c.at)" class="whitespace-nowrap">{{ ago(c.at) }}</TableCell>
                <TableCell class="whitespace-nowrap text-muted-foreground">{{ c.by }}</TableCell>
                <TableCell><Badge v-if="c.session" variant="outline" class="font-mono">{{ c.session }}</Badge><span v-else class="text-muted-foreground">-</span></TableCell>
                <TableCell class="max-w-md truncate">{{ c.subject }}</TableCell>
                <TableCell class="text-right"><Button as-child variant="ghost" size="sm" @click.stop><RouterLink :to="{ path: `/k/${slug}/file/${enc(path)}`, query: { rev: c.sha } }">Open this version</RouterLink></Button></TableCell>
              </TableRow>
              <TableRow v-if="!commits.length"><TableCell colspan="5" class="h-24 text-center text-muted-foreground">No history for this path.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
        <section v-if="selected" class="flex flex-col gap-2" aria-label="What this commit changed">
          <h2 class="text-sm font-medium">What changed in this file <span class="font-mono text-xs text-muted-foreground">{{ selected.slice(0, 7) }}</span></h2>
          <Skeleton v-if="diff === null" class="h-32 w-full" />
          <DiffView v-else :diff="diff" />
        </section>
      </template>
    </div>
  </PageShell>
</template>
