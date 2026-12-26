// Small line icons, drawn on a 16px grid in the colour of the text around
// them. They are decoration: the text next to each one says what it means.

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

// Three sliders.
export function SettingsIcon() {
  return (
    <Icon>
      <path d="M2 4h5M11 4h3M2 8h2M8 8h6M2 12h7M13 12h1" />
      <circle cx="9" cy="4" r="1.75" />
      <circle cx="6" cy="8" r="1.75" />
      <circle cx="11" cy="12" r="1.75" />
    </Icon>
  );
}

// A small bar chart: what the paper shows.
export function EvidenceIcon() {
  return (
    <Icon>
      <path d="M3 13V9M8 13V3M13 13V6" />
    </Icon>
  );
}

// A warning triangle: a reason for doubt.
export function CaveatIcon() {
  return (
    <Icon>
      <path d="M8 2.5 14.25 13H1.75L8 2.5ZM8 6.5v3M8 11.4v.1" />
    </Icon>
  );
}

export function UndoIcon() {
  return (
    <Icon>
      <path d="M5.5 3 2.5 6l3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H7" />
    </Icon>
  );
}
