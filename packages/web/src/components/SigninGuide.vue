<script setup lang="ts">
import { computed } from "vue";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** The short guide beside the sign-in wizard: what to click at the chosen provider. */
const props = defineProps<{ kind: "google" | "authentik" | "entra" | "oidc"; redirect: string }>();
const guides = {
  google: { title: "In Google Cloud", steps: ["Open the Google Cloud console, APIs & Services, then Credentials. If asked, set up the OAuth consent screen first (choose Internal for a Workspace organisation).", "Choose Create credentials, then OAuth client ID, with application type Web application.", "Under Authorised redirect URIs add the address from step 2.", "Copy the Client ID and the Client secret into step 3. The issuer is filled in for you."] },
  authentik: { title: "In Authentik", steps: ["Open Applications and choose Create with Provider. Pick OAuth2/OpenID Provider.", "Set the client type to Confidential and add the address from step 2 as a Redirect URI (strict).", "Copy the Client ID and Client Secret from the provider.", "The issuer address is shown on the provider page as OpenID Configuration Issuer, like https://auth.example.com/application/o/lore/ (keep the trailing slash)."] },
  entra: { title: "In Microsoft Entra", steps: ["Open App registrations and choose New registration.", "Under Redirect URI pick Web and paste the address from step 2.", "From Overview copy the Application (client) ID. The issuer address uses the Directory (tenant) ID: https://login.microsoftonline.com/TENANT-ID/v2.0.", "Under Certificates & secrets add a client secret and copy its value."] },
  oidc: { title: "At your provider", steps: ["Register a new application (a confidential client using the authorization code flow).", "Add the address from step 2 as an allowed redirect URI, and allow the scopes openid, email and profile.", "Copy the client ID and client secret.", "The issuer address is the one that serves /.well-known/openid-configuration. Check provider reads it."] },
} as const;
const g = computed(() => guides[props.kind]);
</script>

<template>
  <Card class="gap-3" data-testid="guide">
    <CardHeader><CardTitle class="text-base">{{ g.title }}</CardTitle></CardHeader>
    <CardContent>
      <ol class="flex list-decimal flex-col gap-3 pl-5 text-sm text-muted-foreground">
        <li v-for="s in g.steps" :key="s">{{ s }}</li>
      </ol>
      <p class="mt-4 break-all font-mono text-xs text-muted-foreground">{{ redirect }}</p>
    </CardContent>
  </Card>
</template>
