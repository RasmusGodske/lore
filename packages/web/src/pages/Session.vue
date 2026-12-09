<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import PageShell from "@/components/PageShell.vue";
import PagerBar from "@/components/PagerBar.vue";
import SessionEvents from "@/components/SessionEvents.vue";
import SideBranchAlert from "@/components/SideBranchAlert.vue";
import ChangesBadge from "@/components/ChangesBadge.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, type Dto } from "@/lib/api";
import { ago, dateTime, grantLabel } from "@/lib/format";
import { useSession } from "@/composables/session";

const route = useRoute();
const { me, isAdmin, knowledgeBases } = useSession();
const id = computed(() => String(route.params.id));
const s = ref<Dto<"SessionDto"> | null>(null);
const events = ref<Dto<"SessionEventsPageDto"> | null>(null);
const page = ref(1);
const perPage = 25;
const error = ref<string | null>(null);
const idleMinutes = ref<number | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;
let seq = 0;

const isOpen = computed(() => !!s.value && (s.value.state === "created" || s.value.state === "active"));
const mine = computed(() => s.value?.user_id === me.value?.user_id);
const kbName = computed(() => knowledgeBases.value.find((k) => k.slug === s.value?.knowledge_base)?.name ?? s.value?.knowledge_base ?? "");
const closesAt = computed(() => (s.value && idleMinutes.value ? new Date(Date.parse(s.value.last_activity_at) + idleMinutes.value * 60_000).toISOString() : null));

async function refresh() {
  const mineSeq = ++seq;
  try {
    const [a, b] = await Promise.all([
      get<Dto<"SessionDto">>(`/sessions/${encodeURIComponent(id.value)}`),
      get<Dto<"SessionEventsPageDto">>(`/sessions/${encodeURIComponent(id.value)}/events?page=${page.value}&per_page=${perPage}`),
    ]);
    if (mineSeq !== seq) return;
    s.value = a; events.value = b; error.value = null;
    if (!(a.state === "created" || a.state === "active") && timer) { clearInterval(timer); timer = undefined; }
  } catch (e) {
    if (mineSeq !== seq) return;
    error.value = e instanceof ApiError && e.status === 404 ? "There is no such session, or it is not yours to see." : e instanceof Error ? e.message : String(e);
    if (timer) { clearInterval(timer); timer = undefined; }
  }
}

onMounted(async () => {
  await refresh();
  if (isOpen.value) timer = setInterval(refresh, 3000);
  if (isAdmin.value) {
    try { idleMinutes.value = Number((await get<Dto<"SettingDto">[]>("/admin/settings")).find((x) => x.key === "sessions.idle_minutes")?.value) || null; } catch { /* generic text instead */ }
  }
});
watch(page, refresh);
onBeforeUnmount(() => { if (timer) clearInterval(timer); });

const crumbs = computed(() => [
  isAdmin.value && !mine.value ? { label: "All sessions", to: "/manage/sessions" } : { label: "My sessions", to: "/my/sessions" },
  { label: s.value?.id ?? id.value },
]);
const changesText = computed(() => {
  const x = s.value; if (!x) return "";
  if (x.read_only || x.grant === "read") return isOpen.value ? "A read-only session: nothing is committed when it closes." : "A read-only session: nothing was committed.";
  switch (x.changes) {
    case "open": return `Whatever the agent changed is committed as ${x.user} when the session closes.`;
    case "committed": return "Committed when the session closed.";
    case "none": return "Nothing changed, so nothing was committed.";
    case "unmerged": return `Conflicted with another change; kept on the side branch ${x.unmerged_branch}.`;
    case "fixed": return "Kept on a side branch, then fixed in a later session.";
    default: return "The session failed; see the events below.";
  }
});
</script>

<template>
  <PageShell :crumbs="crumbs">
    <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
    <div v-else-if="!s || !events" class="flex flex-col gap-2"><Skeleton class="h-8 w-1/2" /><Skeleton class="h-24 w-full" /><Skeleton class="h-40 w-full" /></div>
    <template v-else>
      <SideBranchAlert v-if="s.changes === 'unmerged'" :sessions="[s]" />
      <div class="flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center gap-2">
          <Badge v-if="isOpen" variant="outline" class="gap-1.5 border-green-200 bg-green-50 text-green-900" data-testid="status"><span class="size-1.5 rounded-full bg-green-600" />Open</Badge>
          <Badge v-else variant="secondary" data-testid="status">Closed</Badge>
          <Badge variant="outline">{{ kbName }} · {{ grantLabel(s.grant) }}</Badge>
          <span class="font-mono text-sm text-muted-foreground">{{ s.id }}</span>
        </div>
        <h1 class="text-2xl font-semibold">{{ s.purpose || "(no purpose given)" }}</h1>
        <p class="text-muted-foreground">Opened by {{ s.user }}{{ s.token_label ? ` with ${s.token_label}` : "" }}. The agent named this purpose when it opened the session; it becomes the commit message.</p>
      </div>
      <dl class="grid grid-cols-2 gap-4 rounded-lg border p-4 text-sm md:grid-cols-4">
        <div><dt class="text-muted-foreground">Started</dt><dd class="font-medium">{{ dateTime(s.created_at) }}</dd></div>
        <div><dt class="text-muted-foreground">Last activity</dt><dd class="font-medium" :title="dateTime(s.last_activity_at)">{{ ago(s.last_activity_at) }}</dd></div>
        <div v-if="isOpen"><dt class="text-muted-foreground">Closes if idle</dt><dd class="font-medium">{{ closesAt ? `at ${dateTime(closesAt)}` : "after the idle time set for this server" }}</dd></div>
        <div v-else><dt class="text-muted-foreground">Closed</dt><dd class="font-medium">{{ s.closed_at ? dateTime(s.closed_at) : "" }}<span v-if="s.close_reason" class="block text-xs font-normal text-muted-foreground">{{ s.close_reason }}</span></dd></div>
        <div><dt class="text-muted-foreground">Events</dt><dd class="font-medium">{{ events.total }}</dd></div>
      </dl>
      <section class="flex flex-col gap-2 rounded-lg border p-4" aria-labelledby="h-chg">
        <div class="flex flex-wrap items-center gap-2"><h2 id="h-chg" class="flex-1 text-base font-semibold">{{ isOpen ? "Changes so far" : "Changes" }}</h2><ChangesBadge :changes="s.changes" /></div>
        <p class="text-sm text-muted-foreground" data-testid="changes-text">{{ changesText }}</p>
        <p v-if="s.commit" class="text-sm">Commit <span class="font-mono" data-testid="commit">{{ s.commit.slice(0, 7) }}</span></p>
      </section>
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="flex-1 text-base font-semibold">What happened</h2>
        <span v-if="isOpen" class="inline-flex items-center gap-2 text-sm text-muted-foreground"><span class="size-2 rounded-full bg-green-600" />Updates as the agent works</span>
      </div>
      <SessionEvents :session-id="s.id" :items="events.items" />
      <PagerBar v-model:page="page" :per-page="perPage" :total="events.total" what="events" />
    </template>
  </PageShell>
</template>
