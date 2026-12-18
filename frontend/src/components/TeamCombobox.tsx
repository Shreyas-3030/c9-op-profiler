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
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        className="control pr-8"
        placeholder={selected ? `${selected.name}` : "Search teams…"}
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
      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-slate-500">▾</span>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-72 w-full min-w-64 overflow-auto rounded-md border border-white/10 bg-ink-850 py-1 shadow-2xl shadow-black/60"
        >
          {matches.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">No teams match “{query}”</li>}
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
              className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-sm ${
                i === active ? "bg-c9/10 text-slate-100" : "text-slate-300"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {t.is_cloud9 && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-c9" aria-label="Cloud9" />}
                <span className="truncate">{t.name}</span>
                {t.team_id === value && <span className="text-c9">✓</span>}
              </span>
              <span className="num shrink-0 text-[10px] text-slate-500">
                {t.valid_series} series · #{t.team_id}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
