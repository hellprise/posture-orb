interface SwitchProps {
  checked: boolean;
  onChange(next: boolean): void;
  label: string;
  /** `trailing` puts the label first and pushes the track to the right edge. */
  side?: 'leading' | 'trailing';
  className?: string;
}

export function Switch({ checked, onChange, label, side = 'leading', className = '' }: SwitchProps) {
  const track = (
    <span
      aria-hidden="true"
      className={`relative h-5 w-[34px] flex-none rounded-[10px] ring-1 ring-inset transition-[background-color,box-shadow] duration-200 ${
        checked ? 'bg-accent ring-accent' : 'bg-raised ring-line-strong'
      }`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full transition-[left,background-color] duration-200 ${
          checked ? 'left-4 bg-panel' : 'left-0.5 bg-muted'
        }`}
      />
    </span>
  );
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex items-center text-fg ${side === 'leading' ? 'gap-2.5' : 'w-full justify-between'} ${className}`}
    >
      {side === 'leading' && track}
      {label}
      {side === 'trailing' && track}
    </button>
  );
}
