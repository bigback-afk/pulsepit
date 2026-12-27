-- Enable native Bitcoin and Solana source-chain swaps through LI.FI.
-- The Bitcoin LI.FI chain ID (20000000000001) exceeds a signed MySQL INT.
-- Convert both stored chain IDs to BIGINT before creating Bitcoin-origin quotes.
ALTER TABLE CrossChainTransfer
  MODIFY COLUMN fromChainId BIGINT NOT NULL,
  MODIFY COLUMN toChainId BIGINT NOT NULL;

-- Route policy is denylist-based. If the setting does not exist, the application
-- now defaults to no blocked pairs; existing operator-configured deny rules are
-- intentionally preserved.


-- Remove only the legacy default Bitcoin -> Solana deny rule. Other operator
-- deny rules remain intact. JSON_SEARCH returns a path such as $[0].
UPDATE PlatformSetting
SET value = JSON_REMOVE(value, JSON_UNQUOTE(JSON_SEARCH(value, 'one', 'bitcoin:solana')))
WHERE `key` = 'swap_route_blocklist'
  AND JSON_VALID(value)
  AND JSON_SEARCH(value, 'one', 'bitcoin:solana') IS NOT NULL;
