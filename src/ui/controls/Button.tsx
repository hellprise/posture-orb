import type { ComponentPropsWithoutRef } from 'react';

const SIZES = {
  sm: 'h-7 rounded-[7px] px-2.5 text-[12px]',
  md: 'h-9 rounded-[9px] px-3.5',
  lg: 'h-11 rounded-[10px] px-4',
};

type ButtonProps = ComponentPropsWithoutRef<'button'> & { size?: keyof typeof SIZES };

export function Button({ size = 'md', className = '', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`border border-button bg-button font-medium transition-colors duration-150 hover:bg-transparent ${SIZES[size]} ${className}`}
    />
  );
}
