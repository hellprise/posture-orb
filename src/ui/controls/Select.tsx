import { useId } from 'react';

interface SelectProps {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  disabled?: boolean;
  onChange(value: string): void;
}

export function Select({ label, options, value, disabled, onChange }: SelectProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[12px] font-medium text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-[9px] border border-line-strong bg-raised px-2.5 text-[13px] text-fg disabled:opacity-50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
