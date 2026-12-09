<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { renderMarkdown } from "@/lib/markdown";

const props = defineProps<{ source: string; slug: string; dir: string }>();
const router = useRouter();
const html = computed(() => renderMarkdown(props.source, { slug: props.slug, dir: props.dir }));

function onClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest("a[data-internal]") as HTMLAnchorElement | null;
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  router.push(a.getAttribute("href")!);
}
</script>

<template>
  <!-- the html comes from renderMarkdown, which never lets a document's own HTML through -->
  <article class="prose prose-zinc max-w-none prose-headings:font-semibold prose-a:text-foreground prose-a:underline-offset-4 prose-code:before:content-none prose-code:after:content-none prose-code:rounded prose-code:bg-muted prose-code:px-1 prose-code:py-0.5 prose-pre:bg-muted prose-pre:text-foreground" @click="onClick" v-html="html" />
</template>
