<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Check } from "lucide-vue-next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PinInput, PinInputGroup, PinInputSeparator, PinInputSlot } from "@/components/ui/pin-input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, post, type Dto } from "@/lib/api";

const route = useRoute(); const router = useRouter();
const status = ref<Dto<"SetupStatusDto"> | null>(null);
const pin = ref<string[]>([]);
const verified = ref(false);
const confirmed = typeof route.query.email === "string" ? route.query.email : ""; // what the provider confirmed when it was not what was typed
const email = ref(route.query.error === "mismatch" ? sessionStorage.getItem("lore.setup.email") ?? "" : confirmed);
const method = ref("");
const busy = ref(false);
const error = ref<string | null>(route.query.error === "mismatch" ? `The provider confirmed ${confirmed || "a different address"}, not the address you typed, so nothing was saved. Try again.` : null);

const code = computed(() => pin.value.join("").toUpperCase());
const codeReady = computed(() => code.value.length === 8);
const methodName = computed(() => status.value?.methods.find((m) => m.id === method.value)?.name ?? "");
const emailOk = computed(() => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim()));

onMounted(async () => {
  try {
    const s = await get<Dto<"SetupStatusDto">>("/setup/status");
    if (!s.needed) return router.replace("/signin");
    status.value = s; verified.value = s.code_verified; method.value = s.methods[0]?.id ?? "";
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return router.replace("/signin");
    error.value = e instanceof Error ? e.message : String(e);
  }
});

async function sendCode() {
  busy.value = true; error.value = null;
  try { await post("/setup/code", { code: `${code.value.slice(0, 4)}-${code.value.slice(4)}` }); verified.value = true; }
  catch (e) {
    if (e instanceof ApiError && e.status === 404) return router.replace("/signin");
    error.value = e instanceof ApiError && e.status === 401 ? "That is not the setup code. Copy it again from the server's log." : e instanceof ApiError && e.status === 429 ? "Too many wrong codes. Wait a while, then try again." : e instanceof Error ? e.message : String(e);
    pin.value = [];
  } finally { busy.value = false; }
}
function finish() { sessionStorage.setItem("lore.setup.email", email.value.trim()); window.location.href = `/auth/start/${encodeURIComponent(method.value)}?setup=1&email=${encodeURIComponent(email.value.trim())}`; }
</script>

<template>
  <div class="flex min-h-svh flex-col items-center gap-6 bg-muted/30 px-4 py-10">
    <div class="flex items-center gap-2.5">
      <div class="flex size-9 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground">l</div>
      <div><div class="font-semibold">Set up lore</div><div class="text-xs text-muted-foreground">first start</div></div>
    </div>
    <Alert v-if="error" variant="destructive" class="max-w-xl" data-testid="setup-error"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <Alert v-if="status?.problem" variant="destructive" class="max-w-xl" data-testid="setup-problem"><AlertDescription>{{ status.problem }}. Set <code class="font-mono">LORE_SERVER_PUBLIC_URL</code> to the address people use (for example https://lore.example.com), restart the server, and open this page again.</AlertDescription></Alert>
    <Skeleton v-if="!status" class="h-64 w-full max-w-md" />
    <div v-else class="flex w-full max-w-4xl flex-wrap justify-center gap-5">
      <Card class="w-full max-w-md" :class="verified ? 'opacity-60' : ''" aria-labelledby="h-code">
        <CardHeader>
          <div class="flex items-center gap-2 text-xs font-medium text-muted-foreground"><span class="flex size-5 items-center justify-center rounded-full border" :class="verified ? 'bg-primary text-primary-foreground' : ''"><Check v-if="verified" class="size-3" /><template v-else>1</template></span>Step 1 of 2</div>
          <CardTitle id="h-code" class="text-xl">Enter the setup code</CardTitle>
          <CardDescription>The server wrote a one-time code to its log when it started. Entering it proves you run the server.</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <div class="rounded-lg bg-zinc-900 px-3.5 py-3 font-mono text-xs text-zinc-200">$ docker compose logs lore | grep "setup code"</div>
          <div class="flex flex-col gap-2">
            <Label id="l-code">Setup code</Label>
            <PinInput :model-value="pin" :disabled="verified || busy" aria-labelledby="l-code" placeholder="" @update:model-value="(v) => (pin = v.map((c) => String(c).toUpperCase()))" @complete="codeReady && sendCode()">
              <PinInputGroup class="gap-0"><PinInputSlot v-for="i in 4" :key="i" :index="i - 1" class="font-mono uppercase" :data-testid="`pin-${i - 1}`" /></PinInputGroup>
              <PinInputSeparator />
              <PinInputGroup class="gap-0"><PinInputSlot v-for="i in 4" :key="i + 4" :index="i + 3" class="font-mono uppercase" :data-testid="`pin-${i + 3}`" /></PinInputGroup>
            </PinInput>
            <p class="text-xs text-muted-foreground">8 characters. It works once, and stops working as soon as setup is done.</p>
          </div>
          <Button :disabled="!codeReady || busy || verified" @click="sendCode">Continue</Button>
        </CardContent>
      </Card>
      <Card class="w-full max-w-md" :class="verified ? '' : 'pointer-events-none opacity-60'" aria-labelledby="h-admin">
        <CardHeader>
          <div class="flex items-center gap-2 text-xs font-medium text-muted-foreground"><span class="flex size-5 items-center justify-center rounded-full border">2</span>Step 2 of 2</div>
          <CardTitle id="h-admin" class="text-xl">Add the first administrator</CardTitle>
          <CardDescription>That is you. You sign in right after, and can add everyone else from People.</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <div class="flex flex-col gap-2"><Label for="a-email">Your email</Label><Input id="a-email" v-model="email" type="email" placeholder="you@example.com" :disabled="!verified" autocomplete="email" /></div>
          <div class="flex flex-col gap-2">
            <Label id="l-method">Sign in with</Label>
            <RadioGroup v-model="method" aria-labelledby="l-method" :disabled="!verified" class="gap-2">
              <label v-for="m in status.methods" :key="m.id" class="flex cursor-pointer items-center gap-3 rounded-lg border p-3" :class="method === m.id ? 'border-primary' : ''">
                <RadioGroupItem :value="m.id" :aria-label="m.name" />
                <span class="flex-1"><span class="font-medium">{{ m.name }}</span><br><span class="text-xs text-muted-foreground">Turned on in the environment</span></span>
              </label>
            </RadioGroup>
            <p v-if="!status.methods.length" class="text-xs text-destructive">No sign-in method is set up in the environment. The server's log says which variables to add.</p>
            <p v-else class="text-xs text-muted-foreground">Only methods set up in the environment are listed.</p>
          </div>
          <Button :disabled="!verified || !emailOk || !method" @click="finish">Continue with {{ methodName || "a method" }}</Button>
          <p class="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">Setup finishes only when {{ methodName || "the provider" }} confirms {{ email.trim() || "the address you typed" }}. If you sign in as someone else, nothing is saved and you can try again.</p>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
