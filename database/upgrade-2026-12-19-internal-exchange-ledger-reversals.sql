-- Apply ONLY to an installation that already applied an earlier version of
-- upgrade-2026-12-19-internal-exchange-ledger.sql before reversesTransactionId
-- was added. Fresh installations should apply the current full migration only.

SET @has_reversal_column := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'InternalLedgerTransaction'
    AND column_name = 'reversesTransactionId'
);
SET @sql := IF(@has_reversal_column = 0,
  'ALTER TABLE InternalLedgerTransaction ADD COLUMN reversesTransactionId VARCHAR(191) NULL',
  'SELECT 1');
PREPARE add_reversal_column FROM @sql; EXECUTE add_reversal_column; DEALLOCATE PREPARE add_reversal_column;

SET @has_reversal_index := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'InternalLedgerTransaction'
    AND index_name = 'InternalLedgerTransaction_reversesTransactionId_key'
);
SET @sql := IF(@has_reversal_index = 0,
  'ALTER TABLE InternalLedgerTransaction ADD UNIQUE KEY InternalLedgerTransaction_reversesTransactionId_key (reversesTransactionId)',
  'SELECT 1');
PREPARE add_reversal_index FROM @sql; EXECUTE add_reversal_index; DEALLOCATE PREPARE add_reversal_index;

SET @has_reversal_fk := (
  SELECT COUNT(*) FROM information_schema.table_constraints
  WHERE constraint_schema = DATABASE() AND table_name = 'InternalLedgerTransaction'
    AND constraint_name = 'InternalLedgerTransaction_reversesTransactionId_fkey' AND constraint_type = 'FOREIGN KEY'
);
SET @sql := IF(@has_reversal_fk = 0,
  'ALTER TABLE InternalLedgerTransaction ADD CONSTRAINT InternalLedgerTransaction_reversesTransactionId_fkey FOREIGN KEY (reversesTransactionId) REFERENCES InternalLedgerTransaction(id) ON DELETE RESTRICT ON UPDATE CASCADE',
  'SELECT 1');
PREPARE add_reversal_fk FROM @sql; EXECUTE add_reversal_fk; DEALLOCATE PREPARE add_reversal_fk;
