-- Apply only after database/upgrade-2026-12-19-backed-custody-ledger.sql.
-- Enables a superadmin credit only as a full reversal of a prior admin debit.
ALTER TABLE `CustodyLedgerTransaction`
  ADD COLUMN `reversalOfTransactionId` VARCHAR(191) NULL;

CREATE UNIQUE INDEX `CustodyLedgerTransaction_reversalOfTransactionId_key`
  ON `CustodyLedgerTransaction` (`reversalOfTransactionId`);
