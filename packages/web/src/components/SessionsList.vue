<script setup lang="ts">
import { ref, watch } from "vue";
import { watchDebounced } from "@vueuse/core";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import DateRangeFilter from "@/components/DateRangeFilter.vue";
import KbFilter from "@/components/KbFilter.vue";
import PagerBar from "@/components/PagerBar.vue";
import SessionsTable from "@/components/SessionsTable.vue";
import { get, qs, type Dto } from "@/lib/api";

/** Sessions a page at a time, newest first, with the filters; "all" adds the person and a date range (administrators). */
const props = defineProps<{ scope: "mine" | "all" }>();
const perPage = 25;
const state = ref<"" | "open" | "closed">("");
const kb = ref(""); const person = ref(""); const personQ = ref(""); const range = ref({ from: "", to: "" });
const page = ref(1);
const data = ref<Dto<"SessionPageDto"> | null>(null);
const error = ref<string | null>(null);
let seq = 0;

async function load() {
  const mine = ++seq;
  try {
    const r = await get<Dto<"SessionPageDto">>(`/sessions/search${qs({ scope: props.scope, state: state.value, kb: kb.value, person: props.scope === "all" ? personQ.value : "", from: range.value.from, to: range.value.to, page: page.value, per_page: perPage })}`);
    if (mine === seq) { data.value = r; error.value = null; }
  } catch (e) { if (mine === seq) error.value = e instanceof Error ? e.message : String(e); }
}
watch([state, kb, () => range.value.from, () => range.value.to], () => { page.value = 1; });
watchDebounced(person, (v) => { personQ.value = v; page.value = 1; }, { debounce: 300 });
watchDebounced([state, kb, personQ, () => range.value.from, () => range.value.to, page], load, { debounce: 50, immediate: true });
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <ToggleGroup type="single" variant="outline" :model-value="state || 'all'" aria-label="Status" @update:model-value="(v) => (state = v && v !== 'all' ? (v as 'open' | 'closed') : '')">
      <ToggleGroupItem value="all">All</ToggleGroupItem>
      <ToggleGroupItem value="open">Open</ToggleGroupItem>
      <ToggleGroupItem value="closed">Closed</ToggleGroupItem>
    </ToggleGroup>
    <KbFilter v-model="kb" />
    <template v-if="scope === 'all'">
      <Input v-model="person" placeholder="Person (part of an email)" aria-label="Person" class="w-56" />
      <DateRangeFilter @change="(r) => (range = r)" />
    </template>
  </div>
  <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
  <div v-else-if="!data" class="flex flex-col gap-2"><Skeleton v-for="i in 5" :key="i" class="h-12 w-full" /></div>
  <template v-else>
    <SessionsTable :items="data.items" :show-person="scope === 'all'" />
    <PagerBar v-model:page="page" :per-page="perPage" :total="data.total" />
  </template>
</template>
