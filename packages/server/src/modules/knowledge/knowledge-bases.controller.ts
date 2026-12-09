import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard, CurrentPrincipal, UsersService } from "../auth";
import type { Principal } from "../auth";
import { AppAllowed, badRequest } from "../api";
import { AccessService } from "./access.service";
import { KnowledgeBasesService, KnowledgeBaseRow, GrantLevel } from "./knowledge-bases.service";
import { CreateKnowledgeBaseDto, DeleteKnowledgeBaseQueryDto, GrantDto, KnowledgeBaseDto, SetGrantDto, UpdateKnowledgeBaseDto } from "./dto";

const toDto = (kb: KnowledgeBaseRow, grant: GrantLevel | null): KnowledgeBaseDto => ({
  id: kb.id, slug: kb.slug, name: kb.name, description: kb.description, grant, archived: !!kb.archived_at, created_at: kb.created_at,
});

@ApiTags("knowledge-bases")
@ApiBearerAuth()
@Controller("knowledge-bases")
export class KnowledgeBasesController {
  constructor(private readonly kbs: KnowledgeBasesService, private readonly access: AccessService, private readonly users: UsersService) {}

  @Get()
  @AppAllowed()
  @ApiOperation({ summary: "The knowledge bases the caller can reach, with their grant. An administrator also sees the others, with a null grant" })
  @ZodResponse({ status: 200, type: [KnowledgeBaseDto] })
  list(@CurrentPrincipal() p: Principal) { return this.access.reachable(p.user).map((kb) => toDto(kb, kb.grant)); }

  @Get(":slug")
  @AppAllowed()
  @ZodResponse({ status: 200, type: KnowledgeBaseDto })
  show(@CurrentPrincipal() p: Principal, @Param("slug") slug: string) {
    const kb = this.kbs.require(slug);
    const grant = this.access.levelFor(p.user, kb);
    if (!grant && !p.user.is_admin) this.access.require(p.user, slug, "read"); // answers like a missing one
    return toDto(kb, grant);
  }

  @Post()
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: "Create a knowledge base (admin). The creator gets Read & write" })
  @ZodResponse({ status: 201, type: KnowledgeBaseDto })
  async create(@CurrentPrincipal() p: Principal, @Body() body: CreateKnowledgeBaseDto) {
    const kb = await this.kbs.create(body);
    this.kbs.setGrant(kb.id, p.user.id, "write");
    return toDto(kb, "write");
  }

  @Patch(":slug")
  @UseGuards(AdminGuard)
  @ZodResponse({ status: 200, type: KnowledgeBaseDto })
  update(@CurrentPrincipal() p: Principal, @Param("slug") slug: string, @Body() body: UpdateKnowledgeBaseDto) {
    const kb = this.kbs.update(slug, body);
    return toDto(kb, this.access.levelFor(p.user, kb));
  }

  @Post(":slug/archive")
  @UseGuards(AdminGuard)
  @ZodResponse({ status: 200, type: KnowledgeBaseDto })
  archive(@CurrentPrincipal() p: Principal, @Param("slug") slug: string) {
    const kb = this.kbs.setArchived(slug, true); return toDto(kb, this.access.levelFor(p.user, kb));
  }

  @Post(":slug/unarchive")
  @UseGuards(AdminGuard)
  @ZodResponse({ status: 200, type: KnowledgeBaseDto })
  unarchive(@CurrentPrincipal() p: Principal, @Param("slug") slug: string) {
    const kb = this.kbs.setArchived(slug, false); return toDto(kb, this.access.levelFor(p.user, kb));
  }

  @Delete(":slug")
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: "Delete an archived knowledge base for good, by typing its slug in ?confirm=. Backups already taken are not touched" })
  remove(@Param("slug") slug: string, @Query() q: DeleteKnowledgeBaseQueryDto) {
    if (q.confirm !== slug) throw badRequest("type the slug exactly in ?confirm= to delete");
    this.kbs.delete(slug);
    return { deleted: slug };
  }

  @Get(":slug/grants")
  @UseGuards(AdminGuard)
  @ZodResponse({ status: 200, type: [GrantDto] })
  grants(@Param("slug") slug: string) { return this.kbs.grantsOf(this.kbs.require(slug).id); }

  @Put(":slug/grants/:userId")
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: "Give a person Read or Read & write on a knowledge base (admin)" })
  @ZodResponse({ status: 200, type: GrantDto })
  setGrant(@Param("slug") slug: string, @Param("userId") userId: string, @Body() body: SetGrantDto) {
    const kb = this.kbs.require(slug);
    const user = this.users.byId(userId);
    if (!user) throw badRequest(`no user '${userId}'`);
    this.kbs.setGrant(kb.id, user.id, body.level);
    return { user_id: user.id, user: user.name, level: body.level };
  }

  @Delete(":slug/grants/:userId")
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: "Remove a person's access to a knowledge base (admin)" })
  removeGrant(@Param("slug") slug: string, @Param("userId") userId: string) {
    return { removed: this.kbs.removeGrant(this.kbs.require(slug).id, userId) };
  }
}
