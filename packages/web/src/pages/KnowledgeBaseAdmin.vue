<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { toast } from "vue-sonner";
import { Archive, ArchiveRestore, Plus, Trash2, TriangleAlert } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import MarkdownView from "@/components/MarkdownView.vue";
import DeleteKnowledgeBaseDialog from "@/components/DeleteKnowledgeBaseDialog.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, del, get, patch, post, put, qs, type Dto } from "@/lib/api";
import { ago } from "@/lib/format";
import { useSession } from "@/composables/session";

type Level = "read" | "write";
const route = useRoute();
const router = useRouter();
const { load } = useSession();
const slug = computed(() => String(route.params.slug));
const base = computed(() => `/knowledge-bases/${encodeURIComponent(slug.value)}`);
const kb = ref<Dto<"KnowledgeBaseDto"> | null>(null);
const grants = ref<Dto<"GrantDto">[]>([]);
const people = ref<Dto<"UserDto">[]>([]);
const attention = ref<Dto<"SessionPageDto">["items"]>([]);
const error = ref<string | null>(null);
const name = ref(""); const description = ref(""); const preview = ref(false);
const addId = ref(""); const addLevel = ref<Level>("read");
const deleting = ref(false); const busy = ref(false);

const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
const dirty = computed(() => !!kb.value && (name.value !== kb.value.name || description.value !== kb.value.description));
const candidates = computed(() => people.value.filter((p) => p.kind === "person" && !p.disabled && !grants.value.some((g) => g.user_id === p.id)));

async function loadKb() {
  const list = await get<Dto<"KnowledgeBaseDto">[]>("/knowledge-bases");
  const found = list.find((k) => k.slug === slug.value);
  if (!found) throw new ApiError(404, null, "There is no knowledge base with this slug.");
  kb.value = found; name.value = found.name; description.value = found.description;
}
async function loadGrants() { grants.value = await get(`${base.value}/grants`); }
async function loadAttention() { attention.value = (await get<Dto<"SessionPageDto">>(`/sessions/search${qs({ scope: "all", kb: slug.value, changes: "unmerged" })}`)).items; }

watch(slug, async () => {
  kb.value = null; error.value = null;
  try {
    await Promise.all([loadKb(), loadGrants(), loadAttention(), get<Dto<"UserDto">[]>("/admin/users").then((u) => (people.value = u))]);
  } catch (e) { error.value = e instanceof Error ? e.message : String(e); }
}, { immediate: true });

async function run(fn: () => Promise<unknown>, done?: string) {
  busy.value = true;
  try { await fn(); if (done) toast.success(done); } catch (e) { fail(e); } finally { busy.value = false; }
}
const save = () => run(async () => { await patch(base.value, { name: name.value.trim(), description: description.value }); await loadKb(); await load(true); }, "Saved");
const setLevel = (g: Dto<"GrantDto">, level: Level) => run(async () => { await put(`${base.value}/grants/${g.user_id}`, { level }); await loadGrants(); }, `${g.user} now has ${level === "write" ? "read & write" : "read"} access`);
const removeGrant = (g: Dto<"GrantDto">) => run(async () => { await del(`${base.value}/grants/${g.user_id}`); await loadGrants(); }, `Removed ${g.user}`);
const addGrant = () => run(async () => { await put(`${base.value}/grants/${addId.value}`, { level: addLevel.value }); addId.value = ""; await loadGrants(); }, "Access given");
const setArchived = (on: boolean) => run(async () => { await post(`${base.value}/${on ? "archive" : "unarchive"}`); await loadKb(); await load(true); }, on ? "Archived" : "Restored");
const remove = () => run(async () => {
  await del(`${base.value}${qs({ confirm: slug.value })}`);
  await load(true); deleting.value = false; toast.success("Deleted");
  router.push("/manage/knowledge-bases");
});

const crumbs = computed(() => [{ label: "Knowledge bases", to: "/manage/knowledge-bases" }, { label: kb.value?.name ?? slug.value }]);
</script>

<template>
  <PageShell :crumbs="crumbs">
    <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <div v-else-if="!kb" class="flex flex-col gap-2"><Skeleton v-for="i in 4" :key="i" class="h-10 w-full" /></div>
    <template v-else>
      <div class="flex items-center gap-3"><h1 class="text-xl font-semibold">{{ kb.name }}</h1><Badge v-if="kb.archived" variant="secondary">Archived</Badge></div>

      <Alert v-if="attention.length" variant="destructive" data-testid="attention">
        <TriangleAlert class="size-4" />
        <AlertTitle>Changes needing attention</AlertTitle>
        <AlertDescription>
          <p>These sessions ended with changes that conflicted. Their commits are kept on a side branch. The person whose session it was, or you, can ask an agent to open a session on that branch and fix it.</p>
          <ul class="mt-2 flex flex-col gap-1">
            <li v-for="s in attention" :key="s.id">
              <RouterLink :to="`/my/sessions/${s.id}`" class="font-mono underline underline-offset-4">{{ s.id }}</RouterLink>
              <span class="text-foreground"> {{ s.purpose }}</span>, {{ s.user_email }}<span v-if="s.closed_at">, {{ ago(s.closed_at) }}</span>
              <span class="ml-2 font-mono text-xs">{{ s.unmerged_branch }}</span>
            </li>
          </ul>
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader><CardTitle>General</CardTitle><CardDescription>The name and description agents see when they choose where to work.</CardDescription></CardHeader>
        <CardContent>
          <form class="flex flex-col gap-4" @submit.prevent="dirty && save()">
            <div class="flex flex-col gap-2"><Label for="kb-name">Name</Label><Input id="kb-name" v-model="name" /></div>
            <div class="flex flex-col gap-2"><Label for="kb-slug">Slug</Label><Input id="kb-slug" :model-value="kb.slug" readonly class="font-mono" /><p class="text-xs text-muted-foreground">The slug is fixed once the knowledge base is created.</p></div>
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between"><Label for="kb-desc">Description (markdown)</Label><Button type="button" variant="ghost" size="sm" @click="preview = !preview">{{ preview ? "Edit" : "Preview" }}</Button></div>
              <Textarea v-if="!preview" id="kb-desc" v-model="description" rows="6" />
              <div v-else class="rounded-md border p-3" aria-label="Preview"><MarkdownView :source="description" :slug="kb.slug" dir="" /></div>
            </div>
            <div><Button type="submit" :disabled="!dirty || !name.trim() || busy">Save changes</Button></div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Access</CardTitle><CardDescription>Administrators can always read every knowledge base. Everyone else needs a grant here.</CardDescription></CardHeader>
        <CardContent class="flex flex-col gap-4">
          <div class="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Access</TableHead><TableHead class="w-px" /></TableRow></TableHeader>
              <TableBody>
                <TableRow v-for="g in grants" :key="g.user_id" :data-testid="`grant-${g.user}`">
                  <TableCell class="font-medium">{{ g.user }}</TableCell>
                  <TableCell>
                    <Select :model-value="g.level" :disabled="busy" @update:model-value="(v) => v && v !== g.level && setLevel(g, v as Level)">
                      <SelectTrigger class="w-44" :aria-label="`Access for ${g.user}`"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="read">Read</SelectItem><SelectItem value="write">Read &amp; write</SelectItem></SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell class="text-right"><Button variant="ghost" size="sm" :disabled="busy" @click="removeGrant(g)"><Trash2 class="size-4" /> Remove</Button></TableCell>
                </TableRow>
                <TableRow v-if="!grants.length"><TableCell colspan="3" class="h-20 text-center text-muted-foreground">Nobody has been given access yet.</TableCell></TableRow>
              </TableBody>
            </Table>
          </div>
          <form class="flex flex-wrap items-end gap-3" @submit.prevent="addId && addGrant()">
            <div class="flex flex-col gap-2">
              <Label>Add a person</Label>
              <Select v-model="addId">
                <SelectTrigger class="w-72" aria-label="Person to add"><SelectValue placeholder="Choose a person" /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="p in candidates" :key="p.id" :value="p.id">{{ p.email ?? p.name }}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Select v-model="addLevel">
              <SelectTrigger class="w-44" aria-label="Access to give"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="read">Read</SelectItem><SelectItem value="write">Read &amp; write</SelectItem></SelectContent>
            </Select>
            <Button type="submit" :disabled="!addId || busy"><Plus class="size-4" /> Add</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ kb.archived ? "Archived" : "Archive" }}</CardTitle>
          <CardDescription v-if="!kb.archived">An archived knowledge base is hidden from the sidebar and closed to new sessions. You can restore it, or delete it once it is archived.</CardDescription>
          <CardDescription v-else>This knowledge base is closed to new sessions and hidden from the sidebar. Restore it, or delete it for good.</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-wrap gap-3">
          <Button v-if="!kb.archived" variant="outline" :disabled="busy" @click="setArchived(true)"><Archive class="size-4" /> Archive</Button>
          <template v-else>
            <Button variant="outline" :disabled="busy" @click="setArchived(false)"><ArchiveRestore class="size-4" /> Restore</Button>
            <Button variant="destructive" :disabled="busy" @click="deleting = true"><Trash2 class="size-4" /> Delete</Button>
          </template>
        </CardContent>
      </Card>
      <DeleteKnowledgeBaseDialog v-model:open="deleting" :slug="kb.slug" :name="kb.name" :busy="busy" @confirm="remove" />
    </template>
  </PageShell>
</template>
