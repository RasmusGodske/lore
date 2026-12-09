import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC = "lore:public";
/** Marks a route as reachable without a bearer token (health, git smart HTTP, OpenAPI). */
export const IS_APP_ALLOWED = "lore:app-allowed";
/** An app connected as a person (an MCP client) may call this route. Every other route refuses an app's token. */
export const AppAllowed = () => SetMetadata(IS_APP_ALLOWED, true);
export const Public = () => SetMetadata(IS_PUBLIC, true);
