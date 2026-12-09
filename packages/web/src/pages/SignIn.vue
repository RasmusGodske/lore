<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { get, type Dto } from "@/lib/api";

const route = useRoute();
const methods = ref<Dto<"PublicMethodDto">[] | null>(null);
const back = typeof route.query.return === "string" ? route.query.return : "/";
const error = typeof route.query.error === "string" ? route.query.error : null;
const href = (id: string) => `/auth/start/${encodeURIComponent(id)}?return=${encodeURIComponent(back)}`;
onMounted(async () => { methods.value = await get("/auth/methods"); });
</script>

<template>
  <div class="flex min-h-svh items-center justify-center bg-muted/30 p-6">
    <Card class="w-full max-w-sm">
      <CardHeader class="items-center text-center">
        <div class="mb-2 flex size-10 items-center justify-center rounded-lg bg-primary text-lg font-bold text-primary-foreground">l</div>
        <CardTitle class="text-xl">Sign in to lore</CardTitle>
        <CardDescription>{{ route.query.app ? `To connect ${route.query.app}` : "Your team's knowledge base" }}</CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-3">
        <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
        <template v-if="methods === null"><Skeleton class="h-9 w-full" /><Skeleton class="h-9 w-full" /></template>
        <Button v-for="m in methods ?? []" :key="m.id" as="a" :href="href(m.id)" variant="outline" class="w-full justify-center">
          <span class="flex size-5 items-center justify-center rounded bg-muted text-[11px] font-semibold">{{ m.name.slice(0, 1) }}</span>
          Continue with {{ m.name }}
        </Button>
        <p v-if="methods && !methods.length" class="text-center text-sm text-muted-foreground">No sign-in method is turned on yet. The server's log says how to set one up.</p>
        <p class="pt-2 text-center text-xs text-muted-foreground">Only people an administrator has added can sign in. Ask yours if you are not on the list. Machine accounts use tokens and never see this page.</p>
      </CardContent>
    </Card>
  </div>
</template>
