<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Lock } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Dto } from "@/lib/api";

/**
 * One setting as the page shows it: a label and an input, or the same locked with the variable's name when the
 * environment sets it, or, for a secret, "Saved, never shown again" with a Replace button. Holds no state of the value:
 * the page owns the draft (v-model).
 */
const props = defineProps<{ setting: Dto<"SettingDto">; label: string; modelValue: string; unit?: string; placeholder?: string; help?: string }>();
const emit = defineEmits<{ "update:modelValue": [string] }>();
const replacing = ref(false);
watch(() => [props.setting.updated_at, props.setting.secret_set], () => { replacing.value = false; });
const isSecret = computed(() => props.setting.type === "secret");
const id = computed(() => `setting-${props.setting.key.replace(/\./g, "-")}`);
const note = computed(() => {
  const s = props.setting;
  if (s.locked) return `Set by ${s.env_name}. Change it in the environment.`;
  if (s.source === "default") return props.help ? `${props.help} Default: ${s.value}.` : `Default: ${s.value}.`;
  return props.help ?? "";
});
function cancel() { replacing.value = false; emit("update:modelValue", ""); }
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2" :data-setting="setting.key" :data-locked="setting.locked || undefined">
    <Label :for="id">{{ label }}<span v-if="unit" class="font-normal text-muted-foreground"> ({{ unit }})</span></Label>
    <div v-if="setting.locked" class="relative">
      <Input :id="id" :model-value="isSecret ? 'Saved' : String(setting.value ?? '')" readonly disabled class="bg-muted/50 pr-9" />
      <Lock class="pointer-events-none absolute right-3 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
    </div>
    <div v-else-if="isSecret && setting.secret_set && !replacing" class="flex min-h-9 items-center gap-2 rounded-md border bg-muted/50 pl-3 text-sm text-muted-foreground">
      <span class="flex-1">Saved · never shown again</span>
      <Button variant="ghost" size="sm" type="button" @click="replacing = true">Replace</Button>
    </div>
    <div v-else-if="isSecret" class="flex items-center gap-2">
      <Input :id="id" type="password" autocomplete="off" :model-value="modelValue" :placeholder="placeholder ?? 'Paste the new value'" @update:model-value="emit('update:modelValue', String($event))" />
      <Button v-if="setting.secret_set" variant="ghost" size="sm" type="button" @click="cancel">Cancel</Button>
    </div>
    <Input v-else :id="id" :type="setting.type === 'number' ? 'number' : 'text'" :model-value="modelValue" :placeholder="placeholder" autocomplete="off" @update:model-value="emit('update:modelValue', String($event))" />
    <p v-if="note || (isSecret && setting.needs_reentry)" class="text-xs text-muted-foreground">
      <template v-if="isSecret && setting.needs_reentry">This secret can no longer be read by the server: replace it. </template>{{ note }}
    </p>
  </div>
</template>
