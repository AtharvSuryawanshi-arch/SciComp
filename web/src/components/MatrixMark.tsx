export function MatrixMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="Matrix mark"
      focusable="false"
    >
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="26" height="26" />
        <path d="M12 3v26M21 3v26M3 12h26M3 21h26" />
      </g>
      <g fill="var(--active)">
        <rect x="3" y="3" width="9" height="9" />
        <rect x="12" y="12" width="9" height="9" />
        <rect x="21" y="21" width="8" height="8" />
      </g>
    </svg>
  );
}

