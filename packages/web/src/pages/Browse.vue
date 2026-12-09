<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useStorage } from "@vueuse/core";
import { LayoutGrid, List } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import FileCard from "@/components/FileCard.vue";
import FileIcon from "@/components/FileIcon.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, get, qs, type Dto } from "@/lib/api";
import { ago } from "@/lib/format";
import { useSession } from "@/composables/session";

const route = useRoute();
const { knowledgeBases } = useSession();
const slug = computed(() => String(route.params.slug));
const dir = computed(() => ([] as string[]).concat((route.params.path as string | string[] | undefined) ?? []).join("/"));
const kb = computed(() => knowledgeBases.value.find((k) => k.slug === slug.value));
const view = useStorage<"list" | "cards">("lore.view", "list"); // remembered per browser
const entries = ref<Dto<"TreeEntryDto">[] | null>(null);
const error = ref<string | null>(null);

watch([slug, dir], async () => {
  entries.value = null; error.value = null;
  try { entries.value = await get(`/knowledge-bases/${encodeURIComponent(slug.value)}/tree${qs({ path: dir.value })}`); }
  catch (e) { error.value = e instanceof ApiError && e.status === 404 ? "There is nothing at this path." : e instanceof Error ? e.message : String(e); }
}, { immediate: true });

const link = (e: { type: string; path: string }) => `/k/${slug.value}/${e.type === "dir" ? "tree" : "file"}/${e.path.split("/").map(encodeURIComponent).join("/")}`;
const crumbs = computed(() => {
  const out: { label: string; to?: string }[] = [{ label: kb.value?.name ?? slug.value, to: `/k/${slug.value}` }];
  let acc = "";
  for (const seg of dir.value.split("/").filter(Boolean)) { acc += (acc ? "/" : "") + seg; out.push({ label: seg, to: `/k/${slug.value}/tree/${acc.split("/").map(encodeURIComponent).join("/")}` }); }
  return out;
});
const by = (email: string | null) => email ?? "";
</script>

<template>
  <PageShell :crumbs="crumbs" wide>
    <template #actions>
      <ToggleGroup type="single" :model-value="view" variant="outline" aria-label="View" @update:model-value="(v) => v && (view = v as 'list' | 'cards')">
        <ToggleGroupItem value="list" aria-label="List view"><List class="size-4" /> List</ToggleGroupItem>
        <ToggleGroupItem value="cards" aria-label="Card view"><LayoutGrid class="size-4" /> Cards</ToggleGroupItem>
      </ToggleGroup>
    </template>
    <div class="flex max-w-6xl flex-col gap-5">
      <div v-if="kb?.description && !dir" class="text-sm text-muted-foreground">{{ kb.description }}</div>
      <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
      <div v-else-if="entries === null" class="flex flex-col gap-2"><Skeleton v-for="i in 5" :key="i" class="h-10 w-full" /></div>
      <template v-else>
        <div v-if="view === 'list'" class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Last changed</TableHead><TableHead>Changed by</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="e in entries" :key="e.path">
                <TableCell><RouterLink :to="link(e)" class="inline-flex items-center gap-2.5 font-medium hover:underline"><FileIcon :type="e.type" :name="e.name" class="size-4 text-muted-foreground" />{{ e.name }}</RouterLink></TableCell>
                <TableCell class="text-muted-foreground">{{ ago(e.last_changed) }}</TableCell>
                <TableCell class="text-muted-foreground">{{ by(e.changed_by) }}</TableCell>
              </TableRow>
              <TableRow v-if="!entries.length"><TableCell colspan="3" class="h-24 text-center text-muted-foreground">This folder is empty.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
        <div v-else class="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-4">
          <FileCard v-for="e in entries" :key="e.path" :entry="e" :to="link(e)" />
        </div>
      </template>
    </div>
  </PageShell>
</template>
