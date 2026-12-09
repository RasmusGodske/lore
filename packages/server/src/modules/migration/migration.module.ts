import { Module } from "@nestjs/common";
import { LegacyUpgradeService } from "./legacy-upgrade.service";

@Module({ providers: [LegacyUpgradeService], exports: [LegacyUpgradeService] })
export class MigrationModule {}
