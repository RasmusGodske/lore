<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { toast } from "vue-sonner";
import { Check, Copy } from "lucide-vue-next";
import PageShell from "@/components/PageShell.vue";
import SigninGuide from "@/components/SigninGuide.vue";
import StatusLine from "@/components/StatusLine.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Stepper, StepperIndicator, StepperItem, StepperSeparator, StepperTitle } from "@/components/ui/stepper";
import { del, get, patch, post, type Dto } from "@/lib/api";

type Kind = "google" | "authentik" | "entra" | "oidc";
const providers: { kind: Kind; name: string; hint: string }[] = [
  { kind: "google", name: "Google", hint: "Google accounts or a Workspace" },
  { kind: "authentik", name: "Authentik", hint: "Your own Authentik server" },
  { kind: "entra", name: "Microsoft Entra ID", hint: "Microsoft 365 accounts" },
  { kind: "oidc", name: "Other OpenID Connect", hint: "Any provider that speaks OpenID Connect" },
];
const route = useRoute();
const router = useRouter();
const id = computed(() => String(route.params.id));
const isNew = computed(() => id.value === "new");

const loading = ref(!isNew.value);
const problem = ref<string | null>(null);
const existing = ref<Dto<"MethodDto"> | null>(null);
const step = ref(1);
const kind = ref<Kind>("google");
const name = ref("Google");
const clientId = ref(""); const clientSecret = ref(""); const replacing = ref(false);
const issuer = ref(""); const internal = ref("");
const created = ref<string | null>(null); // the id of the method once "Try it" saved it, turned off
const checked = ref<{ ok: boolean; message: string } | null>(null);
const checking = ref(false); const saving = ref(false); const copied = ref(false);

watch([issuer, internal, kind], () => { checked.value = null; });
const issuerHint = computed(() => (kind.value === "entra" ? "https://login.microsoftonline.com/TENANT-ID/v2.0" : "https://auth.example.com/application/o/lore/"));
const redirect = computed(() => existing.value?.redirect_uri ?? `${location.origin}/auth/callback`);
const provider = computed(() => providers.find((p) => p.kind === kind.value)!);
const needsIssuer = computed(() => kind.value !== "google");
const secretOk = computed(() => !!clientSecret.value || (!!existing.value && !replacing.value));
const valuesOk = computed(() => !!name.value.trim() && !!clientId.value.trim() && secretOk.value && (!needsIssuer.value || !!issuer.value.trim()));
const issuerForCheck = computed(() => (kind.value === "google" ? "https://accounts.google.com" : issuer.value.trim()));

function choose(k: Kind) { kind.value = k; name.value = providers.find((p) => p.kind === k)!.name === "Other OpenID Connect" ? "" : providers.find((p) => p.kind === k)!.name; checked.value = null; }

onMounted(async () => {
  if (isNew.value) return;
  try {
    const m = (await get<Dto<"MethodDto">[]>("/admin/signin-methods")).find((x) => x.id === id.value);
    if (!m) { problem.value = "There is no such sign-in method."; return; }
    existing.value = m;
    kind.value = m.kind as Kind; name.value = m.name; clientId.value = m.client_id; issuer.value = m.issuer ?? ""; internal.value = m.internal_address ?? "";
    step.value = 3;
  } catch (e) { problem.value = e instanceof Error ? e.message : String(e); }
  finally { loading.value = false; }
});

function cancelReplace() { replacing.value = false; clientSecret.value = ""; }
async function copy() { await navigator.clipboard?.writeText(redirect.value).catch(() => {}); copied.value = true; setTimeout(() => { copied.value = false; }, 2000); }
async function check() {
  checking.value = true; checked.value = null;
  try { checked.value = await post<Dto<"CheckResultDto">>("/admin/signin-methods/check", { issuer: issuerForCheck.value, ...(internal.value.trim() ? { internal_address: internal.value.trim() } : {}) }); }
  catch (e) { checked.value = { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  finally { checking.value = false; }
}

const fields = () => ({
  name: name.value.trim(), client_id: clientId.value.trim(),
  ...(needsIssuer.value ? { issuer: issuer.value.trim() } : {}),
  ...(clientSecret.value ? { client_secret: clientSecret.value } : {}),
});
/** Saves the method (creating it, or changing what is there); `enabled` is what the person chose. */
async function persist(enabled: boolean): Promise<string> {
  const target = existing.value?.id ?? created.value;
  if (target) { await patch(`/admin/signin-methods/${encodeURIComponent(target)}`, { ...fields(), internal_address: internal.value.trim() || null, enabled }); return target; }
  const m = await post<Dto<"MethodDto">>("/admin/signin-methods", { kind: kind.value, ...fields(), ...(internal.value.trim() ? { internal_address: internal.value.trim() } : {}), enabled });
  created.value = m.id; return m.id;
}
async function save(enabled: boolean) {
  saving.value = true;
  try { await persist(enabled); toast.success(`${name.value.trim()} saved${enabled ? " and turned on" : ", turned off"}.`); router.push("/manage/settings"); }
  catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { saving.value = false; }
}
/** A test sign-in needs the method on the server: it is saved turned off first, and Save decides afterwards. */
async function tryIt() {
  saving.value = true;
  try { const target = await persist(existing.value?.enabled ?? false); window.open(`/admin/signin-methods/${encodeURIComponent(target)}/test`, "_blank"); toast.info("A test sign-in opened in a new tab."); }
  catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { saving.value = false; }
}
async function cancel() {
  if (created.value) await del(`/admin/signin-methods/${encodeURIComponent(created.value)}`).catch(() => {});
  router.push("/manage/settings");
}
const crumbs = computed(() => [{ label: "Administration" }, { label: "Settings", to: "/manage/settings" }, { label: isNew.value ? "Add a sign-in method" : "Edit sign-in method" }]);
const titles = ["Provider", "Redirect address", "Values", "Try it"];
</script>

<template>
  <PageShell :crumbs="crumbs" wide>
    <div class="flex flex-col gap-6">
      <div><h1 class="text-2xl font-semibold">{{ isNew ? "Add a sign-in method" : `Edit ${existing?.name ?? "sign-in method"}` }}</h1><p class="mt-1 text-sm text-muted-foreground">Four short steps. The values are saved on this server; nothing has to be set in the environment.</p></div>
      <Alert v-if="problem" variant="destructive"><AlertDescription>{{ problem }}</AlertDescription></Alert>
      <Skeleton v-else-if="loading" class="h-64 w-full" />
      <Alert v-else-if="existing?.from_env"><AlertDescription>{{ existing.name }} is set by environment variables, so it cannot be edited here. Change it in the environment.</AlertDescription></Alert>
      <div v-else class="flex flex-wrap items-start gap-6">
        <Stepper v-model="step" orientation="vertical" :linear="false" class="min-w-0 flex-[999_1_520px] flex-col items-stretch gap-0">
          <StepperItem v-for="(t, i) in titles" :key="i" :step="i + 1" class="items-stretch gap-4" :data-step="i + 1">
            <div class="flex w-8 shrink-0 flex-col items-center">
              <StepperIndicator class="size-8 border text-sm font-semibold group-data-[state=completed]:bg-primary group-data-[state=completed]:text-primary-foreground"><Check v-if="step > i + 1" class="size-4" /><template v-else>{{ i + 1 }}</template></StepperIndicator>
              <StepperSeparator v-if="i < titles.length - 1" class="my-1 w-px flex-1" />
            </div>
            <div class="flex min-w-0 flex-1 flex-col gap-3 pb-7 pt-1">
              <div class="flex flex-wrap items-center gap-2">
                <StepperTitle class="text-[15px] font-semibold">{{ t }}</StepperTitle>
                <span v-if="i === 3" class="text-xs text-muted-foreground">Optional</span>
                <Button v-if="step > i + 1 && (i > 0 || isNew)" variant="link" size="sm" class="h-auto p-0" @click="step = i + 1">Change</Button>
              </div>

              <template v-if="i === 0">
                <div v-if="step === 1" class="grid gap-2 sm:grid-cols-2">
                  <button v-for="p in providers" :key="p.kind" type="button" class="rounded-lg border p-3 text-left text-sm transition hover:bg-muted/50" :class="kind === p.kind ? 'border-primary ring-1 ring-primary' : ''" :aria-pressed="kind === p.kind" @click="choose(p.kind)">
                    <div class="font-medium">{{ p.name }}</div><div class="text-muted-foreground">{{ p.hint }}</div>
                  </button>
                  <div class="sm:col-span-2"><Button @click="step = 2">Continue</Button></div>
                </div>
                <p v-else class="text-sm text-muted-foreground">{{ provider.name }}</p>
              </template>

              <template v-if="i === 1 && step >= 2">
                <template v-if="step === 2">
                  <p class="text-sm text-muted-foreground">Paste this into {{ provider.name }} as the redirect address (redirect URI). The guide on the right shows where.</p>
                  <div class="flex gap-2"><Input readonly :model-value="redirect" aria-label="Redirect address" class="font-mono text-xs" /><Button variant="outline" @click="copy"><Check v-if="copied" /><Copy v-else />{{ copied ? "Copied" : "Copy" }}</Button></div>
                  <div><Button @click="step = 3">Continue</Button></div>
                </template>
                <p v-else class="break-all font-mono text-xs text-muted-foreground">{{ redirect }}</p>
              </template>

              <div v-if="i === 2 && step >= 3" class="flex flex-col gap-4">
                <template v-if="step === 3">
                  <div class="flex flex-col gap-2"><Label for="m-name">Name on the sign-in button</Label><Input id="m-name" v-model="name" /><p class="text-xs text-muted-foreground">People see Continue with {{ name || 'your name' }}.</p></div>
                  <div class="flex flex-col gap-2"><Label for="m-client">Client ID</Label><Input id="m-client" v-model="clientId" autocomplete="off" /></div>
                  <div v-if="needsIssuer" class="flex flex-col gap-2"><Label for="m-issuer">Issuer address</Label><Input id="m-issuer" v-model="issuer" :placeholder="issuerHint" /></div>
                  <p v-else class="text-xs text-muted-foreground">The issuer address is filled in for you: https://accounts.google.com.</p>
                  <div class="flex flex-col gap-2">
                    <Label for="m-secret">Client secret</Label>
                    <div v-if="existing && !replacing" class="flex min-h-9 items-center gap-2 rounded-md border bg-muted/50 pl-3 text-sm text-muted-foreground"><span class="flex-1">Saved · never shown again</span><Button variant="ghost" size="sm" @click="replacing = true">Replace</Button></div>
                    <div v-else class="flex gap-2"><Input id="m-secret" v-model="clientSecret" type="password" autocomplete="off" /><Button v-if="existing" variant="ghost" size="sm" @click="cancelReplace">Cancel</Button></div>
                    <p class="text-xs text-muted-foreground">Saved on the server and never shown again. You can replace it later.</p>
                  </div>
                  <div v-if="needsIssuer" class="flex flex-col gap-2"><Label for="m-internal">Internal address <span class="font-normal text-muted-foreground">(optional)</span></Label><Input id="m-internal" v-model="internal" placeholder="Only if lore reaches the provider at another address" /></div>
                  <div class="flex flex-wrap items-center gap-3"><Button variant="outline" :disabled="checking || !issuerForCheck" @click="check">{{ checking ? "Checking..." : "Check provider" }}</Button>
                    <StatusLine v-if="checked" :tone="checked.ok ? 'ok' : 'bad'" :title="checked.ok ? 'The provider answered.' : 'Not found.'"><span data-testid="provider-check">{{ checked.message }}</span></StatusLine></div>
                  <div><Button :disabled="!valuesOk" @click="step = 4">Continue</Button></div>
                </template>
                <p v-else class="text-sm text-muted-foreground">{{ name }} · client {{ clientId }}</p>
              </div>

              <div v-if="step >= 4 && i === 3" class="flex flex-col gap-3">
                <p class="text-sm text-muted-foreground">Sign in once in a new tab to see it work. You can skip this: Settings shows each method's last sign-in, so the first person who signs in proves it. Trying saves the method turned off first.</p>
                <div><Button variant="outline" :disabled="saving || !valuesOk" @click="tryIt">Try signing in</Button></div>
              </div>
            </div>
          </StepperItem>
        </Stepper>
        <aside class="w-full min-w-0 flex-[1_1_300px] md:max-w-sm"><SigninGuide :kind="kind" :redirect="redirect" /></aside>
      </div>
      <div v-if="!problem && !loading && !existing?.from_env" class="flex max-w-6xl flex-wrap justify-end gap-2 border-t pt-4">
        <Button variant="ghost" @click="cancel">Cancel</Button>
        <Button variant="outline" :disabled="saving || !valuesOk" @click="save(false)">Save, keep off</Button>
        <Button :disabled="saving || !valuesOk" @click="save(true)">Save and turn on</Button>
      </div>
    </div>
  </PageShell>
</template>
