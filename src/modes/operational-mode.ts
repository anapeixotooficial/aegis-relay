import type { OperationalMode } from '../db/types.js';
import type { HoursConfig } from '../presets/loader.js';

export interface ModeResolverInput {
  forceMode: 'AUTO' | OperationalMode;
  circuitBreakerState: string;
  dailySpendUsd: number;
  dailySpendCapUsd: number;
  hours: HoursConfig;
  now?: Date;
}

export function isWithinBusinessHours(hours: HoursConfig, now: Date = new Date()): boolean {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timezone,
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hourNum = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');

  const dayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const day = dayMap[weekdayStr] ?? 1;

  if (!hours.businessDays.includes(day)) return false;
  return hourNum >= hours.startHour && hourNum < hours.endHour;
}

/**
 * Resolves the active operational mode in priority order:
 * 1. Explicit manual override (FORCE_OPERATIONAL_MODE != AUTO)
 * 2. Spend cap reached -> DEGRADED
 * 3. Circuit breaker OPEN -> DEGRADED
 * 4. Outside business hours -> AFTER_HOURS
 * 5. Otherwise -> NORMAL
 */
export function resolveOperationalMode(input: ModeResolverInput): OperationalMode {
  if (input.forceMode !== 'AUTO') {
    return input.forceMode;
  }

  if (input.dailySpendCapUsd > 0 && input.dailySpendUsd >= input.dailySpendCapUsd) {
    return 'DEGRADED';
  }

  if (input.circuitBreakerState === 'OPEN') {
    return 'DEGRADED';
  }

  if (!isWithinBusinessHours(input.hours, input.now)) {
    return 'AFTER_HOURS';
  }

  return 'NORMAL';
}
