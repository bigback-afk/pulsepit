import { prisma } from '@/lib/prisma';

export const PLATFORM_SETTING_DEFAULTS = {
  registrations_open: true,
  live_trading_paused: false,
} as const;

export type PlatformSettingKey = keyof typeof PLATFORM_SETTING_DEFAULTS;

export async function getPlatformSetting<K extends PlatformSettingKey>(key: K): Promise<boolean> {
  const row = await prisma.platformSetting.findUnique({ where: { key } });
  if (!row) return PLATFORM_SETTING_DEFAULTS[key];
  return row.value === 'true';
}

export async function isLiveTradingPaused(): Promise<boolean> {
  return getPlatformSetting('live_trading_paused');
}
