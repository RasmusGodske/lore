<script setup lang="ts">
import { ref, watch } from "vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { post, type Dto } from "@/lib/api";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [boolean]; added: [Dto<"UserDto">] }>();
const email = ref(""); const admin = ref(false); const error = ref<string | null>(null); const busy = ref(false);
watch(() => props.open, (o) => { if (o) { email.value = ""; admin.value = false; error.value = null; } });

async function add() {
  busy.value = true; error.value = null;
  try { emit("added", await post<Dto<"UserDto">>("/admin/users", { email: email.value.trim(), admin: admin.value })); emit("update:open", false); }
  catch (e) { error.value = e instanceof Error ? e.message : String(e); }
  finally { busy.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="(v) => $emit('update:open', v)">
    <DialogContent class="sm:max-w-md">
      <form class="flex flex-col gap-4" @submit.prevent="add">
        <DialogHeader>
          <DialogTitle>Add person</DialogTitle>
          <DialogDescription>They can sign in with any method the server has turned on, as long as the address matches.</DialogDescription>
        </DialogHeader>
        <Alert v-if="error" variant="destructive"><AlertDescription>{{ error }}</AlertDescription></Alert>
        <div class="flex flex-col gap-2"><Label for="add-email">Email</Label><Input id="add-email" v-model="email" type="email" required placeholder="name@example.com" autocomplete="off" /></div>
        <div class="flex items-center justify-between gap-4 rounded-lg border p-3">
          <div><Label for="add-admin">Administrator</Label><p class="text-sm text-muted-foreground">Manages knowledge bases, people and settings.</p></div>
          <Switch id="add-admin" v-model="admin" />
        </div>
        <DialogFooter><Button type="button" variant="outline" @click="$emit('update:open', false)">Cancel</Button><Button type="submit" :disabled="busy || !email.trim()">Add person</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
