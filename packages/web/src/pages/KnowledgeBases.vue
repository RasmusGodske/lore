<script setup lang="ts">
import { computed, ref } from "vue";
import { Plus } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import NewKnowledgeBaseDialog from "@/components/NewKnowledgeBaseDialog.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type Dto } from "@/lib/api";
import { grantLabel } from "@/lib/format";
import { useSession } from "@/composables/session";

const { knowledgeBases, load } = useSession();
const error = ref<string | null>(null);
const creating = ref(false);
const loaded = ref(false);
// the session's list is the one the sidebar shows; read again here so it is fresh when the page opens
load(true).then(() => (loaded.value = true), (e) => { error.value = e instanceof Error ? e.message : String(e); });
const active = computed(() => knowledgeBases.value.filter((k) => !k.archived));
const archived = computed(() => knowledgeBases.value.filter((k) => k.archived));
const firstLine = (s: string) => s.replace(/[#*_`>\[\]]/g, "").split("\n").find((l) => l.trim())?.trim() ?? "";
type Kb = Dto<"KnowledgeBaseDto">;
</script>

<template>
  <PageShell :crumbs="[{ label: 'Knowledge bases' }]" wide>
    <template #actions><Button @click="creating = true"><Plus class="size-4" /> New knowledge base</Button></template>
    <div class="flex max-w-6xl flex-col gap-6">
      <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
      <div v-else-if="!loaded" class="flex flex-col gap-2"><Skeleton v-for="i in 4" :key="i" class="h-10 w-full" /></div>
      <template v-else>
        <section v-for="(group, i) in [{ title: 'Knowledge bases', items: active }, { title: 'Archived', items: archived }]" v-show="i === 0 || group.items.length" :key="group.title" class="flex flex-col gap-2" :aria-label="group.title">
          <h2 class="text-sm font-medium">{{ group.title }}</h2>
          <div class="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Slug</TableHead><TableHead>Description</TableHead><TableHead>Your access</TableHead></TableRow></TableHeader>
              <TableBody>
                <TableRow v-for="k in (group.items as Kb[])" :key="k.id">
                  <TableCell><RouterLink :to="`/manage/knowledge-bases/${k.slug}`" class="font-medium hover:underline">{{ k.name }}</RouterLink> <Badge v-if="k.archived" variant="secondary" class="ml-2">Archived</Badge></TableCell>
                  <TableCell class="font-mono text-xs text-muted-foreground">{{ k.slug }}</TableCell>
                  <TableCell class="max-w-md truncate text-muted-foreground">{{ firstLine(k.description) }}</TableCell>
                  <TableCell class="whitespace-nowrap text-muted-foreground">{{ grantLabel(k.grant) }}</TableCell>
                </TableRow>
                <TableRow v-if="!group.items.length"><TableCell colspan="4" class="h-24 text-center text-muted-foreground">No knowledge bases yet.</TableCell></TableRow>
              </TableBody>
            </Table>
          </div>
        </section>
      </template>
    </div>
    <NewKnowledgeBaseDialog v-model:open="creating" />
  </PageShell>
</template>
