import { createRouter, createWebHistory } from "vue-router";
import { useSession } from "@/composables/session";

const page = (name: string) => () => import(`./pages/${name}.vue`);

/**
 * The pages. Paths are chosen not to collide with the API's, which shares this origin: browsing lives under /k,
 * a person's own pages under /my, administration under /manage; /signin, /setup and /connect are where the server sends browsers.
 */
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/signin", component: page("SignIn"), meta: { bare: true, public: true } },
    { path: "/signin/refused", component: page("NotOnTheList"), meta: { bare: true, public: true } },
    { path: "/setup", component: page("Setup"), meta: { bare: true, public: true } },
    { path: "/connect", component: page("Connect"), meta: { bare: true } },
    { path: "/", component: page("Home") },
    { path: "/k/:slug", component: page("Browse"), name: "browse" },
    { path: "/k/:slug/tree/:path(.*)*", component: page("Browse"), name: "browse-path" },
    { path: "/k/:slug/file/:path(.*)*", component: page("Document"), name: "document" },
    { path: "/k/:slug/history/:path(.*)*", component: page("History"), name: "history" },
    { path: "/my/sessions", component: page("MySessions") },
    { path: "/my/sessions/:id", component: page("Session") },
    { path: "/my/account", component: page("Account") },
    { path: "/manage/knowledge-bases", component: page("KnowledgeBases"), meta: { admin: true } },
    { path: "/manage/knowledge-bases/:slug", component: page("KnowledgeBaseAdmin"), meta: { admin: true } },
    { path: "/manage/people", component: page("People"), meta: { admin: true } },
    { path: "/manage/people/:id", component: page("Person"), meta: { admin: true } },
    { path: "/manage/sessions", component: page("AllSessions"), meta: { admin: true } },
    { path: "/manage/activity", component: page("Activity"), meta: { admin: true } },
    { path: "/manage/settings", component: page("Settings"), meta: { admin: true } },
    { path: "/manage/settings/sign-in/:id", component: page("SignInMethod"), meta: { admin: true } },
    { path: "/:pathMatch(.*)*", component: page("NotFound"), meta: { public: true } },
  ],
});

router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  const s = useSession();
  if (!(await s.load())) return { path: "/signin", query: { return: to.fullPath } };
  if (to.meta.admin && !s.isAdmin.value) return { path: "/" };
  return true;
});
