export function parseUnits(value: string | number, decimals: number): bigint;
export function formatUnits(value: bigint | string, decimals: number): string;
export function calculateConversionUnits(input: {
  amount: string | number;
  fromPriceUsd: string | number;
  toPriceUsd: string | number;
  fromDecimals: number;
  toDecimals: number;
  feeBps: number;
  spreadBps: number;
}): {
  inputUnits: bigint; grossToUnits: bigint; spreadUnits: bigint; feeUnits: bigint; netToUnits: bigint;
  fromAmount: string; grossToAmount: string; spreadAmount: string; feeAmount: string; toAmount: string;
};
