import { PERIOD_PRESETS } from '../lib/days';

type Period = { from: string; to: string };

/** Du … au …, avec les périodes courantes en un clic. */
export function PeriodFilter({ value, onChange }: { value: Period; onChange: (period: Period) => void }) {
  return (
    <>
      <div className="report-actions">
        {PERIOD_PRESETS.map((preset) => (
          <button key={preset.label} type="button" className="text-button" onClick={() => onChange(preset.period())}>
            {preset.label}
          </button>
        ))}
      </div>
      <div className="form-grid stock-line">
        <label>
          Du
          <input type="date" max={value.to} value={value.from} onChange={(event) => onChange({ ...value, from: event.target.value })} />
        </label>
        <label>
          Au
          <input type="date" min={value.from} value={value.to} onChange={(event) => onChange({ ...value, to: event.target.value })} />
        </label>
      </div>
    </>
  );
}
