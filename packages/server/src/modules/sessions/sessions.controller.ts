import { Body, Controller, Delete, Get, Headers, Param, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiConsumes, ApiHeader, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import type { Request, Response } from "express";
import { SessionsService } from "./sessions.service";
import { SessionAccessGuard, OwnerOnly } from "./session-access.guard";
import { AuditService } from "../audit";
import { CurrentPrincipal } from "../auth";
import type { Principal } from "../auth";
import { AuditEventDto, CreateSessionDto, EventOutputDto, EventsQueryDto, ExecDto, ExecResultDto, ListSessionsQueryDto, SearchSessionsQueryDto, SessionDto, SessionEventsPageDto, SessionPageDto } from "./dto";
import { AppAllowed, badRequest, sessionNotFound } from "../api";

@ApiTags("sessions")
@ApiBearerAuth()
@AppAllowed()
@Controller("sessions")
export class SessionsController {
  constructor(private readonly sessions: SessionsService, private readonly audit: AuditService) {}

  @Post()
  @ApiOperation({ summary: "Create a session in a knowledge base: a fresh sandbox with its own checkout. Needs at least Read access" })
  @ZodResponse({ status: 201, type: SessionDto })
  create(@CurrentPrincipal() p: Principal, @Body() body: CreateSessionDto) {
    return this.sessions.create(p, body);
  }

  @Get()
  @ApiOperation({ summary: "List your sessions, active ones by default. An administrator sees everyone's" })
  @ZodResponse({ status: 200, type: [SessionDto] })
  list(@CurrentPrincipal() p: Principal, @Query() q: ListSessionsQueryDto) {
    return this.sessions.list({ all: q.all, userId: p.user.is_admin ? q.user : p.user.id });
  }

  @Get("search")
  @ApiOperation({ summary: "Sessions a page at a time, newest first, with their changes (committed, none, kept on a side branch). Everyone's own; administrators may ask for scope=all and filter by person, knowledge base and date" })
  @ZodResponse({ status: 200, type: SessionPageDto })
  search(@CurrentPrincipal() p: Principal, @Query() q: SearchSessionsQueryDto) {
    return this.sessions.search(p, { scope: q.scope, person: q.person, state: q.state, kb: q.kb, changes: q.changes, from: q.from, to: q.to, page: q.page, perPage: q.per_page });
  }

  @Get(":id/events")
  @ApiOperation({ summary: "Everything one session did, newest first, a page at a time: each command with its exit code and time. A command's output is fetched separately" })
  @ZodResponse({ status: 200, type: SessionEventsPageDto })
  events(@CurrentPrincipal() p: Principal, @Param("id") id: string, @Query() q: EventsQueryDto) {
    this.sessions.getFor(p, id);
    const r = this.audit.page(id, q.page, q.per_page);
    return {
      total: r.total,
      items: r.items.map((e: any) => ({
        id: e.id, ts: e.ts, op: e.op, cmd: e.cmd, cwd: e.cwd, exit_code: e.exit_code, duration_ms: e.duration_ms, stdout_bytes: e.stdout_bytes, stderr_bytes: e.stderr_bytes,
        has_output: !!e.has_output, truncated: !!e.truncated, detail: e.extra ? JSON.parse(e.extra) : null,
      })),
    };
  }

  @Get(":id/events/:eventId/output")
  @ApiOperation({ summary: "What one command printed (the first part; the event says if it was cut)" })
  @ZodResponse({ status: 200, type: EventOutputDto })
  output(@CurrentPrincipal() p: Principal, @Param("id") id: string, @Param("eventId") eventId: string) {
    this.sessions.requireContentAccess(p, id);
    const o = this.audit.outputOf(id, Number(eventId));
    if (!o) throw sessionNotFound(id);
    return o;
  }

  @Get(":id")
  @ApiOperation({ summary: "Show one session" })
  @ZodResponse({ status: 200, type: SessionDto })
  show(@CurrentPrincipal() p: Principal, @Param("id") id: string) { return this.sessions.getFor(p, id); }

  @Delete(":id")
  @UseGuards(SessionAccessGuard)
  @ApiOperation({ summary: "Close a session: remove its sandbox, commit what it changed as its person and land it on main (or keep it on a side branch if it conflicts)" })
  @ZodResponse({ status: 200, type: SessionDto })
  close(@CurrentPrincipal() p: Principal, @Param("id") id: string) { return this.sessions.close(p, id); }

  @Post(":id/exec")
  @OwnerOnly()
  @UseGuards(SessionAccessGuard)
  @ApiOperation({ summary: "Run a shell command in the session's sandbox. A non-zero exit code is a successful call" })
  @ZodResponse({ status: 200, type: ExecResultDto })
  exec(@CurrentPrincipal() p: Principal, @Param("id") id: string, @Body() body: ExecDto) {
    return this.sessions.exec(p, id, body.command, { cwd: body.cwd, timeoutMs: body.timeout_ms });
  }

  @Post(":id/exec/stdin")
  @OwnerOnly()
  @UseGuards(SessionAccessGuard)
  @ApiOperation({ summary: "Run a shell command with the request body streamed to its stdin. Command and options travel in headers" })
  @ApiConsumes("application/octet-stream")
  @ApiHeader({ name: "x-lore-command", required: true, description: "The command, percent-encoded (encodeURIComponent)" })
  @ApiHeader({ name: "x-lore-cwd", required: false, description: "Working directory relative to /workspace" })
  @ApiHeader({ name: "x-lore-timeout-ms", required: false, description: "Timeout in milliseconds" })
  @ZodResponse({ status: 200, type: ExecResultDto })
  execStdin(
    @CurrentPrincipal() p: Principal, @Param("id") id: string, @Req() req: Request,
    @Headers("x-lore-command") encoded?: string, @Headers("x-lore-cwd") cwd?: string, @Headers("x-lore-timeout-ms") timeout?: string,
  ) {
    if (!encoded) throw badRequest("x-lore-command header is required");
    let command: string;
    try { command = decodeURIComponent(encoded); } catch { throw badRequest("x-lore-command must be percent-encoded"); }
    const timeoutMs = timeout ? Number(timeout) : undefined;
    if (timeoutMs !== undefined && !Number.isFinite(timeoutMs)) throw badRequest("x-lore-timeout-ms must be a number");
    return this.sessions.exec(p, id, command, { cwd: cwd || undefined, timeoutMs, stdin: req });
  }

  @Get(":id/log")
  @ApiOperation({ summary: "The session's audit log, one JSON object per line (application/x-ndjson). Add ?format=json for an array" })
  @ApiProduces("application/x-ndjson", "application/json")
  @ApiOkResponse({ type: [AuditEventDto], description: "Audit events in order" })
  log(@CurrentPrincipal() p: Principal, @Param("id") id: string, @Query("format") format: string | undefined, @Res({ passthrough: true }) res: Response) {
    this.sessions.requireContentAccess(p, id);
    const rows = this.audit.forSession(id);
    if (format === "json") return rows.map(AuditService.toEvent);
    res.type("application/x-ndjson");
    return AuditService.toJsonl(rows);
  }
}
