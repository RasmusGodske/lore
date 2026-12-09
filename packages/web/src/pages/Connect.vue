<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { Check } from "lucide-vue-next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, post, type Dto } from "@/lib/api";
import { grantLabel, initials } from "@/lib/format";

const route = useRoute();
const requestId = computed(() => String(route.query.request ?? ""));
const req = ref<Dto<"ConnectRequestDto"> | null>(null);
const gone = ref(false);
const error = ref<string | null>(null);
const busy = ref(false);
const points = [
  "Every change it makes is committed under your email.",
  "If an administrator changes your access, the app's access changes with it.",
  "You can disconnect it any time from your page under Connected apps.",
];

onMounted(async () => {
  if (!requestId.value) { gone.value = true; return; }
  try { req.value = await get<Dto<"ConnectRequestDto">>(`/oauth/requests/${encodeURIComponent(requestId.value)}`); }
  catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 410)) gone.value = true;
    else error.value = e instanceof Error ? e.message : String(e);
  }
});

async function decide(allow: boolean) {
  busy.value = true; error.value = null;
  try { window.location.href = (await post<Dto<"RedirectDto">>(`/oauth/requests/${encodeURIComponent(requestId.value)}/decision`, { allow })).redirect_to; }
  catch (e) {
    busy.value = false;
    if (e instanceof ApiError && (e.status === 404 || e.status === 410)) gone.value = true;
    else error.value = e instanceof Error ? e.message : String(e);
  }
}
</script>

<template>
  <div class="flex min-h-svh flex-col items-center bg-muted/30 px-4 pb-12 pt-16">
    <Card class="w-full max-w-md">
      <CardContent class="flex flex-col gap-5">
        <div v-if="gone" class="flex flex-col items-center gap-3 py-4 text-center" data-testid="request-gone">
          <h1 class="text-xl font-semibold">This request has expired</h1>
          <p class="text-muted-foreground">It is no longer open, or it was already answered. Go back to the app and start connecting again.</p>
        </div>
        <Skeleton v-else-if="!req && !error" class="h-72 w-full" />
        <Alert v-else-if="!req" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
        <template v-else>
          <div class="flex items-center justify-center gap-3.5" aria-hidden="true">
            <div class="flex size-11 items-center justify-center rounded-[10px] border bg-muted text-lg font-bold">{{ req.app.slice(0, 1).toUpperCase() }}</div>
            <span class="flex gap-1"><i class="size-1 rounded-full bg-zinc-300" /><i class="size-1 rounded-full bg-zinc-300" /><i class="size-1 rounded-full bg-zinc-300" /></span>
            <div class="flex size-11 items-center justify-center rounded-[10px] bg-primary text-lg font-bold text-primary-foreground">l</div>
          </div>
          <div class="text-center">
            <h1 class="text-xl font-semibold" data-testid="connect-title">{{ req.app }} wants to use lore as you</h1>
            <p class="mt-1.5 text-muted-foreground">The app's name comes from the app itself. Only allow apps you started connecting just now.</p>
          </div>
          <div class="flex items-center gap-2.5 rounded-lg border p-2.5">
            <Avatar><AvatarFallback class="text-xs font-semibold">{{ initials(req.person) }}</AvatarFallback></Avatar>
            <div class="min-w-0 flex-1"><div class="truncate font-medium" data-testid="connect-person">{{ req.person }}</div><div v-if="req.signed_in_with" class="text-xs text-muted-foreground">Signed in with {{ req.signed_in_with }}</div></div>
            <a :href="`/signin?return=${encodeURIComponent(route.fullPath)}`" class="text-sm underline-offset-2 hover:underline">Not you?</a>
          </div>
          <div>
            <p class="mb-2 text-xs font-medium text-muted-foreground">It can reach what you can reach today</p>
            <div class="rounded-lg border" data-testid="connect-access">
              <div v-for="a in req.access" :key="a.slug" class="flex items-center gap-2.5 border-b px-3.5 py-3 last:border-b-0"><span class="flex-1 font-medium">{{ a.name }}</span><Badge variant="outline">{{ grantLabel(a.grant) }}</Badge></div>
              <div v-if="!req.access.length" class="px-3.5 py-3 text-sm text-muted-foreground">No knowledge base yet. Ask an administrator for access.</div>
            </div>
          </div>
          <ul class="flex flex-col gap-2.5 text-sm text-muted-foreground">
            <li v-for="p in points" :key="p" class="flex items-start gap-2.5"><Check class="mt-0.5 size-4 shrink-0" />{{ p }}</li>
          </ul>
          <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
          <div class="flex flex-wrap gap-2.5">
            <Button variant="outline" class="min-w-32 flex-1" :disabled="busy" @click="decide(false)">Cancel</Button>
            <Button class="min-w-32 flex-1" :disabled="busy" @click="decide(true)">Allow</Button>
          </div>
          <p class="text-center text-xs text-muted-foreground">You'll go back to the app after this.</p>
        </template>
      </CardContent>
    </Card>
  </div>
</template>
