-- Tamper-evident audit chain upgrade for databases that already created AdminAuditLog.
-- Run once against the Pulsepit MySQL database after the first superadmin control-centre migration.
ALTER TABLE `AdminAuditLog`
  ADD COLUMN `previousHash` VARCHAR(64) NULL AFTER `userAgent`,
  ADD COLUMN `eventHash` VARCHAR(64) NULL AFTER `previousHash`,
  ADD COLUMN `sequence` BIGINT NULL AFTER `eventHash`,
  ADD INDEX `AdminAuditLog_previousHash_idx` (`previousHash`),
  ADD UNIQUE INDEX `AdminAuditLog_eventHash_key` (`eventHash`),
  ADD UNIQUE INDEX `AdminAuditLog_sequence_key` (`sequence`);

CREATE TABLE `AdminAuditChainHead` (
  `id` INTEGER NOT NULL DEFAULT 1,
  `lastHash` VARCHAR(64) NOT NULL,
  `lastSequence` BIGINT NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `AdminAuditChainHead` (`id`, `lastHash`, `lastSequence`, `updatedAt`)
VALUES (1, REPEAT('0', 64), 0, CURRENT_TIMESTAMP(3));


-- Append-only controls. The application does not update or delete audit entries.
-- Database administrators can still alter/drop triggers, so export the chain to
-- independent write-once storage for stronger evidentiary assurance.
DELIMITER $$
CREATE TRIGGER `AdminAuditLog_no_update` BEFORE UPDATE ON `AdminAuditLog`
FOR EACH ROW BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AdminAuditLog is append-only';
END$$
CREATE TRIGGER `AdminAuditLog_no_delete` BEFORE DELETE ON `AdminAuditLog`
FOR EACH ROW BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AdminAuditLog is append-only';
END$$
DELIMITER ;
