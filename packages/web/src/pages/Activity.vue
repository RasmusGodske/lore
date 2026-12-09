<script setup lang="ts">
import { computed, h, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { watchDebounced } from "@vueuse/core";
import { FlexRender, getCoreRowModel, useVueTable, type ColumnDef } from "@tanstack/vue-table";
import PageShell from "@/components/PageShell.vue";
import DateRangeFilter from "@/components/DateRangeFilter.vue";
import KbFilter from "@/components/KbFilter.vue";
import PagerBar from "@/components/PagerBar.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { get, qs, type Dto } from "@/lib/api";
import { useSession } from "@/composables/session";

type Entry = Dto<"TimelinePageDto">["items"][number];
const kinds = [["everything", "Everything"], ["sign-ins", "Sign-ins"], ["sessions", "Sessions"], ["commits", "Commits"], ["backups", "Backups"]] as const;
const kind = ref<(typeof kinds)[number][0]>("everything");
const kb = ref(""); const person = ref(""); const personQ = ref(""); const range = ref({ from: "", to: "" });
const page = ref(1);
const perPage = 50;
const data = ref<Entry[] | null>(null);
const total = ref(0);
const error = ref<string | null>(null);
const { knowledgeBases } = useSession();
const kbName = (slug: string | null) => (slug ? knowledgeBases.value.find((k) => k.slug === slug)?.name ?? slug : "");
let seq = 0;

const what: Record<string, [string, "outline" | "destructive" | "secondary"]> = {
  "sign-in": ["Signed in", "outline"], "sign-in-refused": ["Sign-in refused", "destructive"], setup: ["Setup", "outline"],
  "session-opened": ["Session opened", "outline"], command: ["Command", "outline"], "session-closed": ["Session closed", "outline"], "session-failed": ["Session failed", "destructive"],
  commit: ["Commit", "outline"], "commit-side-branch": ["Kept on side branch", "secondary"], backup: ["Backup", "outline"], "backup-failed": ["Backup failed", "destructive"],
};
const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const sessionLink = (id: string) => h(RouterLink, { to: `/my/sessions/${id}`, class: "font-mono underline-offset-2 hover:underline", "data-testid": "session-link" }, () => id);

const columns: ColumnDef<Entry>[] = [
  { id: "ts", header: "Time", cell: ({ row }) => h("span", { class: "whitespace-nowrap tabular-nums text-muted-foreground" }, time(row.original.ts)) },
  { id: "who", header: "Who", cell: ({ row }) => h("span", { class: row.original.person ? "" : "text-muted-foreground" }, row.original.person ?? "lore") },
  { id: "what", header: "What", cell: ({ row }) => { const [t, v] = what[row.original.kind] ?? [row.original.kind, "outline"]; return h(Badge, { variant: v }, () => t); } },
  { id: "kb", header: "Knowledge base", cell: ({ row }) => kbName(row.original.knowledge_base) || h("span", { class: "text-muted-foreground" }, "·") },
  { id: "detail", header: "Details", cell: ({ row }) => {
    const e = row.original;
    const bits: unknown[] = [];
    if (e.kind === "command") bits.push(h("span", { class: "inline-block max-w-xl whitespace-pre-wrap break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs", "data-testid": "cmd" }, e.detail ?? ""));
    else if (e.detail) bits.push(h("span", { class: "whitespace-pre-wrap break-words" }, e.method && e.kind.startsWith("sign-in") ? `${e.detail} (${e.method})` : e.detail));
    else if (e.method) bits.push(h("span", {}, `With ${e.method}`));
    if (e.session) bits.push(h("span", { class: "text-muted-foreground" }, e.kind === "command" ? " in session " : " · session "), sessionLink(e.session));
    return h("div", { class: "whitespace-normal" }, bits as never[]);
  } },
  { id: "ip", header: "IP address", cell: ({ row }) => h("span", { class: "font-mono text-xs text-muted-foreground" }, row.original.ip ?? "·") },
];
const table = useVueTable({
  get data() { return data.value ?? []; }, columns, getCoreRowModel: getCoreRowModel(), manualPagination: true,
  get rowCount() { return total.value; }, getRowId: (r) => r.id,
});

async function load() {
  const mine = ++seq;
  try {
    const r = await get<Dto<"TimelinePageDto">>(`/admin/activity${qs({ kind: kind.value, person: personQ.value, kb: kb.value, from: range.value.from, to: range.value.to, page: page.value, per_page: perPage })}`);
    if (mine === seq) { data.value = r.items; total.value = r.total; error.value = null; }
  } catch (e) { if (mine === seq) error.value = e instanceof Error ? e.message : String(e); }
}
watch([kind, kb, () => range.value.from, () => range.value.to], () => { page.value = 1; });
watchDebounced(person, (v) => { personQ.value = v; page.value = 1; }, { debounce: 300 });
watchDebounced([kind, kb, personQ, () => range.value.from, () => range.value.to, page], load, { debounce: 50, immediate: true });
const refused = (e: Entry) => e.kind === "sign-in-refused";
const hasRows = computed(() => table.getRowModel().rows.length > 0);
</script>

<template>
  <PageShell :crumbs="[{ label: 'Administration' }, { label: 'Activity' }]" wide>
    <div class="flex flex-col gap-1.5">
      <h1 class="text-2xl font-semibold">Activity</h1>
      <p class="max-w-prose text-muted-foreground">Every sign-in with its IP address, every session, every command run in a session and every commit. Pick Sign-ins to see who signed in, from where and how. A session links to its own page.</p>
    </div>
    <ToggleGroup type="single" variant="outline" :model-value="kind" aria-label="Kind" @update:model-value="(v) => v && (kind = v as typeof kind)">
      <ToggleGroupItem v-for="[k, l] in kinds" :key="k" :value="k">{{ l }}</ToggleGroupItem>
    </ToggleGroup>
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
      <Input v-model="person" placeholder="Person (part of an email)" aria-label="Person" class="w-56" />
      <KbFilter v-model="kb" />
      <DateRangeFilter @change="(r) => (range = r)" />
    </div>
    <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <div v-else-if="!data" class="flex flex-col gap-2"><Skeleton v-for="i in 6" :key="i" class="h-10 w-full" /></div>
    <template v-else>
      <div class="overflow-x-auto rounded-lg border">
        <Table class="min-w-[980px]">
          <TableHeader>
            <TableRow v-for="hg in table.getHeaderGroups()" :key="hg.id">
              <TableHead v-for="hd in hg.headers" :key="hd.id"><FlexRender v-if="!hd.isPlaceholder" :render="hd.column.columnDef.header" :props="hd.getContext()" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="row in table.getRowModel().rows" :key="row.id" class="align-top" :class="refused(row.original) ? 'bg-amber-50' : ''" :data-kind="row.original.kind">
              <TableCell v-for="cell in row.getVisibleCells()" :key="cell.id"><FlexRender :render="cell.column.columnDef.cell" :props="cell.getContext()" /></TableCell>
            </TableRow>
            <TableRow v-if="!hasRows"><TableCell :colspan="columns.length" class="h-24 text-center text-muted-foreground">Nothing matches.</TableCell></TableRow>
          </TableBody>
        </Table>
      </div>
      <PagerBar v-model:page="page" :per-page="perPage" :total="total" what="events" />
    </template>
  </PageShell>
</template>
