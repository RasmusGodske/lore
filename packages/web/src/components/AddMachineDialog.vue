<script setup lang="ts">
import { ref, watch } from "vue";
import AccessSelect, { type Level } from "@/components/AccessSelect.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { post, put, type Dto } from "@/lib/api";

const props = defineProps<{ open: boolean; knowledgeBases: Dto<"KnowledgeBaseDto">[] }>();
const emit = defineEmits<{ "update:open": [boolean]; created: [account: Dto<"UserDto">, token: string] }>();
const name = ref(""); const purpose = ref(""); const levels = ref<Record<string, Level>>({}); const error = ref<string | null>(null); const busy = ref(false);
watch(() => props.open, (o) => { if (o) { name.value = ""; purpose.value = ""; levels.value = {}; error.value = null; } });

async function create() {
  busy.value = true; error.value = null;
  try {
    const made = await post<{ user: Dto<"UserDto">; token: { token: string } }>("/admin/users/machines", { name: name.value.trim(), ...(purpose.value.trim() ? { label: purpose.value.trim() } : {}) });
    for (const kb of props.knowledgeBases) {
      const l = levels.value[kb.slug] ?? "none";
      if (l !== "none") await put(`/knowledge-bases/${kb.slug}/grants/${made.user.id}`, { level: l });
    }
    emit("update:open", false);
    emit("created", made.user, made.token.token);
  } catch (e) { error.value = e instanceof Error ? e.message : String(e); }
  finally { busy.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="(v) => $emit('update:open', v)">
    <DialogContent class="sm:max-w-lg">
      <form class="flex flex-col gap-4" @submit.prevent="create">
        <DialogHeader>
          <DialogTitle>Add machine account</DialogTitle>
          <DialogDescription>For a script, a scheduled job or a pipeline that can't sign in with a browser. It gets a token instead.</DialogDescription>
        </DialogHeader>
        <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
        <div class="flex flex-col gap-2"><Label for="m-name">Name</Label><Input id="m-name" v-model="name" required placeholder="weekly-digest" autocomplete="off" /><p class="text-xs text-muted-foreground">Shown in history, sessions and the activity log, like an email is for a person.</p></div>
        <div class="flex flex-col gap-2"><Label for="m-purpose">What it's for</Label><Textarea id="m-purpose" v-model="purpose" placeholder="Writes the weekly customer digest every Monday at 07:00." /></div>
        <div class="flex flex-col gap-2">
          <Label>Access</Label>
          <div class="max-h-56 divide-y overflow-y-auto rounded-lg border">
            <div v-for="kb in knowledgeBases" :key="kb.slug" class="flex items-center justify-between gap-3 px-3 py-2">
              <span class="min-w-0 truncate text-sm">{{ kb.name }} <span class="font-mono text-xs text-muted-foreground">{{ kb.slug }}</span></span>
              <AccessSelect :model-value="levels[kb.slug] ?? 'none'" :label="kb.slug" @update:model-value="(v) => (levels[kb.slug] = v)" />
            </div>
            <p v-if="!knowledgeBases.length" class="px-3 py-4 text-sm text-muted-foreground">There are no knowledge bases yet.</p>
          </div>
        </div>
        <DialogFooter><Button type="button" variant="outline" @click="$emit('update:open', false)">Cancel</Button><Button type="submit" :disabled="busy || !name.trim()">Create</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
