-- Configurable bot efficiency target. This is an operator-defined strategy goal,
-- not historical performance or a win-rate override. Actual metrics remain derived
-- from confirmed closed executions. Apply once after AiCopyBot exists.
ALTER TABLE `AiCopyBot`
  ADD COLUMN `efficiencyTargetPct` DECIMAL(5,2) NOT NULL DEFAULT 65.00;
