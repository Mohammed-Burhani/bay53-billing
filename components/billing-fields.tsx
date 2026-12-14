import { billingUnits, stateNames } from "@/lib/billing";

export function StateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <select required value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Select a state</option>
    {Object.entries(stateNames).sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
  </select>;
}

export function UnitField({ value, onChange, exclude = [], disabled, label }: {
  value: string; onChange: (value: string) => void; exclude?: string[]; disabled?: boolean; label?: string;
}) {
  const legacy = value && !billingUnits.some(([code]) => code === value);
  return <select required aria-label={label} disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
    <option value="" disabled>Choose a unit</option>
    {legacy && <option value={value}>{value} (saved unit)</option>}
    {billingUnits.filter(([code]) => code === value || !exclude.includes(code)).map(([code, name]) =>
      <option key={code} value={code}>{name} ({code})</option>)}
  </select>;
}
