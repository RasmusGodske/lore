<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { Bot, Plus } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import AddPersonDialog from "@/components/AddPersonDialog.vue";
import AddMachineDialog from "@/components/AddMachineDialog.vue";
import NewTokenDialog from "@/components/NewTokenDialog.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get, type Dto } from "@/lib/api";
import { ago, initials } from "@/lib/format";

const router = useRouter();
type User = Dto<"UserDto">;
const users = ref<User[] | null>(null);
const kbs = ref<Dto<"KnowledgeBaseDto">[]>([]);
const access = ref<Record<string, string[]>>({}); // user id -> names of the knowledge bases they reach
const methods = ref<Record<string, string>>({});
const error = ref<string | null>(null);
const addPerson = ref(false); const addMachine = ref(false);
const token = ref<{ account: string; token: string } | null>(null); const tokenOpen = ref(false);

async function load() {
  try {
    const [u, k, m] = await Promise.all([get<User[]>("/admin/users"), get<Dto<"KnowledgeBaseDto">[]>("/knowledge-bases"), get<Dto<"MethodDto">[]>("/admin/signin-methods").catch(() => [])]);
    kbs.value = k.filter((x) => !x.archived);
    methods.value = Object.fromEntries(m.map((x) => [x.id, x.name]));
    const grants = await Promise.all(kbs.value.map((kb) => get<Dto<"GrantDto">[]>(`/knowledge-bases/${encodeURIComponent(kb.slug)}/grants`).then((g) => [kb, g] as const)));
    const a: Record<string, string[]> = {};
    for (const [kb, g] of grants) for (const x of g) (a[x.user_id] ??= []).push(kb.name);
    access.value = a; users.value = u;
  } catch (e) { error.value = e instanceof Error ? e.message : String(e); }
}
onMounted(load);

const rows = computed(() => [...(users.value ?? [])].sort((a, b) => Number(a.disabled) - Number(b.disabled) || (a.email ?? a.name).localeCompare(b.email ?? b.name)));
const label = (u: User) => u.email ?? u.name;
const status = (u: User) => (u.disabled ? "Disabled" : u.needs_email ? "Needs an email" : u.kind === "person" && !u.last_sign_in_at ? "Added" : "Active");
const via = (u: User) => (u.kind === "machine" ? "Token" : u.last_sign_in_method ? methods.value[u.last_sign_in_method] ?? u.last_sign_in_method : "Not signed in yet");
const open = (u: User) => router.push(`/manage/people/${u.id}`);

async function added(u: User) { await load(); router.push(`/manage/people/${u.id}`); }
async function created(u: User, t: string) { token.value = { account: u.name, token: t }; tokenOpen.value = true; await load(); }
</script>

<template>
  <PageShell :crumbs="[{ label: 'Administration' }, { label: 'People' }]" wide>
    <template #actions>
      <Button variant="outline" @click="addMachine = true"><Bot class="size-4" />Add machine account</Button>
      <Button @click="addPerson = true"><Plus class="size-4" />Add person</Button>
    </template>
    <div class="flex max-w-6xl flex-col gap-4">
      <h1 class="text-2xl font-semibold">People</h1>
      <p class="text-sm text-muted-foreground">Only the people on this list can sign in. Add someone by their email address; they sign in with any method the server has turned on, as long as the address matches.</p>
      <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
      <div v-else-if="!users" class="flex flex-col gap-2"><Skeleton v-for="i in 4" :key="i" class="h-12 w-full" /></div>
      <div v-else class="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Signs in with</TableHead><TableHead>Knowledge bases</TableHead><TableHead>Last active</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            <TableRow v-for="u in rows" :key="u.id" class="cursor-pointer" :class="u.disabled ? 'text-muted-foreground opacity-60' : ''" :data-testid="`person-${label(u)}`" @click="open(u)">
              <TableCell>
                <div class="flex items-center gap-3">
                  <Avatar class="size-8"><AvatarFallback class="text-xs">{{ initials(label(u)) }}</AvatarFallback></Avatar>
                  <RouterLink :to="`/manage/people/${u.id}`" class="font-medium hover:underline" @click.stop>{{ label(u) }}</RouterLink>
                  <Badge v-if="u.admin" variant="secondary">Admin</Badge><Badge v-if="u.kind === 'machine'" variant="outline">Machine</Badge>
                </div>
              </TableCell>
              <TableCell>{{ via(u) }}</TableCell>
              <TableCell class="max-w-xs truncate">{{ access[u.id]?.join(", ") || "None" }}</TableCell>
              <TableCell class="whitespace-nowrap">{{ ago(u.last_sign_in_at) }}</TableCell>
              <TableCell><Badge :variant="u.disabled || u.needs_email ? 'outline' : 'secondary'">{{ status(u) }}</Badge></TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>
    <AddPersonDialog v-model:open="addPerson" @added="added" />
    <AddMachineDialog v-model:open="addMachine" :knowledge-bases="kbs" @created="created" />
    <NewTokenDialog v-if="token" v-model:open="tokenOpen" :account="token.account" :token="token.token" created />
  </PageShell>
</template>
