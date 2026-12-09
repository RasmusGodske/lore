// Fills the demo server with the design's fictional data: three knowledge bases, six people (one disabled), a machine
// account, history by several people, a commit kept on a side branch, an open session, and a first backup.
// Everything is example.com. Safe to run twice: it does nothing if the demo is already filled.
import { execFileSync } from "node:child_process";

const base = process.argv[2] ?? "http://localhost:8500";
const admin = (...a) => execFileSync("docker", ["exec", "lore-demo-server", "lore-admin", ...a], { encoding: "utf8" }).replace(/\r/g, "").trim();
const tryAdmin = (...a) => { try { return admin(...a); } catch { return null; } };

async function call(token, method, path, body) {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return json;
}

tryAdmin("user", "create", "ana@example.com", "--admin");
const ana = admin("token", "create", "ana@example.com", "seed");
if ((await call(ana, "GET", "/knowledge-bases")).some((k) => k.slug === "customers")) { console.log("the demo is already filled"); process.exit(0); }

const people = ["ben", "chris", "dana", "erik", "frida"];
const ids = {};
for (const p of people) ids[p] = (await call(ana, "POST", "/admin/users", { email: `${p}@example.com` })).id;
ids.ana = (await call(ana, "GET", "/admin/users")).find((u) => u.email === "ana@example.com").id;

const kbs = {
  customers: ["Customers", "One folder per customer: who they are, the people we deal with, meetings, mail threads and open issues."],
  product: ["Product", "What the product does, module by module, and what is planned next."],
  engineering: ["Engineering", "How the system is built and run: architecture notes, runbooks and decisions."],
};
for (const [slug, [name, description]] of Object.entries(kbs)) await call(ana, "POST", "/knowledge-bases", { name, slug, description });
const grants = { customers: { ana: "write", ben: "write", chris: "read", frida: "read" }, product: { ana: "write", ben: "read", dana: "write", chris: "read" }, engineering: { ana: "write", chris: "write", erik: "read" } };
for (const [slug, g] of Object.entries(grants)) for (const [who, level] of Object.entries(g)) await call(ana, "PUT", `/knowledge-bases/${slug}/grants/${ids[who]}`, { level });

const bot = await call(ana, "POST", "/admin/users/machines", { name: "report-bot", label: "nightly-report" });
await call(ana, "PUT", `/knowledge-bases/customers/grants/${bot.user.id}`, { level: "write" });

// People act through short-lived tokens made with the break-glass command, revoked at the end: people have no tokens.
const tokens = { ana, report: bot.token.token };
for (const p of ["ben", "chris", "dana"]) tokens[p] = admin("token", "create", `${p}@example.com`, "seed");

const b64 = (s) => Buffer.from(s).toString("base64");
async function commit(who, kb, purpose, files, then = "close") {
  const s = await call(tokens[who], "POST", "/sessions", { knowledge_base: kb, purpose });
  const cmd = Object.entries(files).map(([p, c]) => `mkdir -p "$(dirname ${p})" && printf %s '${b64(c)}' | base64 -d > ${p}`).join(" && ");
  await call(tokens[who], "POST", `/sessions/${s.id}/exec`, { command: cmd });
  if (then === "close") await call(tokens[who], "DELETE", `/sessions/${s.id}`);
  return s.id;
}
const doc = (title, type, extra, body) => `---\ntitle: ${title}\ntype: ${type}\n${extra}---\n${body}\n`;

await commit("ana", "customers", "Set up the customers knowledge base", {
  "index.md": `---\ntitle: Customers\nokf_version: "0.2"\n---\n# Customers\n\n- [Acme Nordic](customers/acme-nordic/index.md)\n- [Globex](customers/globex/index.md)\n- [Initech](customers/initech/index.md)\n`,
  "customers/acme-nordic/index.md": doc("Acme Nordic", "Customer", "tags: [enterprise, nordics]\nowner: ana@example.com\nsources:\n  - kickoff call 2026-03-04\n", "# Acme Nordic\n\nA payments company with sales teams in Denmark, Sweden and Norway. Contract renews every March.\n\n- [Who we deal with](people.md)\n- [Open issues](issues.md)"),
  "customers/acme-nordic/people.md": doc("Acme Nordic: people", "Contacts", "status: verified\n", "# People\n\n## Ida Holm, Head of Sales Operations\n\nOwns the CRM on their side and signs off any change to how her team is paid. Go to her for decisions, not for data questions.\n\n### How to work with her\n\nWrites in Danish, short and warm, and expects an answer the same day. She calls a deal an *opportunity*; use her word.\n\n### Still unverified\n\nWhether she also approves the Swedish team's pay."),
  "customers/acme-nordic/issues.md": doc("Acme Nordic: open issues", "Issues", "", "# Open issues\n\n1. Commission for split deals is shown twice in the weekly report.\n2. The Norwegian team wants a separate currency view."),
  "customers/globex/index.md": doc("Globex", "Customer", "tags: [mid-market]\nowner: ben@example.com\n", "# Globex\n\nA logistics company. Small team, one champion (Hank), renews in autumn."),
  "customers/initech/index.md": doc("Initech", "Customer", "tags: [trial]\nowner: ben@example.com\n", "# Initech\n\nOn a trial until the end of next month. Wants single sign-on before they buy."),
});
await commit("ben", "customers", "Record the Globex kickoff", { "customers/globex/kickoff.md": doc("Globex kickoff", "Meeting", "date: 2026-05-12\nattendees: [ben@example.com, hank@globex.example.com]\n", "# Kickoff\n\nAgreed: weekly 30-minute check-in, Hank is the single point of contact.") });
await commit("ana", "customers", "Acme: the Swedish team is a separate approval", { "customers/acme-nordic/people.md": doc("Acme Nordic: people", "Contacts", "status: verified\n", "# People\n\n## Ida Holm, Head of Sales Operations\n\nOwns the CRM on their side and signs off any change to how her team is paid. Go to her for decisions, not for data questions.\n\n### How to work with her\n\nWrites in Danish, short and warm, and expects an answer the same day. She calls a deal an *opportunity*; use her word.\n\n### Verified\n\nThe Swedish team's pay is approved by their own lead, not by Ida.") });
await commit("report", "customers", "Nightly report: week 23", { "reports/2026-w23.md": doc("Weekly report, week 23", "Report", "generated: { by: report-bot, at: \"2026-06-08T02:00:00Z\" }\n", "# Week 23\n\n- 14 deals closed, 3 pending approval.\n- Two commission discrepancies flagged for review.") });
await commit("ben", "customers", "Initech: they want single sign-on", { "customers/initech/index.md": doc("Initech", "Customer", "tags: [trial]\nowner: ben@example.com\n", "# Initech\n\nOn a trial until the end of next month. Wants single sign-on before they buy; see [the product notes](../../../product).") });

await commit("dana", "product", "Describe the commission module", {
  "index.md": `---\ntitle: Product\nokf_version: "0.2"\n---\n# Product\n\n- [Commission](modules/commission.md)\n- [Roadmap](roadmap.md)\n`,
  "modules/commission.md": doc("Commission", "Module", "owner: dana@example.com\n", "# Commission\n\nCalculates what each seller is paid from closed deals, with plans per team. Split deals share the amount by agreed percentages."),
  "roadmap.md": doc("Roadmap", "Plan", "", "# Roadmap\n\n1. Single sign-on (Q3)\n2. A currency view per team (Q3)\n3. Weekly report in the customer's language (Q4)"),
});
await commit("ana", "engineering", "Write down how backups work", {
  "index.md": `---\ntitle: Engineering\nokf_version: "0.2"\n---\n# Engineering\n\n- [Backups](runbooks/backups.md)\n- [Why one repository per knowledge base](decisions/one-repo-each.md)\n`,
  "runbooks/backups.md": doc("Backups", "Runbook", "", "# Backups\n\nEvery hour, to an object-locked bucket, kept 90 days. To restore: stop the server, run the restore command with the newest backup, start it again."),
  "decisions/one-repo-each.md": doc("One repository per knowledge base", "Decision", "date: 2026-04-02\n", "# Decision\n\nEach knowledge base is its own git repository, so history, access and backups stay separate."),
});
await commit("chris", "engineering", "Add the incident checklist", { "runbooks/incident.md": doc("Incident checklist", "Runbook", "", "# Incident checklist\n\n1. Say so in the channel.\n2. Find the last change.\n3. Roll back first, ask why later.") });

// A commit kept on a side branch: two sessions edit the same line of one file.
const first = await commit("ben", "customers", "Globex: Hank is the main contact", { "customers/globex/index.md": doc("Globex", "Customer", "tags: [mid-market]\nowner: ben@example.com\n", "# Globex\n\nA logistics company. Small team, one champion (Hank), renews in autumn.\n\nMain contact: Hank Scorpio.") }, "keep");
const second = await commit("ana", "customers", "Globex: Mia is the main contact now", { "customers/globex/index.md": doc("Globex", "Customer", "tags: [mid-market]\nowner: ben@example.com\n", "# Globex\n\nA logistics company. Small team, one champion (Hank), renews in autumn.\n\nMain contact: Mia Wong.") }, "keep");
await call(tokens.ana, "DELETE", `/sessions/${second}`);
await call(tokens.ben, "DELETE", `/sessions/${first}`);
// and one session still open
await commit("chris", "engineering", "Reading up before the on-call week", { "scratch.md": "notes\n" }, "keep");

await call(ana, "PUT", "/admin/settings", { values: { "backups.endpoint": "http://s3:8000", "backups.region": "us-east-1", "backups.bucket": "locked", "backups.access_key_id": "devaccess", "backups.secret_access_key": "devsecretkey1", "backups.prefix": "demo/" } });
await call(ana, "POST", "/admin/backups/run").catch((e) => console.log("first backup skipped:", e.message));
await call(ana, "PATCH", `/admin/users/${ids.frida}`, { disabled: true });
for (const p of ["ben", "chris", "dana", "ana"]) {
  const list = await call(ana, "GET", `/admin/users/${p === "ana" ? ids.ana : ids[p]}/tokens`);
  for (const t of list.filter((x) => x.label === "seed")) await call(ana, "DELETE", `/tokens/${t.id}`);
}

console.log("the demo is filled: 3 knowledge bases, 6 people, report-bot, a commit on a side branch, an open session, a backup");
