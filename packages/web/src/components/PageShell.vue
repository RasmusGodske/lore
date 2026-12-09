<script setup lang="ts">
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";

defineProps<{ crumbs: { label: string; to?: string }[]; wide?: boolean }>();
</script>

<template>
  <header class="flex min-h-14 flex-wrap items-center gap-3 border-b px-4 py-2 md:px-6">
    <SidebarTrigger class="-ml-1 md:hidden" />
    <Breadcrumb class="min-w-0 flex-1">
      <BreadcrumbList>
        <template v-for="(c, i) in crumbs" :key="i">
          <BreadcrumbSeparator v-if="i > 0" />
          <BreadcrumbItem>
            <BreadcrumbLink v-if="c.to && i < crumbs.length - 1" as-child><RouterLink :to="c.to">{{ c.label }}</RouterLink></BreadcrumbLink>
            <BreadcrumbPage v-else>{{ c.label }}</BreadcrumbPage>
          </BreadcrumbItem>
        </template>
      </BreadcrumbList>
    </Breadcrumb>
    <slot name="actions" />
  </header>
  <div class="flex w-full flex-col gap-5 px-4 py-6 md:px-6" :class="wide ? '' : 'max-w-6xl'"><slot /></div>
</template>
