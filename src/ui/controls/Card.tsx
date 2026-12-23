import { useState, type ReactNode } from 'react';

interface CardProps {
  /** Exposed as `data-style` on the header button. */
  id: string;
  title: string;
  description: string;
  selected: boolean;
  onSelect(): void;
  /** A card with a body is an accordion; `expanded` applies only to the selected one. */
  body?: ReactNode;
  expanded?: boolean;
}

/** A radio-like option card. */
export function Card({ id, title, description, selected, onSelect, body, expanded = false }: CardProps) {
  const accordion = body !== undefined;
  const open = selected && expanded;
  // The body stays mounted after deselection until it has finished collapsing.
  const [mounted, setMounted] = useState(selected);
  if (selected && !mounted) setMounted(true);

  return (
    <div
      className={`rounded-[11px] border transition-colors duration-200 ${
        selected ? 'border-transparent bg-selected' : 'border-raised'
      }`}
    >
      <button
        type="button"
        data-style={id}
        aria-pressed={selected}
        aria-expanded={accordion ? open : undefined}
        onClick={onSelect}
        className="flex h-10 w-full items-center gap-[11px] rounded-[10px] px-3 text-left"
      >
        <span
          aria-hidden="true"
          className={`flex size-4 flex-none items-center justify-center rounded-full border-[1.5px] ${
            selected ? 'border-accent' : 'border-radio'
          }`}
        >
          <span className={`size-2 rounded-full ${selected ? 'bg-accent' : ''}`} />
        </span>
        <span className="font-semibold">{title}</span>
        <span className="text-[12px] text-muted">{description}</span>
        {accordion && (
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 20 20"
            className={`ml-auto fill-muted transition-transform duration-[250ms] ${open ? 'rotate-180' : ''}`}
          >
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
            />
          </svg>
        )}
      </button>
      {accordion && (
        <div
          className={`grid transition-[grid-template-rows] duration-300 ease-[ease] ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && !selected) setMounted(false);
          }}
        >
          <div className={`min-h-0 overflow-hidden transition-[visibility] duration-300 ${open ? 'visible' : 'invisible'}`}>
            {mounted && body}
          </div>
        </div>
      )}
    </div>
  );
}
