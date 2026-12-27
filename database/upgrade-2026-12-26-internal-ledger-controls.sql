-- Dual approval limits, customer balance statements and internal-ledger cash movement.
-- Apply after the backed-custody migrations. This does not enable CUSTODY_LEDGER_ENABLED.

CREATE TABLE IF NOT EXISTS `AdjustmentLimit` (
  `asset` VARCHAR(16) NOT NULL,
  `ordinaryLimit` DECIMAL(38, 18) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `updatedByUserId` INT NULL,
  PRIMARY KEY (`asset`)
);

INSERT INTO `AdjustmentLimit` (`asset`, `ordinaryLimit`) VALUES
  ('BTC', 0.050000000000000000),
  ('ETH', 0.250000000000000000),
  ('SOL', 25.000000000000000000),
  ('BNB', 2.000000000000000000),
  ('USD', 500.000000000000000000)
ON DUPLICATE KEY UPDATE `asset` = `asset`;

CREATE TABLE IF NOT EXISTS `BalanceAdjustmentProposal` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `userId` INT NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `direction` VARCHAR(8) NOT NULL,
  `amount` DECIMAL(38, 18) NOT NULL,
  `ordinaryLimit` DECIMAL(38, 18) NOT NULL,
  `reason` VARCHAR(240) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `balanceBefore` DECIMAL(38, 18) NULL,
  `balanceAfter` DECIMAL(38, 18) NULL,
  `requestedByUserId` INT NOT NULL,
  `decidedByUserId` INT NULL,
  `idempotencyKey` VARCHAR(120) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `decidedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `BalanceAdjustmentProposal_reference_key` (`reference`),
  UNIQUE KEY `BalanceAdjustmentProposal_idempotencyKey_key` (`idempotencyKey`),
  KEY `BalanceAdjustmentProposal_userId_createdAt_idx` (`userId`, `createdAt`),
  KEY `BalanceAdjustmentProposal_status_createdAt_idx` (`status`, `createdAt`)
);

CREATE TABLE IF NOT EXISTS `InternalCashAccount` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INT NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `available` DECIMAL(38, 18) NOT NULL DEFAULT 0,
  `held` DECIMAL(38, 18) NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `InternalCashAccount_userId_asset_key` (`userId`, `asset`)
);

CREATE TABLE IF NOT EXISTS `InternalCashTransaction` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `userId` INT NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `chain` VARCHAR(24) NOT NULL,
  `kind` VARCHAR(24) NOT NULL,
  `direction` VARCHAR(8) NOT NULL,
  `amount` DECIMAL(38, 18) NOT NULL,
  `balanceBefore` DECIMAL(38, 18) NOT NULL,
  `balanceAfter` DECIMAL(38, 18) NOT NULL,
  `administratorUserId` INT NULL,
  `approverUserId` INT NULL,
  `reason` VARCHAR(240) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `InternalCashTransaction_reference_key` (`reference`),
  KEY `InternalCashTransaction_userId_createdAt_idx` (`userId`, `createdAt`),
  KEY `InternalCashTransaction_asset_createdAt_idx` (`asset`, `createdAt`),
  KEY `InternalCashTransaction_kind_createdAt_idx` (`kind`, `createdAt`)
);

ALTER TABLE `FiatOnrampOrder`
  ADD COLUMN `exchangeRate` DECIMAL(38, 18) NULL,
  ADD COLUMN `providerFee` DECIMAL(18, 2) NULL,
  ADD COLUMN `networkFee` DECIMAL(18, 2) NULL,
  ADD COLUMN `failureReason` VARCHAR(180) NULL,
  ADD COLUMN `refundReference` VARCHAR(48) NULL,
  ADD COLUMN `refundedAt` DATETIME(3) NULL,
  ADD COLUMN `chargebackReference` VARCHAR(48) NULL,
  ADD COLUMN `chargebackStatus` VARCHAR(32) NULL;
