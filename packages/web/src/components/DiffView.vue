<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ diff: string }>();
interface Line { kind: "add" | "del" | "hunk" | "ctx"; text: string; old?: number; now?: number }

/** git's unified diff for one file, as lines: added on green with +, removed on red with −, in a mono font. */
const lines = computed<Line[]>(() => {
  const out: Line[] = []; let o = 0; let n = 0; let inHunk = false;
  for (const raw of props.diff.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) { o = Number(h[1]); n = Number(h[2]); inHunk = true; out.push({ kind: "hunk", text: raw }); continue; }
    if (!inHunk || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) out.push({ kind: "add", text: raw.slice(1), now: n++ });
    else if (raw.startsWith("-")) out.push({ kind: "del", text: raw.slice(1), old: o++ });
    else if (raw === "" && out.at(-1)?.kind === "ctx" && false) continue;
    else out.push({ kind: "ctx", text: raw.slice(1), old: o++, now: n++ });
  }
  while (out.length && out.at(-1)!.kind === "ctx" && out.at(-1)!.text === "") out.pop();
  return out;
});
</script>

<template>
  <div class="overflow-x-auto rounded-lg border font-mono text-[13px] leading-6" role="table" aria-label="Changes">
    <div v-if="!lines.length" class="px-4 py-3 text-muted-foreground">No changes to show for this file.</div>
    <div
      v-for="(l, i) in lines" :key="i" role="row"
      class="flex min-w-max"
      :class="{ 'bg-emerald-50 text-emerald-900': l.kind === 'add', 'bg-red-50 text-red-900': l.kind === 'del', 'bg-muted text-muted-foreground': l.kind === 'hunk' }"
    >
      <span class="w-10 shrink-0 select-none px-2 text-right text-xs leading-6 text-muted-foreground/70">{{ l.kind === "add" ? "" : l.old ?? "" }}</span>
      <span class="w-10 shrink-0 select-none px-2 text-right text-xs leading-6 text-muted-foreground/70">{{ l.kind === "del" ? "" : l.now ?? "" }}</span>
      <span class="w-5 shrink-0 select-none text-center" :aria-label="l.kind === 'add' ? 'added' : l.kind === 'del' ? 'removed' : undefined">{{ l.kind === "add" ? "+" : l.kind === "del" ? "−" : "" }}</span>
      <span class="whitespace-pre pr-4">{{ l.kind === "hunk" ? l.text : l.text || " " }}</span>
    </div>
  </div>
</template>
