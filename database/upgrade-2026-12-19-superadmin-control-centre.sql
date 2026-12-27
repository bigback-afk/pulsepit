-- Pulsepit advanced superadmin control centre
-- Run with the configured MySQL schema selected.
CREATE TABLE IF NOT EXISTS `AdminAuditLog` (
  `id` VARCHAR(30) NOT NULL,
  `actorUserId` INT NULL,
  `actorRole` VARCHAR(24) NOT NULL,
  `action` VARCHAR(80) NOT NULL,
  `resource` VARCHAR(80) NOT NULL,
  `resourceId` VARCHAR(120) NULL,
  `severity` VARCHAR(16) NOT NULL DEFAULT 'info',
  `outcome` VARCHAR(16) NOT NULL DEFAULT 'success',
  `reason` VARCHAR(500) NULL,
  `metadata` LONGTEXT NULL,
  `requestId` VARCHAR(80) NULL,
  `ipHash` VARCHAR(64) NULL,
  `userAgent` VARCHAR(255) NULL,
  `previousHash` VARCHAR(64) NULL,
  `eventHash` VARCHAR(64) NULL,
  `sequence` BIGINT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `AdminAuditLog_createdAt_idx` (`createdAt`),
  INDEX `AdminAuditLog_actorUserId_createdAt_idx` (`actorUserId`,`createdAt`),
  INDEX `AdminAuditLog_resource_createdAt_idx` (`resource`,`createdAt`),
  INDEX `AdminAuditLog_action_createdAt_idx` (`action`,`createdAt`),
  INDEX `AdminAuditLog_severity_createdAt_idx` (`severity`,`createdAt`),
  INDEX `AdminAuditLog_outcome_createdAt_idx` (`outcome`,`createdAt`),
  INDEX `AdminAuditLog_previousHash_idx` (`previousHash`),
  UNIQUE INDEX `AdminAuditLog_eventHash_key` (`eventHash`),
  UNIQUE INDEX `AdminAuditLog_sequence_key` (`sequence`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `AdminAuditChainHead` (
  `id` INTEGER NOT NULL DEFAULT 1,
  `lastHash` VARCHAR(64) NOT NULL,
  `lastSequence` BIGINT NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT IGNORE INTO `AdminAuditChainHead` (`id`, `lastHash`, `lastSequence`, `updatedAt`)
VALUES (1, REPEAT('0', 64), 0, CURRENT_TIMESTAMP(3));

CREATE TABLE IF NOT EXISTS `SystemHealthSnapshot` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `overallStatus` VARCHAR(16) NOT NULL,
  `components` LONGTEXT NOT NULL,
  `latencyMs` INTEGER NOT NULL,
  `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `SystemHealthSnapshot_checkedAt_idx` (`checkedAt`),
  INDEX `SystemHealthSnapshot_overallStatus_checkedAt_idx` (`overallStatus`,`checkedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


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
