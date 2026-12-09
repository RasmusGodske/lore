<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { post, type Dto } from "@/lib/api";
import { useSession } from "@/composables/session";

const open = defineModel<boolean>("open", { required: true });
const router = useRouter();
const { load } = useSession();

/** What the server would make of a name: lowercase letters, digits and hyphens. */
function slugFrom(name: string) {
  return name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
}

const name = ref(""); const slug = ref(""); const description = ref(""); const slugEdited = ref(false); const busy = ref(false);
watch(name, (n) => { if (!slugEdited.value) slug.value = slugFrom(n); });
watch(open, (o) => { if (o) { name.value = ""; slug.value = ""; description.value = ""; slugEdited.value = false; } });
const slugOk = computed(() => /^[a-z0-9][a-z0-9-]{0,39}$/.test(slug.value));
const canCreate = computed(() => name.value.trim().length > 0 && slugOk.value && !busy.value);

async function create() {
  busy.value = true;
  try {
    const kb = await post<Dto<"KnowledgeBaseDto">>("/knowledge-bases", { name: name.value.trim(), slug: slug.value, description: description.value });
    await load(true);
    open.value = false;
    toast.success(`Created ${kb.name}`);
    router.push(`/manage/knowledge-bases/${kb.slug}`);
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <form class="flex flex-col gap-4" @submit.prevent="canCreate && create()">
        <DialogHeader>
          <DialogTitle>New knowledge base</DialogTitle>
          <DialogDescription>Nobody can reach it until you give them access.</DialogDescription>
        </DialogHeader>
        <div class="flex flex-col gap-2"><Label for="kb-name">Name</Label><Input id="kb-name" v-model="name" placeholder="Customers" autocomplete="off" /></div>
        <div class="flex flex-col gap-2">
          <Label for="kb-slug">Slug</Label>
          <Input id="kb-slug" v-model="slug" class="font-mono" autocomplete="off" @input="slugEdited = true" />
          <p class="text-xs" :class="slug && !slugOk ? 'text-destructive' : 'text-muted-foreground'">Lowercase letters, digits and hyphens. It is the knowledge base's address and cannot be changed after creating.</p>
        </div>
        <div class="flex flex-col gap-2"><Label for="kb-desc">Description</Label><Textarea id="kb-desc" v-model="description" rows="4" placeholder="What is kept here, in markdown. Agents read this to choose where to work." /></div>
        <DialogFooter>
          <Button type="button" variant="outline" @click="open = false">Cancel</Button>
          <Button type="submit" :disabled="!canCreate">Create knowledge base</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
