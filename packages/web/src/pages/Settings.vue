<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { toast } from "vue-sonner";
import { Lock, Pencil, Plus, Trash2 } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import SettingField from "@/components/SettingField.vue";
import StatusLine from "@/components/StatusLine.vue";
import GatewayDialog from "@/components/GatewayDialog.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { TagsInput, TagsInputInput, TagsInputItem, TagsInputItemDelete, TagsInputItemText } from "@/components/ui/tags-input";
import { del, get, patch, post, put, type Dto } from "@/lib/api";
import { ago, bytes, dateTime } from "@/lib/format";

type Setting = Dto<"SettingDto">;
type LockState = NonNullable<Dto<"BackupStatusDto">["lock"]>;

const route = useRoute();
const router = useRouter();
const settings = ref<Setting[] | null>(null);
const drafts = reactive<Record<string, string | string[]>>({});
const loadError = ref<string | null>(null);
const backups = ref<Dto<"BackupStatusDto"> | null>(null);
const methods = ref<Dto<"MethodDto">[]>([]);
const gateways = ref<Dto<"GatewayDto">[]>([]);
const header = ref<Dto<"TrustedHeaderDto"> | null>(null);
const saving = reactive<Record<string, boolean>>({});

const by = (key: string) => settings.value?.find((s) => s.key === key);
const original = (s: Setting): string | string[] => (s.type === "list" ? [...((s.value as string[] | null) ?? [])] : s.type === "secret" ? "" : s.value == null ? "" : String(s.value));
const changed = (key: string) => { const s = by(key); return !!s && !s.locked && JSON.stringify(drafts[key]) !== JSON.stringify(original(s)); };
const anyChanged = (keys: string[]) => keys.some(changed);
const str = (key: string) => (drafts[key] as string) ?? "";

async function loadSettings(keys?: string[]) {
  const list = await get<Setting[]>("/admin/settings");
  settings.value = list;
  for (const s of list) if (!keys || keys.includes(s.key) || !(s.key in drafts)) drafts[s.key] = original(s);
}
const loadBackups = async () => { backups.value = await get("/admin/backups"); };
const loadMethods = async () => { methods.value = await get("/admin/signin-methods"); };
const loadGateways = async () => { gateways.value = await get("/admin/gateways"); };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

onMounted(async () => {
  try { await Promise.all([loadSettings(), loadBackups(), loadMethods(), loadGateways(), get<Dto<"TrustedHeaderDto">>("/admin/gateways/trusted-header").then((h) => { header.value = h; })]); }
  catch (e) { loadError.value = message(e); }
  const q = route.query;
  if (q.test) {
    if (q.test === "ok") toast.success(`Test sign-in worked${q.email ? ` as ${q.email}` : ""}.`);
    else toast.error(`Test sign-in failed${q.message ? `: ${q.message}` : "."}`);
    router.replace({ path: route.path });
    loadMethods();
  }
});

/** Saves the changed settings among `keys` (one card), all or nothing; an empty field puts the default back. */
async function save(card: string, keys: string[]) {
  const values: Record<string, unknown> = {};
  for (const k of keys) {
    if (!changed(k)) continue;
    const s = by(k)!; const d = drafts[k];
    if (s.type === "list") values[k] = d;
    else if (s.type === "number") { const n = (d as string).trim() === "" ? null : Number(d); if (n !== null && !Number.isFinite(n)) { toast.error(`${k} must be a number.`); return; } values[k] = n; }
    else values[k] = (d as string).trim() === "" ? null : (d as string).trim();
  }
  if (!Object.keys(values).length) { toast.info("Nothing to save."); return; }
  saving[card] = true;
  try { await put("/admin/settings", { values }); await loadSettings(keys); await Promise.all([loadBackups(), loadMethods()]); toast.success(`Saved ${card}.`); }
  catch (e) { toast.error(message(e)); }
  finally { saving[card] = false; }
}

// Backups
const backupKeys = ["backups.endpoint", "backups.bucket", "backups.region", "backups.access_key_id", "backups.secret_access_key", "backups.prefix", "backups.interval_hours", "backups.keep_days"];
const testing = ref(false); const running = ref(false);
const test = ref<{ ok: boolean; message: string; at: string; lock: Dto<"TestConnectionDto">["lock"] } | null>(null);
async function testConnection() {
  testing.value = true;
  try { const r = await post<Dto<"TestConnectionDto">>("/admin/backups/test"); test.value = { ok: r.ok, message: r.message, lock: r.lock, at: new Date().toISOString() }; }
  catch (e) { test.value = { ok: false, message: message(e), lock: null, at: new Date().toISOString() }; }
  finally { testing.value = false; }
}
async function backUpNow() {
  running.value = true;
  try { const r = await post<Dto<"BackupRunDto">>("/admin/backups/run"); toast.success(`Backed up ${bytes(r.bytes)}.`); }
  catch (e) { toast.error(message(e)); }
  finally { running.value = false; await loadBackups(); }
}
const lock = computed<LockState | null | undefined>(() => test.value?.lock ?? backups.value?.lock);
const lockInfo = computed(() => {
  const l = lock.value;
  if (!l) return null;
  if ("error" in l) return { tone: "idle" as const, title: "Object lock not read", text: l.error };
  if (l.enabled) return { tone: "ok" as const, title: "Object lock is on", text: `Read from the bucket: ${l.mode ?? "locked"} mode${l.days ? `, ${l.days} days` : l.years ? `, ${l.years} years` : ""}. lore only checks it; the deploy guide sets it up.` };
  return { tone: "warn" as const, title: "Object lock is off", text: l.warning ?? "Backups in this bucket can be deleted. Turn on object lock on the bucket so they cannot." };
});

// Signing in
const domainKeys = ["signing_in.allowed_domains"];
const domains = computed({ get: () => (drafts["signing_in.allowed_domains"] as string[]) ?? [], set: (v) => { drafts["signing_in.allowed_domains"] = v; } });
async function toggleMethod(m: Dto<"MethodDto">, on: boolean) {
  try { await patch(`/admin/signin-methods/${encodeURIComponent(m.id)}`, { enabled: on }); toast.success(`${m.name} turned ${on ? "on" : "off"}.`); }
  catch (e) { toast.error(message(e)); }
  await loadMethods();
}
const removing = ref<Dto<"MethodDto"> | null>(null);
const removeOpen = ref(false);
const askRemove = (m: Dto<"MethodDto">) => { removing.value = m; removeOpen.value = true; };
async function removeMethod() {
  const m = removing.value;
  if (!m) return;
  try { await del(`/admin/signin-methods/${encodeURIComponent(m.id)}`); toast.success(`${m.name} removed.`); }
  catch (e) { toast.error(message(e)); }
  await loadMethods();
}
const kindLabel = (k: string) => ({ google: "Google", authentik: "Authentik", entra: "Microsoft Entra ID", oidc: "OpenID Connect" } as Record<string, string>)[k] ?? k;

// Gateways
const gatewayOpen = ref(false); const editing = ref<Dto<"GatewayDto"> | null>(null);
const openGateway = (g: Dto<"GatewayDto"> | null) => { editing.value = g; gatewayOpen.value = true; };
const removingGateway = ref<Dto<"GatewayDto"> | null>(null);
const removeGatewayOpen = ref(false);
const askRemoveGateway = (g: Dto<"GatewayDto">) => { removingGateway.value = g; removeGatewayOpen.value = true; };
async function toggleGateway(g: Dto<"GatewayDto">, on: boolean) {
  try { await patch(`/admin/gateways/${encodeURIComponent(g.id)}`, { enabled: on }); } catch (e) { toast.error(message(e)); }
  await loadGateways();
}
async function removeGateway() {
  const g = removingGateway.value;
  if (!g) return;
  try { await del(`/admin/gateways/${encodeURIComponent(g.id)}`); toast.success(`${g.name} removed.`); } catch (e) { toast.error(message(e)); }
  await loadGateways();
}
const crumbs = [{ label: "Administration" }, { label: "Settings" }];
</script>

<template>
  <PageShell :crumbs="crumbs">
    <div class="flex flex-col gap-6">
      <div><h1 class="text-2xl font-semibold">Settings</h1><p class="mt-1 text-sm text-muted-foreground">Everything can be set on this page. A value set by an environment variable takes priority: it shows here locked, with the variable's name, and changes only in the environment.</p></div>
      <Alert v-if="loadError" variant="destructive"><AlertDescription>{{ loadError }}</AlertDescription></Alert>
      <div v-else-if="!settings" class="flex flex-col gap-3"><Skeleton class="h-64 w-full" /><Skeleton class="h-48 w-full" /></div>
      <template v-else>
        <!-- Backups -->
        <Card data-testid="card-backups">
          <CardHeader>
            <CardTitle>Backups</CardTitle>
            <CardDescription>Every knowledge base, with its full history, copied to an S3 bucket.</CardDescription>
            <CardAction class="flex gap-2">
              <Button variant="outline" size="sm" :disabled="testing" @click="testConnection">{{ testing ? "Testing..." : "Test connection" }}</Button>
              <Button variant="outline" size="sm" :disabled="running || !backups?.configured" @click="backUpNow">{{ running ? "Backing up..." : "Back up now" }}</Button>
            </CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-5">
            <div class="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4" data-testid="backup-status">
              <StatusLine v-if="test" :tone="test.ok ? 'ok' : 'bad'" :title="test.ok ? 'Connection works' : 'Connection failed'">{{ test.message }} (tested {{ dateTime(test.at) }}). Tests use the saved values.</StatusLine>
              <StatusLine v-else :tone="backups?.configured ? 'idle' : 'warn'" :title="backups?.configured ? 'Not tested here yet' : 'Backups are not set up'">{{ backups?.configured ? "Test connection writes, reads and removes a small file." : "Fill in the bucket and keys, save, then test the connection." }}</StatusLine>
              <StatusLine v-if="backups?.last_backup" tone="ok" title="Last backup worked">{{ ago(backups.last_backup.at) }} · {{ bytes(backups.last_backup.bytes) }}</StatusLine>
              <StatusLine v-else tone="idle" title="No backup yet" />
              <StatusLine v-if="backups?.last_failure && (!backups.last_backup || backups.last_failure.at > backups.last_backup.at)" tone="bad" title="Last backup failed">{{ ago(backups.last_failure.at) }}: {{ backups.last_failure.message }}</StatusLine>
              <StatusLine v-if="lockInfo" :tone="lockInfo.tone" :title="lockInfo.title"><span data-testid="lock-text">{{ lockInfo.text }}</span></StatusLine>
              <StatusLine v-else tone="idle" title="Object lock not read yet">Test connection reads it from the bucket.</StatusLine>
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <SettingField v-for="[k, label] in [['backups.endpoint', 'Endpoint'], ['backups.bucket', 'Bucket'], ['backups.region', 'Region'], ['backups.access_key_id', 'Access key ID'], ['backups.secret_access_key', 'Secret key'], ['backups.prefix', 'Key prefix']]" :key="k" :setting="by(k)!" :label="label" :model-value="str(k)" @update:model-value="drafts[k] = $event" />
              <SettingField :setting="by('backups.interval_hours')!" label="Back up every" unit="hours" :model-value="str('backups.interval_hours')" @update:model-value="drafts['backups.interval_hours'] = $event" />
              <SettingField :setting="by('backups.keep_days')!" label="Keep backups for" unit="days" help="Keep it no shorter than the bucket's lock." :model-value="str('backups.keep_days')" @update:model-value="drafts['backups.keep_days'] = $event" />
            </div>
          </CardContent>
          <CardFooter class="justify-end"><Button :disabled="saving.backups || !anyChanged(backupKeys)" @click="save('backups', backupKeys)">Save backups</Button></CardFooter>
        </Card>

        <!-- Signing in -->
        <Card data-testid="card-signing-in">
          <CardHeader>
            <CardTitle>Signing in</CardTitle>
            <CardDescription>The ways people can sign in. Each shows its last sign-in, so you can see that it works.</CardDescription>
            <CardAction><Button size="sm" as-child><RouterLink to="/manage/settings/sign-in/new"><Plus />Add sign-in method</RouterLink></Button></CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-5">
            <ul class="divide-y rounded-lg border">
              <li v-for="m in methods" :key="m.id" class="flex flex-wrap items-center gap-3 px-4 py-3" :data-method="m.name" :data-locked="m.from_env || undefined">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2 font-medium">{{ m.name }}
                    <Badge v-if="m.from_env" variant="secondary" class="gap-1"><Lock class="size-3" />Set in the environment</Badge>
                    <Badge v-if="m.needs_reentry" variant="destructive">Secret needs replacing</Badge>
                  </div>
                  <div class="text-sm text-muted-foreground">{{ kindLabel(m.kind) }} · {{ m.from_env ? "set by environment variables" : "set here" }}</div>
                  <div class="text-sm" :class="m.last_success_at ? '' : 'text-muted-foreground'">{{ m.last_success_at ? `Last sign-in ${ago(m.last_success_at)}` : "No sign-in yet" }}</div>
                </div>
                <div class="flex items-center gap-2">
                  <Switch :model-value="m.enabled" :disabled="m.from_env" :aria-label="`${m.name} on`" @update:model-value="toggleMethod(m, $event)" />
                  <Button v-if="!m.from_env" variant="ghost" size="sm" as-child><RouterLink :to="`/manage/settings/sign-in/${encodeURIComponent(m.id)}`"><Pencil />Edit</RouterLink></Button>
                  <Button v-if="!m.from_env" variant="ghost" size="sm" :aria-label="`Remove ${m.name}`" @click="askRemove(m)"><Trash2 />Remove</Button>
                </div>
              </li>
              <li class="flex flex-wrap items-center gap-3 px-4 py-3">
                <div class="flex-1"><div class="font-medium">Tokens</div><div class="text-sm text-muted-foreground">For machine accounts only. Created under People.</div></div>
              </li>
            </ul>
            <div class="flex flex-col gap-2" data-setting="signing_in.allowed_domains" :data-locked="by('signing_in.allowed_domains')?.locked || undefined">
              <Label for="allowed-domains">Allowed email domains</Label>
              <TagsInput id="allowed-domains" v-model="domains" add-on-blur :disabled="by('signing_in.allowed_domains')?.locked" :class="by('signing_in.allowed_domains')?.locked ? 'bg-muted/50' : ''">
                <TagsInputItem v-for="d in domains" :key="d" :value="d"><TagsInputItemText /><TagsInputItemDelete /></TagsInputItem>
                <TagsInputInput placeholder="example.com" aria-label="Add an email domain" />
              </TagsInput>
              <p class="text-xs text-muted-foreground"><template v-if="by('signing_in.allowed_domains')?.locked">Set by {{ by('signing_in.allowed_domains')?.env_name }}. Change it in the environment. </template>Optional. When set, only addresses on these domains can be added or sign in. People must still be on the list.</p>
            </div>
          </CardContent>
          <CardFooter class="justify-end"><Button :disabled="saving.signing || !anyChanged(domainKeys)" @click="save('signing', domainKeys)">Save signing in</Button></CardFooter>
        </Card>

        <!-- Gateways -->
        <Card data-testid="card-gateways">
          <CardHeader>
            <CardTitle>Gateways</CardTitle>
            <CardDescription>For agents that reach lore through a gateway that already signed people in, such as an MCP gateway. The gateway passes on each person's own token, and lore checks it itself. People must still be on the People list.</CardDescription>
            <CardAction><Button size="sm" @click="openGateway(null)"><Plus />Add gateway</Button></CardAction>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <ul class="divide-y rounded-lg border">
              <li v-for="g in gateways" :key="g.id" class="flex flex-wrap items-center gap-3 px-4 py-3" :data-gateway="g.name">
                <div class="min-w-0 flex-1"><div class="font-medium">{{ g.name }}</div><div class="break-all text-sm text-muted-foreground">Passes on the person's token · issuer {{ g.issuer }} · audience {{ g.audience }}</div></div>
                <div class="flex items-center gap-2">
                  <Switch :model-value="g.enabled" :aria-label="`${g.name} on`" @update:model-value="toggleGateway(g, $event)" />
                  <Button variant="ghost" size="sm" @click="openGateway(g)"><Pencil />Edit</Button>
                  <Button variant="ghost" size="sm" :aria-label="`Remove ${g.name}`" @click="askRemoveGateway(g)"><Trash2 />Remove</Button>
                </div>
              </li>
              <li v-if="!gateways.length" class="px-4 py-3 text-sm text-muted-foreground">No gateway yet.</li>
              <li class="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="trusted-header">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 font-medium">Header from trusted addresses <Badge variant="secondary" class="gap-1"><Lock class="size-3" />Only in the environment</Badge></div>
                  <div class="text-sm text-muted-foreground">Set with {{ (header?.env_names ?? []).join(" and ") }} · for a private network only<template v-if="header?.enabled"> · header <span class="font-mono">{{ header.header }}</span> from {{ header.proxies.join(", ") }}</template></div>
                </div>
                <Badge :variant="header?.enabled ? 'default' : 'outline'">{{ header?.enabled ? "On" : "Off" }}</Badge>
              </li>
            </ul>
          </CardContent>
        </Card>

        <!-- Sessions and activity -->
        <Card data-testid="card-sessions">
          <CardHeader><CardTitle>Sessions and the activity log</CardTitle></CardHeader>
          <CardContent class="grid gap-4 sm:grid-cols-2">
            <SettingField :setting="by('sessions.idle_minutes')!" label="Close an idle session after" unit="minutes" help="Its changes are committed when it closes." :model-value="str('sessions.idle_minutes')" @update:model-value="drafts['sessions.idle_minutes'] = $event" />
            <SettingField :setting="by('activity.retention_days')!" label="Keep the activity log for" unit="days" help="Sessions stay listed as long as their activity is kept." :model-value="str('activity.retention_days')" @update:model-value="drafts['activity.retention_days'] = $event" />
          </CardContent>
          <CardFooter class="justify-end"><Button :disabled="saving.sessions || !anyChanged(['sessions.idle_minutes', 'activity.retention_days'])" @click="save('sessions', ['sessions.idle_minutes', 'activity.retention_days'])">Save sessions</Button></CardFooter>
        </Card>

        <!-- Server address -->
        <Card data-testid="card-server">
          <CardHeader><CardTitle>Server address</CardTitle><CardDescription>The address people and sign-in providers reach this server at. Redirect addresses are made from it.</CardDescription></CardHeader>
          <CardContent><SettingField :setting="by('server.public_url')!" label="Public address" placeholder="https://lore.example.com" :model-value="str('server.public_url')" @update:model-value="drafts['server.public_url'] = $event" /></CardContent>
          <CardFooter class="justify-end"><Button :disabled="saving.server || !anyChanged(['server.public_url'])" @click="save('server', ['server.public_url'])">Save address</Button></CardFooter>
        </Card>
      </template>
    </div>

    <GatewayDialog v-model:open="gatewayOpen" :gateway="editing" @saved="loadGateways" />
    <AlertDialog v-model:open="removeOpen">
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Remove {{ removing?.name }}?</AlertDialogTitle><AlertDialogDescription>People can no longer sign in with it. Nobody is removed from the People list.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction @click="removeMethod">Remove</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog v-model:open="removeGatewayOpen">
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Remove {{ removingGateway?.name }}?</AlertDialogTitle><AlertDialogDescription>Calls that come through this gateway are refused from now on.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction @click="removeGateway">Remove</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </PageShell>
</template>
