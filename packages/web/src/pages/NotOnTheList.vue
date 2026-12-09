<script setup lang="ts">
import { useRoute } from "vue-router";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { initials } from "@/lib/format";

const route = useRoute();
const email = String(route.query.email ?? ""); const method = String(route.query.method ?? "");
</script>

<template>
  <div class="flex min-h-svh items-center justify-center bg-muted/30 p-6">
    <Card class="w-full max-w-sm">
      <CardHeader class="items-center text-center">
        <CardTitle class="text-xl">You can't sign in yet</CardTitle>
        <CardDescription>{{ method }} says you are the person below, but no administrator has added that address.</CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-4">
        <div v-if="email" class="flex items-center gap-3 rounded-lg border p-3">
          <Avatar><AvatarFallback class="text-xs font-semibold">{{ initials(email) }}</AvatarFallback></Avatar>
          <div class="min-w-0"><div class="truncate font-medium">{{ email }}</div><div class="text-xs text-muted-foreground">via {{ method }}</div></div>
        </div>
        <Button as-child variant="outline"><RouterLink to="/signin">Try another account</RouterLink></Button>
        <p class="text-center text-xs text-muted-foreground">Ask an administrator to add your address. The attempt is in the activity log, so they can see it.</p>
      </CardContent>
    </Card>
  </div>
</template>
