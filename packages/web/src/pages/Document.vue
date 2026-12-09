<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { Clock } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import FrontMatterCard from "@/components/FrontMatterCard.vue";
import MarkdownView from "@/components/MarkdownView.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, qs, type Dto } from "@/lib/api";
import { bytes } from "@/lib/format";
import { useSession } from "@/composables/session";

const route = useRoute();
const { knowledgeBases } = useSession();
const slug = computed(() => String(route.params.slug));
const path = computed(() => ([] as string[]).concat((route.params.path as string | string[] | undefined) ?? []).join("/"));
const rev = computed(() => (typeof route.query.rev === "string" ? route.query.rev : undefined));
const kb = computed(() => knowledgeBases.value.find((k) => k.slug === slug.value));
const doc = ref<Dto<"DocumentDto"> | null>(null);
const error = ref<string | null>(null);
const dirOf = (p: string) => p.split("/").slice(0, -1).join("/");
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

watch([slug, path, rev], async () => {
  doc.value = null; error.value = null;
  try { doc.value = await get(`/knowledge-bases/${encodeURIComponent(slug.value)}/file${qs({ path: path.value, rev: rev.value })}`); }
  catch (e) { error.value = e instanceof ApiError && e.status === 404 ? "There is no such file." : e instanceof Error ? e.message : String(e); }
}, { immediate: true });

const crumbs = computed(() => {
  const segs = path.value.split("/").filter(Boolean);
  const out: { label: string; to?: string }[] = [{ label: kb.value?.name ?? slug.value, to: `/k/${slug.value}` }];
  let acc = "";
  segs.forEach((seg, i) => { acc += (acc ? "/" : "") + seg; if (i < segs.length - 1) out.push({ label: seg, to: `/k/${slug.value}/tree/${enc(acc)}` }); else out.push({ label: seg }); });
  return out;
});
const isMarkdown = computed(() => /\.(md|markdown)$/i.test(path.value));
</script>

<template>
  <PageShell :crumbs="crumbs" muted>
    <template #actions>
      <Badge v-if="rev" variant="secondary">Old version {{ rev.slice(0, 7) }}</Badge>
      <Button as-child variant="outline" size="sm"><RouterLink :to="`/k/${slug}/history/${enc(path)}`"><Clock class="size-4" />History</RouterLink></Button>
    </template>
    <Alert v-if="error" variant="destructive" class="max-w-3xl"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <!-- The document is a sheet on the page: a border, a shadow and room to breathe, so it is plain which part is the document you are reading. -->
    <section
      v-else
      aria-label="Document"
      class="mx-auto w-full max-w-3xl rounded-xl border bg-card shadow-sm"
      :class="rev ? 'border-amber-300 ring-1 ring-amber-200' : ''"
    >
      <div v-if="rev" class="rounded-t-xl border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-sm text-amber-900 sm:px-8">
        This is an old version, read only. <RouterLink :to="`/k/${slug}/file/${enc(path)}`" class="font-medium underline underline-offset-4">Show the current version</RouterLink>
      </div>
      <div class="flex flex-col gap-6 px-5 py-6 sm:px-10 sm:py-10">
        <div v-if="!doc" class="flex flex-col gap-3"><Skeleton class="h-24 w-full" /><Skeleton class="h-6 w-2/3" /><Skeleton class="h-40 w-full" /></div>
        <template v-else>
          <FrontMatterCard v-if="doc.front_matter" :data="doc.front_matter" class="bg-muted/40 shadow-none" />
          <p v-if="doc.binary" class="text-muted-foreground">This file is not text ({{ bytes(doc.size) }}), so it cannot be shown here.</p>
          <p v-else-if="doc.too_large" class="text-muted-foreground">This file is too large to show here ({{ bytes(doc.size) }}).</p>
          <MarkdownView v-else-if="isMarkdown" :source="doc.body" :slug="slug" :dir="dirOf(path)" />
          <pre v-else class="overflow-x-auto rounded-lg border bg-muted/40 p-4 font-mono text-[13px] leading-6">{{ doc.text }}</pre>
        </template>
      </div>
    </section>
  </PageShell>
</template>
