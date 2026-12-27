-- Production controls: recovery key registry, customer authorization,
-- account restrictions, posted statements, risk flags and withdrawal reconciliation.
-- Staff phrase ciphertext is unchanged.

CREATE TABLE IF NOT EXISTS `RecoveryKeyRecord` (
  `id` VARCHAR(191) NOT NULL,
  `keyId` VARCHAR(64) NOT NULL,
  `userId` INTEGER NOT NULL,
  `purpose` VARCHAR(40) NOT NULL DEFAULT 'wallet_recovery',
  `algorithm` VARCHAR(40) NOT NULL DEFAULT 'AES-256-GCM',
  `kekLabel` VARCHAR(64) NOT NULL DEFAULT 'DATA_ENCRYPTION_KEY',
  `commitment` VARCHAR(64) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'active',
  `version` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `rotatedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `RecoveryKeyRecord_keyId_key` (`keyId`),
  INDEX `RecoveryKeyRecord_userId_status_idx` (`userId`, `status`),
  CONSTRAINT `RecoveryKeyRecord_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `CustomerRecoveryAuthorization` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'requested',
  `reason` VARCHAR(240) NOT NULL,
  `requestedByRole` VARCHAR(16) NOT NULL,
  `verifierUserId` INTEGER NULL,
  `customerAuthorizedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `CustomerRecoveryAuthorization_userId_status_createdAt_idx` (`userId`, `status`, `createdAt`),
  CONSTRAINT `CustomerRecoveryAuthorization_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `AccountRestriction` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `status` VARCHAR(16) NOT NULL,
  `reason` VARCHAR(240) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `actorUserId` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `AccountRestriction_userId_asset_key` (`userId`, `asset`),
  PRIMARY KEY (`id`),
  CONSTRAINT `AccountRestriction_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `CustomerAccountStatement` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `ledgerClass` VARCHAR(24) NOT NULL,
  `kind` VARCHAR(24) NOT NULL,
  `openingBalance` DECIMAL(38, 18) NOT NULL,
  `amount` DECIMAL(38, 18) NOT NULL,
  `closingBalance` DECIMAL(38, 18) NOT NULL,
  `administratorUserId` INTEGER NULL,
  `approverUserId` INTEGER NULL,
  `reason` VARCHAR(240) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `CustomerAccountStatement_userId_createdAt_idx` (`userId`, `createdAt`),
  CONSTRAINT `CustomerAccountStatement_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `RiskFlag` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `severity` VARCHAR(16) NOT NULL,
  `detail` VARCHAR(240) NOT NULL,
  `reference` VARCHAR(64) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'open',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `RiskFlag_userId_status_createdAt_idx` (`userId`, `status`, `createdAt`),
  CONSTRAINT `RiskFlag_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `WithdrawalReconciliation` (
  `id` VARCHAR(191) NOT NULL,
  `withdrawalId` VARCHAR(191) NULL,
  `reference` VARCHAR(64) NOT NULL,
  `userId` INTEGER NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `amount` DECIMAL(38, 18) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `providerFailure` VARCHAR(240) NULL,
  `duplicateOf` VARCHAR(64) NULL,
  `manualReason` VARCHAR(240) NULL,
  `txHash` VARCHAR(180) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `WithdrawalReconciliation_reference_key` (`reference`),
  CONSTRAINT `WithdrawalReconciliation_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS `WithdrawalReconciliationEvent` (
  `id` VARCHAR(191) NOT NULL,
  `reconciliationId` VARCHAR(191) NOT NULL,
  `fromStatus` VARCHAR(32) NOT NULL,
  `toStatus` VARCHAR(32) NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `reason` VARCHAR(240) NOT NULL,
  `actorUserId` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `WithdrawalReconciliationEvent_reconciliationId_fkey` FOREIGN KEY (`reconciliationId`) REFERENCES `WithdrawalReconciliation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE `AiCopyBot` ADD COLUMN `riskLimitUsd` DECIMAL(18, 2) NOT NULL DEFAULT 250.00;
ALTER TABLE `AiCopyBot` ADD COLUMN `tradingAllocationUsd` DECIMAL(18, 2) NOT NULL DEFAULT 1000.00;
ALTER TABLE `AiCopyBot` ADD COLUMN `maxDrawdownPct` DECIMAL(5, 2) NOT NULL DEFAULT 15.00;
ALTER TABLE `AiCopyBot` ADD COLUMN `stopLossPct` DECIMAL(5, 2) NOT NULL DEFAULT 8.00;
ALTER TABLE `AiCopyBot` ADD COLUMN `maxOpenTrades` INTEGER NOT NULL DEFAULT 3;
ALTER TABLE `AiCopyBot` ADD COLUMN `supportedPairs` VARCHAR(400) NOT NULL DEFAULT '[]';

ALTER TABLE `InternalCashAccount` ADD COLUMN `version` INTEGER NOT NULL DEFAULT 0;
ALTER TABLE `InternalCashTransaction` ADD COLUMN `reversesReference` VARCHAR(64) NULL;
CREATE UNIQUE INDEX `InternalCashTransaction_reversesReference_key` ON `InternalCashTransaction`(`reversesReference`);

CREATE TABLE IF NOT EXISTS `WithdrawalApprovalPolicy` (
  `asset` VARCHAR(16) NOT NULL,
  `threshold` DECIMAL(38, 18) NOT NULL,
  `requireIndependentApproval` BOOLEAN NOT NULL DEFAULT TRUE,
  `riskCheck` BOOLEAN NOT NULL DEFAULT TRUE,
  `updatedAt` DATETIME(3) NOT NULL,
  `updatedByUserId` INTEGER NULL,
  PRIMARY KEY (`asset`)
);

