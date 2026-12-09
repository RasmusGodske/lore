import { ref, computed } from "vue";
import { get, ApiError, type Dto } from "@/lib/api";

export type Me = Dto<"MeDto">;
export type KnowledgeBase = Dto<"KnowledgeBaseDto">;

const me = ref<Me | null>(null);
const knowledgeBases = ref<KnowledgeBase[]>([]);
const loaded = ref(false);

/** Who is signed in and what they can reach; read once, refreshed after changes that matter. */
export function useSession() {
  async function load(force = false): Promise<boolean> {
    if (loaded.value && !force) return !!me.value;
    try {
      me.value = await get<Me>("/me");
      knowledgeBases.value = await get<KnowledgeBase[]>("/knowledge-bases");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) me.value = null; else throw e;
    }
    loaded.value = true;
    return !!me.value;
  }
  const reachable = computed(() => knowledgeBases.value.filter((k) => !k.archived && k.grant));
  return { me, knowledgeBases, reachable, isAdmin: computed(() => !!me.value?.admin), load, reset: () => { me.value = null; knowledgeBases.value = []; loaded.value = false; } };
}
