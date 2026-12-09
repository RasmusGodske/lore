<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Activity, BookOpen, History, Library, LogOut, Settings, Users } from "lucide-vue-next";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail,
} from "@/components/ui/sidebar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSession } from "@/composables/session";
import { post } from "@/lib/api";
import { grantLabel, initials } from "@/lib/format";

const route = useRoute(); const router = useRouter();
const { me, reachable, isAdmin, reset } = useSession();
const here = computed(() => route.path);
const on = (prefix: string) => here.value === prefix || here.value.startsWith(prefix + "/");

async function signOut() {
  await post("/auth/logout").catch(() => undefined);
  reset();
  router.push("/signin");
}
</script>

<template>
  <SidebarProvider>
    <Sidebar>
      <SidebarHeader>
        <div class="flex items-center gap-2.5 px-2 py-1.5">
          <div class="flex size-8 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground">l</div>
          <div class="min-w-0">
            <div class="font-semibold leading-tight">lore</div>
            <div class="truncate text-xs text-muted-foreground">knowledge base</div>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Knowledge bases</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem v-for="kb in reachable" :key="kb.slug">
                <SidebarMenuButton as-child :is-active="on(`/k/${kb.slug}`)">
                  <RouterLink :to="`/k/${kb.slug}`">
                    <BookOpen />
                    <span class="flex-1 truncate">{{ kb.name }}</span>
                    <Badge variant="outline" class="h-5 px-1.5 text-[11px] font-medium text-muted-foreground">{{ grantLabel(kb.grant) }}</Badge>
                  </RouterLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem v-if="!reachable.length"><div class="px-2 py-1.5 text-xs text-muted-foreground">No access to any knowledge base yet.</div></SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton as-child :is-active="on('/my/sessions')"><RouterLink to="/my/sessions"><History /><span>My sessions</span></RouterLink></SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup v-if="isAdmin">
          <SidebarGroupLabel>Administration</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem><SidebarMenuButton as-child :is-active="on('/manage/knowledge-bases')"><RouterLink to="/manage/knowledge-bases"><Library /><span>Knowledge bases</span></RouterLink></SidebarMenuButton></SidebarMenuItem>
              <SidebarMenuItem><SidebarMenuButton as-child :is-active="on('/manage/people')"><RouterLink to="/manage/people"><Users /><span>People</span></RouterLink></SidebarMenuButton></SidebarMenuItem>
              <SidebarMenuItem><SidebarMenuButton as-child :is-active="on('/manage/sessions')"><RouterLink to="/manage/sessions"><History /><span>All sessions</span></RouterLink></SidebarMenuButton></SidebarMenuItem>
              <SidebarMenuItem><SidebarMenuButton as-child :is-active="on('/manage/activity')"><RouterLink to="/manage/activity"><Activity /><span>Activity</span></RouterLink></SidebarMenuButton></SidebarMenuItem>
              <SidebarMenuItem><SidebarMenuButton as-child :is-active="on('/manage/settings')"><RouterLink to="/manage/settings"><Settings /><span>Settings</span></RouterLink></SidebarMenuButton></SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <div class="flex items-center gap-2 border-t pt-3">
          <RouterLink to="/my/account" class="-m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 hover:bg-sidebar-accent">
            <Avatar class="size-8"><AvatarFallback class="text-xs font-semibold">{{ initials(me?.email ?? me?.user ?? "") }}</AvatarFallback></Avatar>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">{{ me?.email ?? me?.user }}</span>
              <span class="block text-xs text-muted-foreground">{{ isAdmin ? "Administrator" : "Member" }}</span>
            </span>
          </RouterLink>
          <Button variant="ghost" size="icon" aria-label="Sign out" @click="signOut"><LogOut /></Button>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
    <SidebarInset><slot /></SidebarInset>
  </SidebarProvider>
</template>
