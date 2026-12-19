import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TeamOption } from "../types/api";

export function TeamCombobox({
  teams,
  value,
  onChange,
}: {
  teams: TeamOption[];
  value: string;
  onChange: (teamId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selected = teams.find((t) => t.team_id === value);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? teams
      : teams.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.team_id === q ||
            t.other_names.some((n) => n.toLowerCase().includes(q)),
        );
    return list.slice(0, 80);
  }, [teams, query]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  useEffect(() => setActive(0), [query]);

  const choose = (t: TeamOption) => {
    onChange(t.team_id);
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };

  return (
    <div ref={rootRef} className="relative">
      <label className="tool w-60 pr-2 focus-within:border-c9/60">
        <span className="k">Team</span>
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label="Team"
          className="h-full min-w-0 flex-1 bg-transparent text-[12px] font-medium text-fg outline-none placeholder:text-fg-3"
          placeholder={selected ? selected.name : "Search teams…"}
          value={open ? query : selected ? selected.name : ""}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(matches.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && open && matches[active]) {
              e.preventDefault();
              choose(matches[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
              setQuery("");
            }
          }}
        />
        <svg width="10" height="10" viewBox="0 0 16 16" className="shrink-0 text-fg-3" aria-hidden>
          <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </label>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-40 mt-1 max-h-80 w-full min-w-72 overflow-auto rounded-[4px] border border-line-strong bg-panel py-1"
        >
          {matches.length === 0 && <li className="px-3 py-2 text-[12px] text-fg-3">No teams match “{query}”</li>}
          {matches.map((t, i) => (
            <li
              key={t.team_id}
              role="option"
              aria-selected={t.team_id === value}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(t);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-[12px] ${
                i === active ? "bg-raised text-fg" : "text-fg-2"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.is_cloud9 ? "bg-c9" : "bg-transparent"}`} aria-hidden />
                <span className={`truncate ${t.team_id === value ? "text-c9" : ""}`}>{t.name}</span>
              </span>
              <span className="num shrink-0 text-[11px] text-fg-3">{t.valid_series} ser</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
