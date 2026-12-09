<script setup lang="ts">
import { ref, watch } from "vue";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const props = defineProps<{ slug: string; name: string; busy?: boolean }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ confirm: [] }>();
const typed = ref("");
watch(open, () => { typed.value = ""; });
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete {{ props.name }}?</AlertDialogTitle>
        <AlertDialogDescription>
          This removes the knowledge base, its documents and its history from this server, and the sessions that worked in it lose their changes. Backups already in the bucket are not touched.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div class="flex flex-col gap-2">
        <Label for="delete-confirm">Type <span class="font-mono font-semibold">{{ props.slug }}</span> to confirm</Label>
        <Input id="delete-confirm" v-model="typed" class="font-mono" autocomplete="off" />
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <Button variant="destructive" :disabled="typed !== props.slug || props.busy" @click="emit('confirm')">Delete knowledge base</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
