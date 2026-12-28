// A choice between a few options that excludes the others, shown as one
// pill with the chosen part filled.
export function Segmented<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  // What is being chosen, for screen readers.
  label: string;
  options: ReadonlyArray<{ value: Value; label: string }>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex max-w-full flex-wrap rounded-[18px] border border-line bg-surface p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`h-8 rounded-full px-3 text-sm font-medium transition-colors ${
            option.value === value
              ? "bg-ink text-surface"
              : "text-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
