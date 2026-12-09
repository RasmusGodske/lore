import { CanActivate, ExecutionContext, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { SessionsRepository } from "./sessions.repository";
import { forbidden, sessionNotFound } from "../api";

/**
 * Mutating a session (exec, close) is allowed for its owner or an admin.
 * Reading any session is allowed for everyone; this guard is only on mutating routes.
 */
/** The route is for the session's owner alone, an administrator included only as themselves: running commands in a session. */
export const OwnerOnly = () => SetMetadata("lore.session.owner-only", true);

@Injectable()
export class SessionAccessGuard implements CanActivate {
  constructor(private readonly sessions: SessionsRepository, private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const id = req.params.id as string;
    const s = this.sessions.get(id);
    if (!s) throw sessionNotFound(id);
    const ownerOnly = this.reflector.get<boolean>("lore.session.owner-only", ctx.getHandler());
    if (s.user_id !== req.principal.user.id && (ownerOnly || !req.principal.user.is_admin)) {
      // Someone who may not even see the session is told it does not exist (as for reading it); an administrator can see it, so is told why not.
      if (!req.principal.user.is_admin) throw sessionNotFound(id);
      throw forbidden("an administrator may end a session but only its owner may run commands in it");
    }
    return true;
  }
}
