interface SegmentedProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange(value: T): void;
  /** `sm`: 26px items (looks, position). `md`: 28px items (sensitivity). */
  size?: 'sm' | 'md';
  /** Group background: `panel` inside a card, `sunken` directly on the popover. */
  tone?: 'panel' | 'sunken';
}

export function Segmented<T extends string>({ label, options, value, onChange, size = 'sm', tone = 'panel' }: SegmentedProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`grid grid-cols-3 gap-[3px] rounded-lg p-[3px] ${tone === 'panel' ? 'bg-panel' : 'bg-sunken'}`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`rounded-[5px] font-medium whitespace-nowrap transition-colors duration-150 ${
            size === 'sm' ? 'h-[26px] text-[11.5px]' : 'h-7 text-[12px]'
          } ${o.value === value ? 'bg-button text-fg' : 'text-muted'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
