-- Pulsepit backed custody ledger, customer reserve addresses and signer-backed payouts.
-- Back up production data and apply exactly once before deploying the matching code.
-- This migration does not convert or redeem existing virtual InternalLedgerAccount balances.

CREATE TABLE `CustodyReserveAccount` (
  `id` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `chain` VARCHAR(24) NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `address` VARCHAR(180) NOT NULL,
  `providerAddressRef` VARCHAR(191) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'active',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CustodyReserveAccount_userId_asset_key` (`userId`, `asset`),
  UNIQUE INDEX `CustodyReserveAccount_chain_address_key` (`chain`, `address`),
  INDEX `CustodyReserveAccount_chain_asset_status_idx` (`chain`, `asset`, `status`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyReserveAccount_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustodyLedgerAccount` (
  `id` VARCHAR(191) NOT NULL,
  `accountKey` VARCHAR(160) NOT NULL,
  `userId` INTEGER NULL,
  `asset` VARCHAR(16) NOT NULL,
  `accountType` VARCHAR(32) NOT NULL,
  `balance` DECIMAL(38,18) NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CustodyLedgerAccount_accountKey_key` (`accountKey`),
  INDEX `CustodyLedgerAccount_userId_asset_accountType_idx` (`userId`, `asset`, `accountType`),
  INDEX `CustodyLedgerAccount_asset_accountType_idx` (`asset`, `accountType`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyLedgerAccount_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustodyLedgerTransaction` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `userId` INTEGER NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `chain` VARCHAR(24) NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `amount` DECIMAL(38,18) NOT NULL,
  `idempotencyKey` VARCHAR(120) NOT NULL,
  `txHash` VARCHAR(180) NULL,
  `status` VARCHAR(24) NOT NULL,
  `description` VARCHAR(240) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CustodyLedgerTransaction_reference_key` (`reference`),
  UNIQUE INDEX `CustodyLedgerTransaction_idempotencyKey_key` (`idempotencyKey`),
  INDEX `CustodyLedgerTransaction_userId_createdAt_idx` (`userId`, `createdAt`),
  INDEX `CustodyLedgerTransaction_kind_createdAt_idx` (`kind`, `createdAt`),
  INDEX `CustodyLedgerTransaction_chain_txHash_idx` (`chain`, `txHash`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyLedgerTransaction_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustodyLedgerEntry` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `transactionId` VARCHAR(191) NOT NULL,
  `accountId` VARCHAR(191) NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `amount` DECIMAL(38,18) NOT NULL,
  `memo` VARCHAR(240) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `CustodyLedgerEntry_transactionId_asset_idx` (`transactionId`, `asset`),
  INDEX `CustodyLedgerEntry_accountId_createdAt_idx` (`accountId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyLedgerEntry_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `CustodyLedgerTransaction` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CustodyLedgerEntry_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CustodyLedgerAccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustodyDeposit` (
  `id` VARCHAR(191) NOT NULL,
  `providerEventId` VARCHAR(191) NOT NULL,
  `userId` INTEGER NOT NULL,
  `accountId` VARCHAR(191) NOT NULL,
  `ledgerTransactionId` VARCHAR(191) NOT NULL,
  `chain` VARCHAR(24) NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `txHash` VARCHAR(180) NOT NULL,
  `fromAddress` VARCHAR(180) NOT NULL,
  `toAddress` VARCHAR(180) NOT NULL,
  `amount` DECIMAL(38,18) NOT NULL,
  `confirmations` INTEGER NOT NULL DEFAULT 0,
  `status` VARCHAR(24) NOT NULL DEFAULT 'confirmed',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CustodyDeposit_providerEventId_key` (`providerEventId`),
  UNIQUE INDEX `CustodyDeposit_ledgerTransactionId_key` (`ledgerTransactionId`),
  UNIQUE INDEX `CustodyDeposit_chain_txHash_accountId_key` (`chain`, `txHash`, `accountId`),
  INDEX `CustodyDeposit_userId_createdAt_idx` (`userId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyDeposit_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CustodyDeposit_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CustodyReserveAccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CustodyDeposit_ledgerTransactionId_fkey` FOREIGN KEY (`ledgerTransactionId`) REFERENCES `CustodyLedgerTransaction` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustodyWithdrawal` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `userId` INTEGER NOT NULL,
  `accountId` VARCHAR(191) NOT NULL,
  `chain` VARCHAR(24) NOT NULL,
  `asset` VARCHAR(16) NOT NULL,
  `toAddress` VARCHAR(180) NOT NULL,
  `amount` DECIMAL(38,18) NOT NULL,
  `estimatedFee` DECIMAL(38,18) NOT NULL,
  `actualFee` DECIMAL(38,18) NULL,
  `providerQuoteId` VARCHAR(191) NOT NULL,
  `quoteExpiresAt` DATETIME(3) NOT NULL,
  `idempotencyKey` VARCHAR(120) NOT NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'requested',
  `holdTransactionId` VARCHAR(191) NOT NULL,
  `ledgerSettlementTransactionId` VARCHAR(191) NULL,
  `providerTransferId` VARCHAR(191) NULL,
  `txHash` VARCHAR(180) NULL,
  `confirmations` INTEGER NOT NULL DEFAULT 0,
  `ledgerSettledAt` DATETIME(3) NULL,
  `confirmedAt` DATETIME(3) NULL,
  `failureReason` VARCHAR(240) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CustodyWithdrawal_reference_key` (`reference`),
  UNIQUE INDEX `CustodyWithdrawal_idempotencyKey_key` (`idempotencyKey`),
  UNIQUE INDEX `CustodyWithdrawal_ledgerSettlementTransactionId_key` (`ledgerSettlementTransactionId`),
  UNIQUE INDEX `CustodyWithdrawal_txHash_key` (`txHash`),
  INDEX `CustodyWithdrawal_userId_createdAt_idx` (`userId`, `createdAt`),
  INDEX `CustodyWithdrawal_status_updatedAt_idx` (`status`, `updatedAt`),
  INDEX `CustodyWithdrawal_accountId_status_idx` (`accountId`, `status`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustodyWithdrawal_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CustodyWithdrawal_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CustodyReserveAccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Append-only custody ledger records. Runtime role should not have UPDATE/DELETE privileges
-- on CustodyLedgerEntry or CustodyLedgerTransaction in production. If operationally feasible,
-- add BEFORE UPDATE and BEFORE DELETE triggers identical to the existing internal-ledger guards.

DELIMITER $$
CREATE TRIGGER CustodyLedgerEntry_no_update BEFORE UPDATE ON CustodyLedgerEntry
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Custody ledger postings are immutable'; END$$
CREATE TRIGGER CustodyLedgerEntry_no_delete BEFORE DELETE ON CustodyLedgerEntry
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Custody ledger postings are immutable'; END$$
CREATE TRIGGER CustodyLedgerTransaction_no_update BEFORE UPDATE ON CustodyLedgerTransaction
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Custody ledger transactions are immutable'; END$$
CREATE TRIGGER CustodyLedgerTransaction_no_delete BEFORE DELETE ON CustodyLedgerTransaction
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Custody ledger transactions are immutable'; END$$
DELIMITER ;
