<script setup lang="ts">
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";

defineProps<{ crumbs: { label: string; to?: string }[]; wide?: boolean; /** a quiet grey page behind, for a page whose main thing is a framed document */ muted?: boolean }>();
</script>

<template>
  <header class="flex min-h-14 flex-wrap items-center gap-3 border-b px-4 py-2 md:px-6">
    <SidebarTrigger class="-ml-1 md:hidden" />
    <Breadcrumb class="min-w-0 flex-1">
      <BreadcrumbList class="flex-nowrap">
        <template v-for="(c, i) in crumbs" :key="i">
          <BreadcrumbSeparator v-if="i > 0" />
          <BreadcrumbItem class="min-w-0">
            <BreadcrumbLink v-if="c.to && i < crumbs.length - 1" as-child><RouterLink :to="c.to" class="truncate">{{ c.label }}</RouterLink></BreadcrumbLink>
            <BreadcrumbPage v-else class="truncate">{{ c.label }}</BreadcrumbPage>
          </BreadcrumbItem>
        </template>
      </BreadcrumbList>
    </Breadcrumb>
    <slot name="actions" />
  </header>
  <div class="min-h-[calc(100svh-3.5rem)] w-full" :class="muted ? 'bg-muted/70' : ''">
    <div class="flex w-full flex-col gap-5 px-3 py-4 sm:px-4 md:px-6 md:py-6" :class="[wide ? '' : 'max-w-6xl', muted ? 'mx-auto' : '']"><slot /></div>
  </div>
</template>
