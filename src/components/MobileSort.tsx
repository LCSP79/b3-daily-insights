"use client";

/** Sorting for phones, where tables become cards and column headers are hidden. */
export function MobileSort({
  options,
  value,
  dir,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  dir: 1 | -1;
  onChange: (value: string, dir: 1 | -1) => void;
}) {
  return (
    <div className="mobile-sort">
      <label>
        Ordenar por{" "}
        <select value={value} onChange={(e) => onChange(e.target.value, dir)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        aria-label={
          dir === 1 ? "Crescente; tocar para decrescente" : "Decrescente; tocar para crescente"
        }
        onClick={() => onChange(value, dir === 1 ? -1 : 1)}
      >
        {dir === 1 ? "↑" : "↓"}
      </button>
    </div>
  );
}
