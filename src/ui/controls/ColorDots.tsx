interface ColorDotsProps {
  /** Accessible name of the group. */
  label: string;
  options: readonly { name: string; hex: string }[];
  value: string;
  onChange(hex: string): void;
}

export function ColorDots({ label, options, value, onChange }: ColorDotsProps) {
  return (
    <div role="group" aria-label={label} className="flex gap-[7px]">
      {options.map((o) => (
        <button
          key={o.hex}
          type="button"
          aria-label={o.name}
          aria-pressed={o.hex === value}
          onClick={() => onChange(o.hex)}
          style={{ backgroundColor: o.hex }}
          className={`size-[22px] rounded-full border-2 border-panel shadow-[0_0_0_1.5px] ${
            o.hex === value ? 'shadow-ring' : 'shadow-transparent'
          }`}
        />
      ))}
    </div>
  );
}
