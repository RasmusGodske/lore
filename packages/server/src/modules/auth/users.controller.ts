import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { UsersService, UserRow } from "./users.service";
import { AdminGuard } from "./admin.guard";
import { CreateMachineDto, CreateTokenDto, MachineCreatedDto, TokenDto, CreatedTokenDto, CreateUserDto, UpdateUserDto, UserDto } from "./dto";
import { WebSessionsService } from "./web-sessions.service";
import { ActivityService } from "../activity";
import { TokensService } from "./tokens.service";
import { badRequest } from "../api";

const toUserDto = (u: UserRow): UserDto => ({
  id: u.id, name: u.name, email: u.email, kind: u.kind, admin: u.is_admin === 1, disabled: !!u.disabled_at,
  needs_email: u.kind === "person" && !u.email, created_at: u.created_at, last_sign_in_at: null, last_sign_in_method: null,
});

@ApiTags("users")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/users")
export class UsersController {
  constructor(private readonly users: UsersService, private readonly tokens: TokensService, private readonly web: WebSessionsService, private readonly activity: ActivityService) {}

  private dto(u: UserRow): UserDto {
    const last = this.activity.lastSignIn(u.id);
    return { ...toUserDto(u), last_sign_in_at: last?.at ?? null, last_sign_in_method: last?.method ?? null };
  }

  @Get()
  @ZodResponse({ status: 200, type: [UserDto], description: "All users (admin only)" })
  list() { return this.users.list().map((u) => this.dto(u)); }

  @Get(":id")
  @ApiOperation({ summary: "One user (admin only)" })
  @ZodResponse({ status: 200, type: UserDto })
  one(@Param("id") id: string) { const u = this.users.byId(id); if (!u) throw badRequest(`no user '${id}'`); return this.dto(u); }

  @Post()
  @ZodResponse({ status: 201, type: UserDto, description: "Add a person by email (admin only). They can sign in once they are on the list; there is no automatic account creation" })
  create(@Body() body: CreateUserDto) { return this.dto(this.users.createPerson(body.email, body.admin)); }

  @Get(":id/tokens")
  @ApiOperation({ summary: "A user's tokens: label, when made, when last used, whether revoked (admin only). The token itself is never shown again" })
  @ZodResponse({ status: 200, type: [TokenDto] })
  tokensOf(@Param("id") id: string) {
    if (!this.users.byId(id)) throw badRequest(`no user '${id}'`);
    return this.tokens.listForUser(id).filter((t) => !t.token_hash.includes(":")).map((t) => ({ id: t.id, label: t.label, created_at: t.created_at, last_used_at: t.last_used_at, revoked_at: t.revoked_at }));
  }

  @Post("machines")
  @ApiOperation({ summary: "Create a machine account with its first token (admin only). The token is shown once; lore keeps only a hash" })
  @ZodResponse({ status: 201, type: MachineCreatedDto })
  createMachine(@Body() body: CreateMachineDto) {
    const user = this.users.createMachine(body.name);
    const { token, row } = this.tokens.create(user.id, body.label);
    return { user: this.dto(user), token: { id: row.id, label: row.label, created_at: row.created_at, last_used_at: row.last_used_at, revoked_at: row.revoked_at, token } };
  }

  @Patch(":id")
  @ApiOperation({ summary: "Make or unmake an administrator, disable or enable, add an email (admin only). The last administrator cannot be removed" })
  @ZodResponse({ status: 200, type: UserDto })
  update(@Param("id") id: string, @Body() body: UpdateUserDto) {
    const u = this.users.byId(id);
    if (!u) throw badRequest(`no user '${id}'`);
    const losesAdmin = u.is_admin && !u.disabled_at && (body.admin === false || body.disabled === true);
    if (losesAdmin && this.users.adminCount() <= 1) throw badRequest("this is the last administrator; make someone else one first");
    const updated = this.users.update(id, body);
    if (body.disabled) this.web.endAllFor(id);
    return this.dto(updated);
  }

  @Post(":id/tokens")
  @ApiOperation({ summary: "Mint a token for a user (admin only). How a new user gets their first token; afterwards they mint their own" })
  @ZodResponse({ status: 201, type: CreatedTokenDto })
  mintToken(@Param("id") id: string, @Body() body: CreateTokenDto): CreatedTokenDto {
    const user = this.users.byId(id) ?? this.users.byName(id);
    if (!user) throw badRequest(`no user '${id}'`);
    if (user.kind === "person") throw badRequest("people connect by signing in; tokens are for machine accounts");
    const { token, row } = this.tokens.create(user.id, body.label);
    return { id: row.id, label: row.label, created_at: row.created_at, last_used_at: row.last_used_at, revoked_at: row.revoked_at, token };
  }
}
