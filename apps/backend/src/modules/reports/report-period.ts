import { BadRequestException } from '@nestjs/common';

import { ReportComparison } from '@caisse/types';

const DAY_MS = 86_400_000;
/** Une année bissextile complète. */
const MAX_DAYS = 366;

export type Period = { from: string; to: string };

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
const dayOf = (number: number) => new Date(number * DAY_MS).toISOString().slice(0, 10);
const isDay = (day: string) => {
  const number = dayNumber(day);
  return Number.isFinite(number) && dayOf(number) === day;
};

export function assertDay(day: string): void {
  if (!isDay(day)) throw new BadRequestException(`La date ${day} n’existe pas.`);
}

export function assertPeriod({ from, to }: Period): void {
  assertDay(from);
  assertDay(to);
  const days = dayNumber(to) - dayNumber(from) + 1;
  if (days < 1) throw new BadRequestException('La fin de la période précède son début.');
  if (days > MAX_DAYS) throw new BadRequestException('Une période couvre au plus une année.');
}

/** Début de journée à Tunis (UTC+1 toute l'année). */
export const dayStart = (day: string) => new Date(`${day}T00:00:00+01:00`);
export const dayEnd = (day: string) => new Date(dayStart(day).getTime() + DAY_MS);

/** Même jour un an plus tôt ; le 29 février devient le 28. */
function yearBefore(day: string): string {
  const moved = `${String(Number(day.slice(0, 4)) - 1).padStart(4, '0')}${day.slice(4)}`;
  return isDay(moved) ? moved : `${moved.slice(0, 8)}28`;
}

export function comparedPeriod({ from, to }: Period, comparison: ReportComparison): Period {
  if (comparison === 'year') return { from: yearBefore(from), to: yearBefore(to) };
  const length = dayNumber(to) - dayNumber(from) + 1;
  return { from: dayOf(dayNumber(from) - length), to: dayOf(dayNumber(from) - 1) };
}

/** Jour de la période de comparaison qui correspond à un jour du rapport. */
export function comparedDay(day: string, period: Period, comparison: ReportComparison): string {
  if (comparison === 'year') return yearBefore(day);
  return dayOf(dayNumber(day) - (dayNumber(period.to) - dayNumber(period.from) + 1));
}
