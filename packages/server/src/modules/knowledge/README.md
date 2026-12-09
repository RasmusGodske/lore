# knowledge

Hides what a knowledge base is and who may use it: the registry of knowledge bases (name, slug,
markdown description, archived or not), the grant of Read or Read & write per person per knowledge
base, and the single chokepoint that turns a person and a knowledge base into a decision
(`AccessService`). The repositories themselves belong to the `git` module.

Public surface: `KnowledgeModule`, `KnowledgeBasesService`, `AccessService`, the row types.

Invariants (spec 04):
- Every call that reads or writes knowledge asks `AccessService`, each time; nothing caches a
  decision, so removing a grant or disabling a person stops their apps at once.
- A person without a grant gets "not found", exactly as for a name that does not exist, so the
  existence of a knowledge base is not revealed to them.
- Administrator manages knowledge bases and grants; it gives no access to content by itself.
- Only an archived knowledge base can be deleted, and only with its slug typed exactly.
