-- Pulsepit admin/superadmin control-plane settings storage.
-- Safe to apply once; the primary key enforces one row per setting name.
CREATE TABLE IF NOT EXISTS `PlatformSetting` (
  `key` VARCHAR(191) NOT NULL,
  `value` LONGTEXT NOT NULL,
  `description` VARCHAR(240) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedByUserId` INTEGER NULL,
  PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
