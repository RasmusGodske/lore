<script setup lang="ts">
import { ref } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get, type Dto } from "@/lib/api";

type Ev = Dto<"SessionEventsPageDto">["items"][number];
const props = defineProps<{ sessionId: string; items: Ev[] }>();
const outputs = ref<Record<number, Dto<"EventOutputDto"> | "loading" | string>>({});
const shown = ref<Record<number, boolean>>({});

const label: Record<string, string> = { create: "Session opened", exec: "Command", commit: "Committed", unmerged: "Kept on side branch", close: "Session closed", reap: "Closed after idle", fail: "Failed" };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB");
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const detail = (e: Ev) => Object.entries(e.detail ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");

async function toggle(e: Ev) {
  shown.value[e.id] = !shown.value[e.id];
  if (!shown.value[e.id] || outputs.value[e.id] && outputs.value[e.id] !== "loading" && typeof outputs.value[e.id] !== "string") return;
  outputs.value[e.id] = "loading";
  try { outputs.value[e.id] = await get<Dto<"EventOutputDto">>(`/sessions/${encodeURIComponent(props.sessionId)}/events/${e.id}/output`); }
  catch (err) { outputs.value[e.id] = `error:${err instanceof Error ? err.message : String(err)}`; }
}
const out = (id: number) => { const o = outputs.value[id]; return o && typeof o === "object" ? o : null; };
</script>

<template>
  <div class="overflow-x-auto rounded-lg border">
    <Table>
      <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>What</TableHead><TableHead>Details</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
      <TableBody>
        <TableRow v-for="e in items" :key="e.id" :data-event="e.id" class="align-top">
          <TableCell class="whitespace-nowrap font-mono text-xs text-muted-foreground" :title="day(e.ts)">{{ time(e.ts) }}</TableCell>
          <TableCell><Badge variant="outline">{{ label[e.op] ?? e.op }}</Badge></TableCell>
          <TableCell class="whitespace-normal">
            <span v-if="e.cmd" class="whitespace-pre-wrap break-all font-mono text-xs" data-testid="cmd">{{ e.cmd }}</span>
            <span v-else class="text-muted-foreground">{{ detail(e) }}</span>
            <div v-if="e.has_output" class="mt-1.5">
              <Button variant="ghost" size="sm" class="h-7 px-2 text-xs" :aria-expanded="!!shown[e.id]" @click="toggle(e)">{{ shown[e.id] ? "Hide output" : "Show output" }}</Button>
              <div v-if="shown[e.id]" class="mt-1">
                <span v-if="outputs[e.id] === 'loading'" class="text-xs text-muted-foreground">Loading…</span>
                <span v-else-if="typeof outputs[e.id] === 'string'" class="text-xs text-destructive">{{ String(outputs[e.id]).replace(/^error:/, "") }}</span>
                <div v-else-if="out(e.id)" class="flex flex-col gap-1" data-testid="output">
                  <pre v-if="out(e.id)!.stdout" class="max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">{{ out(e.id)!.stdout }}</pre>
                  <pre v-if="out(e.id)!.stderr" class="max-h-72 overflow-auto rounded-md bg-destructive/10 p-2 font-mono text-xs whitespace-pre-wrap break-all">{{ out(e.id)!.stderr }}</pre>
                  <span v-if="out(e.id)!.truncated" class="text-xs text-muted-foreground">Output was cut when it was recorded.</span>
                </div>
              </div>
            </div>
          </TableCell>
          <TableCell class="whitespace-nowrap text-sm">
            <span v-if="e.exit_code !== null" :class="e.exit_code ? 'text-destructive' : ''">Exit {{ e.exit_code }}<template v-if="e.duration_ms !== null"> · {{ e.duration_ms }} ms</template></span>
          </TableCell>
        </TableRow>
        <TableRow v-if="!items.length"><TableCell colspan="4" class="h-24 text-center text-muted-foreground">Nothing recorded yet.</TableCell></TableRow>
      </TableBody>
    </Table>
  </div>
</template>
