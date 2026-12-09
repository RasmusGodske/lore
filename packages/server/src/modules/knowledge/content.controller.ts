import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { parse as parseYaml } from "yaml";
import { CurrentPrincipal } from "../auth";
import type { Principal } from "../auth";
import { AppAllowed, badRequest, TransportError } from "../api";
import { GitRepoService } from "../git";
import { AccessService } from "./access.service";
import { CommitDto, DiffDto, DocumentDto, ContentQueryDto, DiffQueryDto, TreeEntryDto } from "./dto";

const notFound = (what: string) => new TransportError(102, `${what} not found`, 404);

/** Splits `---` front matter from the body. A file that does not start with it has none; one that does but does not parse is shown whole. */
export function splitFrontMatter(text: string): { front_matter: Record<string, unknown> | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { front_matter: null, body: text };
  try {
    const v = parseYaml(m[1]);
    if (v && typeof v === "object" && !Array.isArray(v)) return { front_matter: v as Record<string, unknown>, body: text.slice(m[0].length) };
  } catch { /* fall through */ }
  return { front_matter: null, body: text };
}

/** Reading a knowledge base's files, as the web UI shows them: folders and files, a document with its front matter, a file's history and what each commit changed. Read access is enough. */
@ApiTags("browsing")
@ApiBearerAuth()
@AppAllowed()
@Controller("knowledge-bases/:slug")
export class ContentController {
  constructor(private readonly access: AccessService, private readonly git: GitRepoService) {}

  private repo(p: Principal, slug: string) {
    this.access.require(p.user, slug, "read");
    if (!this.git.exists(slug)) throw notFound("knowledge base");
  }

  @Get("tree")
  @ApiOperation({ summary: "The files and folders directly inside a folder (the root by default), folders first, with when each last changed and by whom" })
  @ZodResponse({ status: 200, type: [TreeEntryDto] })
  async tree(@CurrentPrincipal() p: Principal, @Param("slug") slug: string, @Query() q: ContentQueryDto) {
    this.repo(p, slug);
    try { const t = await this.git.listTree(slug, q.path ?? "", q.rev); if (!t) throw notFound("folder"); return t; }
    catch (e) { if (e instanceof TransportError) throw e; throw badRequest(e instanceof Error ? e.message : "invalid request"); }
  }

  @Get("file")
  @ApiOperation({ summary: "A document: its text, its front matter parsed, and its body; an old version when rev is a commit" })
  @ZodResponse({ status: 200, type: DocumentDto })
  async file(@CurrentPrincipal() p: Principal, @Param("slug") slug: string, @Query() q: ContentQueryDto) {
    this.repo(p, slug);
    if (!q.path) throw badRequest("path is required");
    try {
      const f = await this.git.readFile(slug, q.path, q.rev);
      if (!f) throw notFound("file");
      const parts = f.text === null ? { front_matter: null, body: "" } : splitFrontMatter(f.text);
      return { ...f, ...parts, rev: q.rev ?? "main" };
    } catch (e) { if (e instanceof TransportError) throw e; throw badRequest(e instanceof Error ? e.message : "invalid request"); }
  }

  @Get("history")
  @ApiOperation({ summary: "The commits that touched a file or folder, newest first: when, who, the session it came from and its purpose" })
  @ZodResponse({ status: 200, type: [CommitDto] })
  async history(@CurrentPrincipal() p: Principal, @Param("slug") slug: string, @Query() q: ContentQueryDto) {
    this.repo(p, slug);
    try { return await this.git.history(slug, q.path ?? ""); }
    catch (e) { throw badRequest(e instanceof Error ? e.message : "invalid request"); }
  }

  @Get("diff")
  @ApiOperation({ summary: "What one commit changed in one file, as a unified diff" })
  @ZodResponse({ status: 200, type: DiffDto })
  async diff(@CurrentPrincipal() p: Principal, @Param("slug") slug: string, @Query() q: DiffQueryDto) {
    this.repo(p, slug);
    try { const d = await this.git.fileDiff(slug, q.sha, q.path); if (d === null) throw notFound("commit"); return { sha: q.sha, path: q.path, diff: d }; }
    catch (e) { if (e instanceof TransportError) throw e; throw badRequest(e instanceof Error ? e.message : "invalid request"); }
  }
}
