-- Sealed copy of each customer's actual 12-word recovery phrase.
-- Apply once after the base user and wallet-address tables exist.

CREATE TABLE `WalletRecoveryEscrow` (
  `userId` INTEGER NOT NULL,
  `phraseCiphertext` TEXT NOT NULL,
  `wordCount` INTEGER NOT NULL DEFAULT 12,
  `addressFingerprint` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`userId`),
  CONSTRAINT `WalletRecoveryEscrow_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
);
