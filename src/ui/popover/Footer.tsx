export function Footer({ onQuit }: { onQuit(): void }) {
  return (
    <footer className="flex shrink-0 items-center justify-between border-t border-raised px-4 py-2">
      <span className="text-[11px] text-muted">100% local · zero cloud</span>
      <button type="button" onClick={onQuit} className="group flex h-8 items-center gap-[9px] rounded-[7px] text-[13px] font-medium text-fg">
        Quit
        <span className="flex h-6 w-8 items-center justify-center rounded-[7px] border border-button bg-button transition-colors duration-150 group-hover:bg-transparent">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path d="M13.293 7.293c-.391.391-.391 1.023 0 1.414l2.293 2.293h-7.586c-.552 0-1 .448-1 1s.448 1 1 1h7.586l-2.293 2.293c-.391.391-.391 1.023 0 1.414.195.195.451.293.707.293s.512-.098.707-.293l4.707-4.707-4.707-4.707c-.391-.391-1.023-.391-1.414 0z" />
          </svg>
        </span>
      </button>
    </footer>
  );
}
