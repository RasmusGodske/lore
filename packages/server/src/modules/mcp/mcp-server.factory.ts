import { Injectable, Logger } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SessionsService } from "../sessions";
import { AccessService } from "../knowledge";
import { TransportError, serverTrouble } from "../api";
import type { Principal } from "../auth";
import { GUIDE, OKF_SPEC } from "../guide";

const SHELL_DESCRIPTION = `Run a shell command inside a sandboxed copy of a knowledge base.

/workspace holds the knowledge base's files as they were when the session opened. Edit them with ordinary Unix tools (rg, cat, ls, sed, awk, jq, python3, git for reading history); there is no network. Start by reading /workspace/index.md, and any conventions file the knowledge base keeps (for example AGENTS.md) before writing.

You never commit or push. When you close the session (lore_session_close), or after 30 idle minutes, lore commits whatever changed under the person's name and lands it. Do not run git add, commit or push: it has no effect. If the knowledge base changed in the meantime and the changes cannot be merged, your commit is kept on a side branch (unmerged/<session>) and the session says so; open a session with that branch to fix it.

Returns stdout, stderr and the exit code as the command produced them; a non-zero exit code means the command failed, not the tool. Output is capped at 1 MB. Tool calls carry no stdin; write files with heredocs or tee. The server's instructions (or GET /guide) explain the whole mechanism.`;

const CREATE_DESCRIPTION = `Create a session in one knowledge base: a fresh sandbox with a copy of its files. Name the knowledge base by slug (lore_knowledge_bases lists them). Call this once per task, then pass the returned session_id to lore_shell, and close it with lore_session_close when the task is done: that is when your changes are committed and become visible to others. A session idle for 30 minutes is closed for you, with the same result. A read-only grant gives a session that reads but never commits.`;

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const mcpLog = new Logger("mcp");
const errorResult = (e: unknown) => ({
  ...text(e instanceof TransportError && e.code !== 100 ? `lore: ${(e.getResponse() as { error?: { message?: string } }).error?.message ?? e.message} (transport error ${e.code})` : `lore: ${serverTrouble(e, mcpLog, "an MCP tool call")} (transport error 100)`),
  isError: true,
});

/** Builds an MCP server bound to one principal. The tools mirror the HTTP API exactly. */
@Injectable()
export class McpServerFactory {
  constructor(private readonly sessions: SessionsService, private readonly access: AccessService) {}

  build(p: Principal): McpServer {
    const server = new McpServer({ name: "lore", version: "0.1.0" }, { instructions: GUIDE });
    const sessions = this.sessions;

    server.registerTool("lore_guide", {
      title: "How lore works, or the OKF specification",
      description: "Returns the guide to how lore works (the same text as these instructions), or with topic \"okf\" the full Open Knowledge Format specification that documents follow. Read the specification when you need more than the guide's short format section, for example before designing a repository's layout or conventions.",
      inputSchema: { topic: z.enum(["lore", "okf"]).optional().describe("\"lore\" (default) or \"okf\"") },
    }, async ({ topic }) => text(topic === "okf" ? OKF_SPEC : GUIDE));

    server.registerTool("lore_knowledge_bases", {
      title: "List the knowledge bases you can reach",
      description: "The knowledge bases this person can use: name, slug, a markdown description of what each holds, and the grant (read, or write for Read & write). Call this first, then name one by slug in lore_session_create.",
      inputSchema: {},
    }, async () => {
      const list = this.access.reachable(p.user).filter((kb) => kb.grant && !kb.archived_at)
        .map((kb) => ({ name: kb.name, slug: kb.slug, description: kb.description, grant: kb.grant! }));
      const body = list.length ? list.map((kb) => `## ${kb.name}\nslug: ${kb.slug}\ngrant: ${kb.grant}\n\n${kb.description}`).join("\n\n") : "You have no access to any knowledge base yet; ask an administrator.";
      return { ...text(body), structuredContent: { knowledge_bases: list } };
    });

    server.registerTool("lore_session_create", {
      title: "Create knowledge-base session",
      description: CREATE_DESCRIPTION,
      inputSchema: {
        knowledge_base: z.string().describe("Slug of the knowledge base, from lore_knowledge_bases."),
        purpose: z.string().max(500).optional().describe("What this session is for, in one line. It becomes the commit message."),
        read_only: z.boolean().optional().describe("Never commit, even if the grant allows writing."),
        branch: z.string().optional().describe("A side branch (unmerged/<session>) to fix; the workspace starts from it instead of main."),
      },
    }, async ({ knowledge_base, purpose, read_only, branch }) => {
      try {
        const s = await sessions.create(p, { knowledge_base, purpose, read_only, branch });
        return { ...text(`session_id: ${s.id}\nknowledge_base: ${s.knowledge_base}\ngrant: ${s.grant}\nbase_commit: ${s.base_commit}\nworkspace: /workspace`), structuredContent: { session_id: s.id, knowledge_base: s.knowledge_base, grant: s.grant, base_commit: s.base_commit } };
      } catch (e) { return errorResult(e); }
    });

    server.registerTool("lore_session_list", {
      title: "List knowledge-base sessions",
      description: "Your sessions (an administrator sees everyone's). By default only active ones. A closed session shows what became of its changes: committed, none, or unmerged with the side branch to fix.",
      inputSchema: { all: z.boolean().optional().describe("Include closed, expired and failed sessions.") },
    }, async ({ all }) => {
      const list = sessions.list({ all, userId: p.user.is_admin ? undefined : p.user.id });
      return { ...text(list.length ? list.map((s) => `${s.id}  ${s.state.padEnd(8)} ${s.knowledge_base ?? "-"}  ${s.user}/${s.token_label}  changes: ${s.changes}${s.unmerged_branch ? ` (${s.unmerged_branch})` : ""}  ${s.purpose ?? ""}`).join("\n") : "no sessions"), structuredContent: { sessions: list } };
    });

    server.registerTool("lore_session_close", {
      title: "Close knowledge-base session",
      description: "End a session: lore commits what you changed under the person's name and lands it on the knowledge base. The reply says what happened: committed, nothing to commit, or kept on a side branch because it conflicts.",
      inputSchema: { session_id: z.string().describe("The session to close.") },
    }, async ({ session_id }) => {
      try {
        const s = await sessions.close(p, session_id);
        const what = s.changes === "unmerged" ? `kept on the side branch ${s.unmerged_branch}, not landed: ${(s.close_reason ?? "").split("kept on a side branch: ")[1] ?? "it conflicts with changes made since"}. Open a session with branch "${s.unmerged_branch}": lore prepares the files with main merged in, conflict markers where they disagree; resolve them and close it` : s.changes === "committed" ? `committed (${s.commit?.slice(0, 7)}) and landed` : s.changes === "none" ? "nothing changed, nothing committed" : s.changes === "failed" ? `its changes could not be committed (${s.close_reason ?? "see the server's log"}); the files are kept on the server for an administrator, nothing was thrown away` : s.changes;
        return text(`session ${s.id} closed: ${what}`);
      }
      catch (e) { return errorResult(e); }
    });

    server.registerTool("lore_shell", {
      title: "Run a command in the knowledge base",
      description: SHELL_DESCRIPTION,
      inputSchema: {
        session_id: z.string().describe("Session from lore_session_create."),
        command: z.string().min(1).describe("Shell command, run with sh -c in /workspace."),
        cwd: z.string().optional().describe("Working directory relative to /workspace."),
        timeout_ms: z.number().int().min(1000).max(600_000).optional().describe("Default 60000."),
      },
    }, async ({ session_id, command, cwd, timeout_ms }) => {
      try {
        const r = await sessions.exec(p, session_id, command, { cwd, timeoutMs: timeout_ms });
        let out = r.stdout;
        const nl = () => (out && !out.endsWith("\n") ? "\n" : "");
        if (r.stderr) out += `${nl()}--- stderr ---\n${r.stderr}`;
        if (r.exit_code !== 0) out += `${nl()}--- exit code ${r.exit_code} ---`;
        if (r.truncated) out += "\n--- output truncated ---";
        return { content: [{ type: "text" as const, text: out || "(no output)" }], structuredContent: { stdout: r.stdout, stderr: r.stderr, exit_code: r.exit_code, duration_ms: r.duration_ms }, isError: false };
      } catch (e) { return errorResult(e); }
    });

    return server;
  }
}
