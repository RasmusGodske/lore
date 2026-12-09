<script setup lang="ts">
import { ref, watch } from "vue";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import StatusLine from "@/components/StatusLine.vue";
import { ApiError, patch, post, type Dto } from "@/lib/api";

/** Adding a gateway, or editing one: name, issuer, audience, the token field holding the email, and Check issuer. */
const props = defineProps<{ open: boolean; gateway: Dto<"GatewayDto"> | null }>();
const emit = defineEmits<{ "update:open": [boolean]; saved: [] }>();

const name = ref(""); const issuer = ref(""); const audience = ref(""); const claim = ref("email"); const internal = ref("");
const checking = ref(false); const saving = ref(false);
const result = ref<{ ok: boolean; message: string } | null>(null);
const error = ref<string | null>(null);

watch(() => props.open, (o) => {
  if (!o) return;
  const g = props.gateway;
  name.value = g?.name ?? ""; issuer.value = g?.issuer ?? ""; audience.value = g?.audience ?? ""; claim.value = g?.email_claim ?? "email"; internal.value = g?.internal_address ?? "";
  result.value = null; error.value = null;
});
watch([issuer, internal], () => { result.value = null; });

async function check() {
  checking.value = true; result.value = null;
  try { result.value = await post<Dto<"CheckIssuerResultDto">>("/admin/gateways/check", { issuer: issuer.value.trim(), ...(internal.value.trim() ? { internal_address: internal.value.trim() } : {}) }); }
  catch (e) { result.value = { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  finally { checking.value = false; }
}
async function save() {
  saving.value = true; error.value = null;
  const body = { name: name.value.trim(), issuer: issuer.value.trim(), audience: audience.value.trim(), email_claim: claim.value.trim() || "email" };
  try {
    if (props.gateway) await patch(`/admin/gateways/${encodeURIComponent(props.gateway.id)}`, { ...body, internal_address: internal.value.trim() || null });
    else await post("/admin/gateways", { ...body, ...(internal.value.trim() ? { internal_address: internal.value.trim() } : {}), enabled: true });
    toast.success(props.gateway ? "Gateway saved" : "Gateway added and turned on");
    emit("update:open", false); emit("saved");
  } catch (e) { error.value = e instanceof ApiError || e instanceof Error ? e.message : String(e); }
  finally { saving.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{{ gateway ? "Edit gateway" : "Add a gateway" }}</DialogTitle>
        <DialogDescription>For a gateway in front of lore that has already signed people in, such as an MCP gateway. It passes each person's own token on to lore, and lore checks the token itself.</DialogDescription>
      </DialogHeader>
      <form class="flex flex-col gap-4" @submit.prevent="save">
        <div class="flex flex-col gap-2"><Label for="gw-name">Name</Label><Input id="gw-name" v-model="name" placeholder="MCP gateway" required /><p class="text-xs text-muted-foreground">Shown in sessions and the activity log, as "via MCP gateway".</p></div>
        <div class="flex flex-col gap-2"><Label for="gw-issuer">Issuer address</Label><Input id="gw-issuer" v-model="issuer" placeholder="https://auth.example.com/application/o/mcp-gateway/" required /><p class="text-xs text-muted-foreground">Where the tokens come from: your sign-in provider's address for the gateway's app.</p></div>
        <div class="flex flex-col gap-2"><Label for="gw-audience">Audience</Label><Input id="gw-audience" v-model="audience" placeholder="mcp-gateway" required /><p class="text-xs text-muted-foreground">Who the tokens are made for: usually the gateway's client ID.</p></div>
        <div class="flex flex-col gap-2"><Label for="gw-claim">Email is in</Label><Input id="gw-claim" v-model="claim" placeholder="email" /><p class="text-xs text-muted-foreground">The token field holding the email. Usually "email".</p></div>
        <div class="flex flex-col gap-2"><Label for="gw-internal">Internal address <span class="font-normal text-muted-foreground">(optional)</span></Label><Input id="gw-internal" v-model="internal" placeholder="Only if lore reaches the issuer at another address" /></div>
        <div class="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
          <div class="flex items-center gap-3"><Button type="button" variant="outline" size="sm" :disabled="checking || !issuer.trim()" @click="check">{{ checking ? "Checking..." : "Check issuer" }}</Button></div>
          <StatusLine v-if="result" :tone="result.ok ? 'ok' : 'bad'" :title="result.ok ? 'Issuer found.' : 'Not found.'"><span data-testid="gw-check">{{ result.message }}</span></StatusLine>
        </div>
        <p class="text-xs text-muted-foreground">lore accepts a call only when its token is signed by this issuer, made for this audience and not expired, and when the email belongs to someone on the People list. Then set your gateway to pass the caller's token on unchanged (often called token forwarding).</p>
        <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
        <DialogFooter>
          <Button type="button" variant="ghost" @click="emit('update:open', false)">Cancel</Button>
          <Button type="submit" :disabled="saving || !name.trim() || !issuer.trim() || !audience.trim()">{{ gateway ? "Save" : "Save and turn on" }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
