-- Pulsepit internal exchange ledger (virtual / non-redeemable positions only).
-- Apply once to the existing MySQL database. The matching Prisma models live in
-- prisma/schema.prisma. This migration does not custody or move blockchain assets.

CREATE TABLE IF NOT EXISTS InternalLedgerAccount (
  id VARCHAR(191) NOT NULL,
  accountKey VARCHAR(140) NOT NULL,
  userId INT NULL,
  asset VARCHAR(16) NOT NULL,
  accountType VARCHAR(32) NOT NULL,
  mode VARCHAR(16) NOT NULL DEFAULT 'virtual',
  balance DECIMAL(38,18) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY InternalLedgerAccount_accountKey_key (accountKey),
  KEY InternalLedgerAccount_userId_asset_accountType_idx (userId, asset, accountType),
  KEY InternalLedgerAccount_asset_accountType_idx (asset, accountType),
  CONSTRAINT InternalLedgerAccount_userId_fkey FOREIGN KEY (userId) REFERENCES User(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS InternalLedgerSnapshot (
  id VARCHAR(191) NOT NULL,
  userId INT NOT NULL,
  asset VARCHAR(16) NOT NULL,
  lastObservedBalance DECIMAL(38,18) NOT NULL DEFAULT 0,
  maxObservedBalance DECIMAL(38,18) NOT NULL DEFAULT 0,
  cumulativeImported DECIMAL(38,18) NOT NULL DEFAULT 0,
  lastSyncedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY InternalLedgerSnapshot_userId_asset_key (userId, asset),
  KEY InternalLedgerSnapshot_userId_lastSyncedAt_idx (userId, lastSyncedAt),
  CONSTRAINT InternalLedgerSnapshot_userId_fkey FOREIGN KEY (userId) REFERENCES User(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS InternalLedgerQuote (
  id VARCHAR(191) NOT NULL,
  userId INT NOT NULL,
  fromAsset VARCHAR(16) NOT NULL,
  toAsset VARCHAR(16) NOT NULL,
  fromAmount DECIMAL(38,18) NOT NULL,
  grossToAmount DECIMAL(38,18) NOT NULL,
  spreadAmount DECIMAL(38,18) NOT NULL,
  feeAmount DECIMAL(38,18) NOT NULL,
  toAmount DECIMAL(38,18) NOT NULL,
  fromUsdPrice DECIMAL(24,10) NOT NULL,
  toUsdPrice DECIMAL(24,10) NOT NULL,
  rate DECIMAL(38,18) NOT NULL,
  notionalUsd DECIMAL(22,8) NOT NULL,
  feeBps INT NOT NULL,
  spreadBps INT NOT NULL,
  priceSource VARCHAR(48) NOT NULL,
  priceObservedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expiresAt DATETIME(3) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'quoted',
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY InternalLedgerQuote_userId_status_expiresAt_idx (userId, status, expiresAt),
  KEY InternalLedgerQuote_createdAt_idx (createdAt),
  CONSTRAINT InternalLedgerQuote_userId_fkey FOREIGN KEY (userId) REFERENCES User(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS InternalLedgerTransaction (
  id VARCHAR(191) NOT NULL,
  reference VARCHAR(64) NOT NULL,
  userId INT NOT NULL,
  quoteId VARCHAR(191) NULL,
  reversesTransactionId VARCHAR(191) NULL,
  idempotencyKey VARCHAR(120) NOT NULL,
  kind VARCHAR(24) NOT NULL,
  mode VARCHAR(16) NOT NULL DEFAULT 'virtual',
  fromAsset VARCHAR(16) NOT NULL,
  toAsset VARCHAR(16) NOT NULL,
  fromAmount DECIMAL(38,18) NOT NULL,
  grossToAmount DECIMAL(38,18) NOT NULL,
  spreadAmount DECIMAL(38,18) NOT NULL,
  feeAmount DECIMAL(38,18) NOT NULL,
  toAmount DECIMAL(38,18) NOT NULL,
  rate DECIMAL(38,18) NOT NULL,
  notionalUsd DECIMAL(22,8) NOT NULL,
  feeBps INT NOT NULL DEFAULT 0,
  spreadBps INT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  description VARCHAR(240) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY InternalLedgerTransaction_reference_key (reference),
  UNIQUE KEY InternalLedgerTransaction_quoteId_key (quoteId), UNIQUE KEY InternalLedgerTransaction_reversesTransactionId_key (reversesTransactionId), UNIQUE KEY InternalLedgerTransaction_idempotencyKey_key (idempotencyKey),
  KEY InternalLedgerTransaction_userId_createdAt_idx (userId, createdAt), KEY InternalLedgerTransaction_kind_createdAt_idx (kind, createdAt),
  CONSTRAINT InternalLedgerTransaction_userId_fkey FOREIGN KEY (userId) REFERENCES User(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT InternalLedgerTransaction_quoteId_fkey FOREIGN KEY (quoteId) REFERENCES InternalLedgerQuote(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT InternalLedgerTransaction_reversesTransactionId_fkey FOREIGN KEY (reversesTransactionId) REFERENCES InternalLedgerTransaction(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS InternalLedgerEntry (
  id BIGINT NOT NULL AUTO_INCREMENT,
  transactionId VARCHAR(191) NOT NULL,
  accountId VARCHAR(191) NOT NULL,
  asset VARCHAR(16) NOT NULL,
  amount DECIMAL(38,18) NOT NULL,
  memo VARCHAR(240) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY InternalLedgerEntry_transactionId_asset_idx (transactionId, asset),
  KEY InternalLedgerEntry_accountId_createdAt_idx (accountId, createdAt),
  CONSTRAINT InternalLedgerEntry_transactionId_fkey FOREIGN KEY (transactionId) REFERENCES InternalLedgerTransaction(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT InternalLedgerEntry_accountId_fkey FOREIGN KEY (accountId) REFERENCES InternalLedgerAccount(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER $$
CREATE TRIGGER InternalLedgerEntry_no_update BEFORE UPDATE ON InternalLedgerEntry
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Internal ledger postings are immutable'; END$$
CREATE TRIGGER InternalLedgerEntry_no_delete BEFORE DELETE ON InternalLedgerEntry
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Internal ledger postings are immutable'; END$$
CREATE TRIGGER InternalLedgerTransaction_no_update BEFORE UPDATE ON InternalLedgerTransaction
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Internal ledger transactions are immutable'; END$$
CREATE TRIGGER InternalLedgerTransaction_no_delete BEFORE DELETE ON InternalLedgerTransaction
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Internal ledger transactions are immutable'; END$$
DELIMITER ;
