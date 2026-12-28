export const dayLabel = (day: string) => day.split('-').reverse().join('/');

/** Date du jour à Tunis, décalée d'un nombre de jours. */
export const tunisDay = (offset = 0) =>
  new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const monthDay = (monthOffset: number, day: number) => {
  const [year, month] = tunisDay().split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1 + monthOffset, day)).toISOString().slice(0, 10);
};
export const PERIOD_PRESETS: Array<{ label: string; period: () => { from: string; to: string } }> = [
  { label: 'Aujourd’hui', period: () => ({ from: tunisDay(), to: tunisDay() }) },
  { label: 'Hier', period: () => ({ from: tunisDay(-1), to: tunisDay(-1) }) },
  { label: '7 jours', period: () => ({ from: tunisDay(-6), to: tunisDay() }) },
  { label: 'Ce mois', period: () => ({ from: monthDay(0, 1), to: tunisDay() }) },
  { label: 'Mois dernier', period: () => ({ from: monthDay(-1, 1), to: monthDay(0, 0) }) },
];
