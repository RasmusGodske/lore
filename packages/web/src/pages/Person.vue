<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { toast } from "vue-sonner";
import { Plus } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import AccessSelect, { type Level } from "@/components/AccessSelect.vue";
import NewTokenDialog from "@/components/NewTokenDialog.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { del, get, patch, post, put, type Dto } from "@/lib/api";
import { ago, dateTime, initials } from "@/lib/format";

type User = Dto<"UserDto">;
const route = useRoute();
const id = computed(() => String(route.params.id));
const user = ref<User | null>(null);
const kbs = ref<Dto<"KnowledgeBaseDto">[]>([]);
const levels = ref<Record<string, Level>>({});
const apps = ref<Dto<"AppDto">[]>([]);
const tokens = ref<Dto<"TokenDto">[]>([]);
const methodName = ref<string | null>(null);
const error = ref<string | null>(null);
const email = ref("");
const tokenLabel = ref(""); const newTokenOpen = ref(false);
const shown = ref<{ token: string } | null>(null); const shownOpen = ref(false);
const label = computed(() => user.value?.email ?? user.value?.name ?? "");
const machine = computed(() => user.value?.kind === "machine");
const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

watch(id, async () => {
  user.value = null; error.value = null;
  try {
    const u = await get<User>(`/admin/users/${id.value}`);
    const k = (await get<Dto<"KnowledgeBaseDto">[]>("/knowledge-bases")).filter((x) => !x.archived);
    const grants = await Promise.all(k.map((kb) => get<Dto<"GrantDto">[]>(`/knowledge-bases/${encodeURIComponent(kb.slug)}/grants`)));
    const l: Record<string, Level> = {};
    k.forEach((kb, i) => { l[kb.slug] = grants[i].find((g) => g.user_id === u.id)?.level ?? "none"; });
    if (u.kind === "machine") tokens.value = await get(`/admin/users/${u.id}/tokens`);
    else {
      apps.value = await get(`/admin/users/${u.id}/apps`);
      const m = u.last_sign_in_method ? await get<Dto<"MethodDto">[]>("/admin/signin-methods").catch(() => []) : [];
      methodName.value = m.find((x) => x.id === u.last_sign_in_method)?.name ?? u.last_sign_in_method;
    }
    kbs.value = k; levels.value = l; user.value = u;
  } catch (e) { error.value = e instanceof Error ? e.message : String(e); }
}, { immediate: true });

async function update(body: { admin?: boolean; disabled?: boolean; email?: string }) {
  try { user.value = await patch<User>(`/admin/users/${id.value}`, body); email.value = ""; }
  catch (e) { fail(e); }
}
async function setLevel(slug: string, level: Level) {
  const before = levels.value[slug];
  levels.value[slug] = level;
  try { if (level === "none") await del(`/knowledge-bases/${encodeURIComponent(slug)}/grants/${id.value}`); else await put(`/knowledge-bases/${encodeURIComponent(slug)}/grants/${id.value}`, { level }); }
  catch (e) { levels.value[slug] = before; fail(e); }
}
async function disconnect(a: Dto<"AppDto">) {
  try { await del(`/admin/users/${id.value}/apps/${a.id}`); apps.value = apps.value.filter((x) => x.id !== a.id); }
  catch (e) { fail(e); }
}
async function newToken() {
  try {
    const t = await post<{ token: string }>(`/admin/users/${id.value}/tokens`, { label: tokenLabel.value.trim() });
    newTokenOpen.value = false; tokenLabel.value = ""; shown.value = { token: t.token }; shownOpen.value = true;
    tokens.value = await get(`/admin/users/${id.value}/tokens`);
  } catch (e) { fail(e); }
}
async function revoke(t: Dto<"TokenDto">) {
  try { await del(`/tokens/${t.id}`); tokens.value = await get(`/admin/users/${id.value}/tokens`); }
  catch (e) { fail(e); }
}
</script>

<template>
  <PageShell :crumbs="[{ label: 'Administration' }, { label: 'People', to: '/manage/people' }, { label: label || '...' }]">
    <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <div v-else-if="!user" class="flex flex-col gap-2"><Skeleton v-for="i in 4" :key="i" class="h-12 w-full" /></div>
    <template v-else>
      <div class="flex items-center gap-4">
        <Avatar class="size-12"><AvatarFallback>{{ initials(label) }}</AvatarFallback></Avatar>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="truncate text-2xl font-semibold">{{ label }}</h1>
            <Badge :variant="user.disabled ? 'outline' : 'secondary'" data-testid="status">{{ user.disabled ? "Disabled" : "Active" }}</Badge>
            <Badge v-if="machine" variant="outline">Machine account</Badge>
          </div>
          <p class="text-sm text-muted-foreground">
            Added {{ dateTime(user.created_at) }}<template v-if="!machine"> · {{ user.last_sign_in_at ? `last signed in ${ago(user.last_sign_in_at)} with ${methodName ?? 'a sign-in method'}` : "has not signed in yet" }}</template>
          </p>
        </div>
      </div>

      <section v-if="user.needs_email" class="flex flex-col gap-2 rounded-lg border border-dashed p-4" aria-label="Needs an email">
        <h2 class="font-medium">Needs an email</h2>
        <p class="text-sm text-muted-foreground">This person came from an older version and has no email address, so they cannot sign in. Add the address they sign in with.</p>
        <form class="flex max-w-md gap-2" @submit.prevent="update({ email: email.trim() })">
          <Input v-model="email" type="email" required placeholder="name@example.com" aria-label="Email" />
          <Button type="submit" :disabled="!email.trim()">Save email</Button>
        </form>
      </section>

      <section v-if="!machine" class="flex items-center justify-between gap-4 rounded-lg border p-4">
        <div><Label for="p-admin" class="text-base">Administrator</Label><p class="text-sm text-muted-foreground">Administrators manage knowledge bases, people and settings, and can read the activity log.</p></div>
        <Switch id="p-admin" :model-value="user.admin" aria-label="Administrator" @update:model-value="(v) => update({ admin: !!v })" />
      </section>

      <section class="flex flex-col gap-2" aria-label="Knowledge bases">
        <h2 class="text-lg font-medium">Knowledge bases</h2>
        <p class="text-sm text-muted-foreground">Read lets their agents read. Read &amp; write lets their agents change files too.</p>
        <div class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>Knowledge base</TableHead><TableHead class="w-48">Access</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="kb in kbs" :key="kb.slug" :data-testid="`access-${kb.slug}`">
                <TableCell>{{ kb.name }} <span class="font-mono text-xs text-muted-foreground">{{ kb.slug }}</span></TableCell>
                <TableCell><AccessSelect :model-value="levels[kb.slug]" :label="kb.slug" @update:model-value="(v) => setLevel(kb.slug, v)" /></TableCell>
              </TableRow>
              <TableRow v-if="!kbs.length"><TableCell colspan="2" class="h-20 text-center text-muted-foreground">There are no knowledge bases yet.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </section>

      <section v-if="!machine" class="flex flex-col gap-2" aria-label="Connected apps">
        <h2 class="text-lg font-medium">Connected apps</h2>
        <p class="text-sm text-muted-foreground">Apps they connected by signing in. Disconnecting takes effect at once.</p>
        <div class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Connected</TableHead><TableHead>Last used</TableHead><TableHead class="w-px" /></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="a in apps" :key="a.id">
                <TableCell class="font-medium">{{ a.name }}</TableCell><TableCell>{{ dateTime(a.connected_at) }}</TableCell><TableCell>{{ ago(a.last_used_at) }}</TableCell>
                <TableCell class="text-right"><Button variant="outline" size="sm" @click="disconnect(a)">Disconnect</Button></TableCell>
              </TableRow>
              <TableRow v-if="!apps.length"><TableCell colspan="4" class="h-20 text-center text-muted-foreground">No apps are connected.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </section>

      <section v-else class="flex flex-col gap-2" aria-label="Tokens">
        <div class="flex items-center justify-between gap-2">
          <div><h2 class="text-lg font-medium">Tokens</h2><p class="text-sm text-muted-foreground">A token is shown once, when it is made. Revoking one takes effect at once.</p></div>
          <Button variant="outline" @click="newTokenOpen = true"><Plus class="size-4" />New token</Button>
        </div>
        <div class="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow><TableHead>Label</TableHead><TableHead>Created</TableHead><TableHead>Last used</TableHead><TableHead class="w-px" /></TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="t in tokens" :key="t.id" :class="t.revoked_at ? 'text-muted-foreground' : ''" :data-testid="`token-${t.label}`">
                <TableCell class="font-medium">{{ t.label || "(no label)" }}</TableCell><TableCell>{{ dateTime(t.created_at) }}</TableCell><TableCell>{{ ago(t.last_used_at) }}</TableCell>
                <TableCell class="text-right"><Badge v-if="t.revoked_at" variant="outline">Revoked</Badge><Button v-else variant="outline" size="sm" @click="revoke(t)">Revoke</Button></TableCell>
              </TableRow>
              <TableRow v-if="!tokens.length"><TableCell colspan="4" class="h-20 text-center text-muted-foreground">No tokens.</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </section>

      <section class="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
        <div class="max-w-xl">
          <h2 class="font-medium">{{ user.disabled ? "Enable" : "Disable" }}</h2>
          <p class="text-sm text-muted-foreground">{{ user.disabled ? "They can sign in again, and their access is as it was." : machine ? "Its tokens stop working. Its name stays in the history of everything it changed." : "Signs them out everywhere and disconnects their apps. Their email stays in the history of everything they changed." }}</p>
        </div>
        <Button v-if="user.disabled" @click="update({ disabled: false })">Enable {{ label }}</Button>
        <Button v-else variant="destructive" @click="update({ disabled: true })">Disable {{ label }}</Button>
      </section>
    </template>

    <Dialog v-model:open="newTokenOpen">
      <DialogContent class="sm:max-w-md">
        <form class="flex flex-col gap-4" @submit.prevent="newToken">
          <DialogHeader><DialogTitle>New token</DialogTitle><DialogDescription>Give it a label that says where it will be used.</DialogDescription></DialogHeader>
          <div class="flex flex-col gap-2"><Label for="t-label">Label</Label><Input id="t-label" v-model="tokenLabel" required autocomplete="off" /></div>
          <DialogFooter><Button type="button" variant="outline" @click="newTokenOpen = false">Cancel</Button><Button type="submit" :disabled="!tokenLabel.trim()">Create token</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <NewTokenDialog v-if="shown" v-model:open="shownOpen" :account="label" :token="shown.token" />
  </PageShell>
</template>
