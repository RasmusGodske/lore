<script setup lang="ts">
import { ref } from "vue";
import { Check, Copy } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Shows a token exactly once; closing it forgets it. */
const props = defineProps<{ open: boolean; account: string; token: string; created?: boolean }>();
defineEmits<{ "update:open": [boolean] }>();
const copied = ref(false);
async function copy() {
  try { await navigator.clipboard.writeText(props.token); copied.value = true; setTimeout(() => (copied.value = false), 2000); } catch { /* the token stays selectable */ }
}
</script>

<template>
  <Dialog :open="open" @update:open="(v) => $emit('update:open', v)">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Copy the token now</DialogTitle>
        <DialogDescription>
          <span class="font-medium text-foreground">{{ account }}</span> {{ created ? "is created" : "has a new token" }}. This is the only time the token is shown; lore keeps only a hash of it and it cannot be shown again.
        </DialogDescription>
      </DialogHeader>
      <div class="flex items-center gap-2">
        <code data-testid="token" class="min-w-0 flex-1 select-all break-all rounded-md border bg-muted px-3 py-2 font-mono text-xs">{{ token }}</code>
        <Button variant="outline" size="sm" @click="copy"><component :is="copied ? Check : Copy" class="size-4" />{{ copied ? "Copied" : "Copy" }}</Button>
      </div>
      <p class="text-sm text-muted-foreground">The job sends it with every call: <code class="font-mono text-xs">Authorization: Bearer &lt;token&gt;</code>. If it is lost, make a new one on the account's page and revoke the old one.</p>
      <DialogFooter><Button @click="$emit('update:open', false)">Done</Button></DialogFooter>
    </DialogContent>
  </Dialog>
</template>
