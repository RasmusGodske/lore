<script setup lang="ts">
import { computed, ref } from "vue";
import { toast } from "vue-sonner";
import { Unplug } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { del, get, type Dto } from "@/lib/api";
import { ago, grantLabel } from "@/lib/format";
import { useSession } from "@/composables/session";

const { me, knowledgeBases, load } = useSession();
const apps = ref<Dto<"AppDto">[] | null>(null);
const error = ref<string | null>(null);
const busy = ref<string | null>(null);
const access = computed(() => knowledgeBases.value.filter((k) => !k.archived && k.grant));

load(true).catch(() => undefined);
const loadApps = () => get<Dto<"AppDto">[]>("/me/apps").then((a) => (apps.value = a), (e) => { error.value = e instanceof Error ? e.message : String(e); });
loadApps();

async function disconnect(a: Dto<"AppDto">) {
  busy.value = a.id;
  try { await del(`/me/apps/${encodeURIComponent(a.id)}`); toast.success(`Disconnected ${a.name}`); await loadApps(); }
  catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = null; }
}
</script>

<template>
  <PageShell :crumbs="[{ label: 'Account' }]">
    <div v-if="me" class="flex flex-col gap-1">
      <h1 class="text-xl font-semibold">{{ me.user }}</h1>
      <p class="text-sm text-muted-foreground">{{ me.email }}<Badge v-if="me.admin" variant="secondary" class="ml-2">Administrator</Badge></p>
    </div>

    <Card>
      <CardHeader><CardTitle>Your access</CardTitle><CardDescription>The knowledge bases you can reach. An administrator changes this.</CardDescription></CardHeader>
      <CardContent>
        <div class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>Knowledge base</TableHead><TableHead>Slug</TableHead><TableHead>Access</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="k in access" :key="k.id">
                <TableCell><RouterLink :to="`/k/${k.slug}`" class="font-medium hover:underline">{{ k.name }}</RouterLink></TableCell>
                <TableCell class="font-mono text-xs text-muted-foreground">{{ k.slug }}</TableCell>
                <TableCell>{{ grantLabel(k.grant) }}</TableCell>
              </TableRow>
              <TableRow v-if="!access.length"><TableCell colspan="3" class="h-20 text-center text-muted-foreground">You have no access to any knowledge base yet.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Connected apps</CardTitle>
        <CardDescription>Apps act only as you. lore checks your current access on every call, so disabling you or removing a grant stops your apps at once.</CardDescription>
      </CardHeader>
      <CardContent>
        <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
        <Skeleton v-else-if="!apps" class="h-10 w-full" />
        <div v-else class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>App</TableHead><TableHead>Connected</TableHead><TableHead>Last used</TableHead><TableHead class="w-px" /></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="a in apps" :key="a.id" :data-testid="`app-${a.id}`">
                <TableCell class="font-medium">{{ a.name }}</TableCell>
                <TableCell class="text-muted-foreground">{{ ago(a.connected_at) }}</TableCell>
                <TableCell class="text-muted-foreground">{{ a.last_used_at ? ago(a.last_used_at) : "never" }}</TableCell>
                <TableCell class="text-right"><Button variant="outline" size="sm" :disabled="busy === a.id" :aria-label="`Disconnect ${a.name}`" @click="disconnect(a)"><Unplug class="size-4" /> Disconnect</Button></TableCell>
              </TableRow>
              <TableRow v-if="!apps.length"><TableCell colspan="4" class="h-20 text-center text-muted-foreground">No apps are connected.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  </PageShell>
</template>
