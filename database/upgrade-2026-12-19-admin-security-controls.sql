-- Apply once to a database that has the 2026-12-18 admin-control-plane schema
-- but has NOT already been synced with the 2026-12-19 Prisma schema.
-- Review against INFORMATION_SCHEMA before applying if any fields already exist.

ALTER TABLE `User`
  ADD COLUMN `mfaFailedAttempts` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `mfaLockedUntil` DATETIME(3) NULL;

ALTER TABLE `AiCopyBot`
  ADD COLUMN `minConfidenceBps` INTEGER NOT NULL DEFAULT 7000,
  ADD COLUMN `maxSignalUsd` DECIMAL(18,2) NOT NULL DEFAULT 250.00;

CREATE TABLE IF NOT EXISTS `StaffMfaRecoveryCode` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `userId` INTEGER NOT NULL,
  `tokenHash` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `usedAt` DATETIME(3) NULL,
  UNIQUE INDEX `StaffMfaRecoveryCode_tokenHash_key` (`tokenHash`),
  INDEX `StaffMfaRecoveryCode_userId_usedAt_idx` (`userId`, `usedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `StaffMfaRecoveryCode_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `User` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
