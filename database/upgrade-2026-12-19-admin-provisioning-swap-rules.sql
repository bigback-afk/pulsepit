-- Pulsepit administrator provisioning, staff KYC and swap-route policy
-- Apply once to an existing MySQL database before deploying this release.
ALTER TABLE `User`
  ADD COLUMN `isBootstrapAdmin` BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN `staffKycRequired` BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN `staffKycVerifiedAt` DATETIME(3) NULL,
  ADD COLUMN `mustChangePassword` BOOLEAN NOT NULL DEFAULT FALSE;

-- Preserve the originally seeded username=admin as the explicitly exempt bootstrap administrator.
UPDATE `User`
SET `isBootstrapAdmin` = TRUE, `staffKycRequired` = FALSE
WHERE `username` = 'admin' AND `role` = 'admin';

-- Existing non-bootstrap admins are required to complete the staff KYC flow once.
UPDATE `User`
SET `staffKycRequired` = TRUE
WHERE `role` = 'admin' AND `isBootstrapAdmin` = FALSE;

-- NOTE: per-route disablements are stored in PlatformSetting key `swap_route_blocklist`;
-- the API creates that row lazily when the superadmin saves its first route policy.
