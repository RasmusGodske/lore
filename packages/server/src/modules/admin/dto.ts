import { z } from "zod";
import { zodDto } from "../api";

export class StatusDto extends zodDto(z.object({
  version: z.string(),
  uptime_s: z.number().int(),
  sandbox_runtime: z.string(),
  sessions: z.object({ active: z.number().int(), total: z.number().int() }),
})) {}
