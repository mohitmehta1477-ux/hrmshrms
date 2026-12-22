import { useState, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { SlidersHorizontal } from "lucide-react";

type Values = Record<string, string>;
type Field<T> = {
  read: (row: T) => string;
  options?: Values;
  match?: (row: T, value: string) => boolean;
};
type Config<T> = {
  desk: string;
  user?: string;
  search: (row: T) => (string | null | undefined)[];
  placeholder: string;
  fields: Record<string, Field<T>>;
  quick: string[][];
  initial?: Values;
  amount?: (row: T) => number;
  now?: Date;
};
const india = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function day(value: string) {
  if (!value) return "";
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return value;
  const date = new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : value.replace(" ", "T") + "Z");
  return Number.isFinite(date.getTime()) ? india.format(date) : "";
}
export function useIndiaDay() {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const check = () => {
      const now = new Date();
      setClock((old) => (india.format(old) === india.format(now) ? old : now));
    };
    const id = setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, []);
  return { date: clock, today: india.format(clock) };
}
function bounds(values: Values, now: Date) {
  const today = india.format(now);
  const base = new Date(today + "T00:00:00Z");
  const before = (n: number) => new Date(base.getTime() - 86400000 * n).toISOString().slice(0, 10);
  switch (values.period) {
    case "Today":
      return [today, today];
    case "Yesterday":
      return [before(1), before(1)];
    case "This week":
      return [before((base.getUTCDay() + 6) % 7), today];
    case "This month":
      return [today.slice(0, 8) + "01", today];
    case "Custom":
      return [values.from || "", values.to || ""];
    default:
      return ["", ""];
  }
}
type Saved = { name: string; values: Values };
function load(key: string): Saved[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(data))
      return data.filter(
        (item): item is Saved =>
          typeof item?.name === "string" &&
          item.values &&
          typeof item.values === "object" &&
          Object.values(item.values).every((v) => typeof v === "string"),
      );
  } catch {
    return [];
  }
  return [];
}
const control =
  "bg-background border-border min-w-0 max-w-full rounded-lg border px-3 py-2 text-sm";
const title = (s: string) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
export function useDeskFilters<T extends { created_at: string }>(rows: T[], config: Config<T>) {
  const { desk, user, fields, amount, initial = {} } = config;
  const key = "ihe:filters:v1:" + desk + ":" + user;
  const [values, setValues] = useState<Values>(initial);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [saved, setSaved] = useState<{ key: string; items: Saved[] }>();
  const anchor = useRef<HTMLElement>(null);
  const presets = useMemo(
    () => (saved?.key === key ? saved.items : user ? load(key) : []),
    [key, user, saved],
  );
  function store(items: Saved[]) {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      setSaved({ key, items });
      return true;
    } catch {
      toast.error("Browser storage unavailable.");
      return false;
    }
  }
  function change(patch: Values) {
    setPage(1);
    setValues({ ...values, ...patch });
  }
  const clock = useIndiaDay();
  const [from, to] = bounds(values, config.now ?? clock.date);
  const invalid = !!(from && to && from > to);
  const query = values.search?.trim().toLowerCase();
  const filters = Object.entries(fields).filter(([name]) => values[name]);
  const ordered = useMemo(() => {
    const order = values.sort;
    if (order === "Highest amount" && amount) return rows.toSorted((a, b) => amount(b) - amount(a));
    return rows.toSorted(
      (a, b) => (order === "Oldest" ? 1 : -1) * a.created_at.localeCompare(b.created_at),
    );
  }, [rows, values.sort, amount]);
  const matches = ordered.filter((row) => {
    if (invalid) return false;
    if (query && !config.search(row).some((v) => (v ?? "").toLowerCase().includes(query)))
      return false;
    if (from || to) {
      const date = day(row.created_at);
      if (!date || (from && date < from) || (to && date > to)) return false;
    }
    return filters.every(([name, field]) =>
      field.match ? field.match(row, values[name]) : field.read(row) === values[name],
    );
  });
  const size = values.size === "100" ? 100 : values.size === "50" ? 50 : 20;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const current = Math.min(page, pages);
  const offset = (current - 1) * size;
  const sliced = matches.slice(offset, offset + size);
  function go(index: number) {
    setPage(index);
    anchor.current?.scrollIntoView?.({ block: "start" });
  }
  function select(name: string, caption: string, options: Values, empty: string) {
    return (
      <label key={name} className="text-muted-foreground grid min-w-0 gap-1 text-xs">
        {caption}
        <select
          className={control + " text-foreground w-full"}
          value={values[name] || ""}
          onChange={(e) => change({ [name]: e.target.value })}
        >
          <option value="">{empty}</option>
          {Object.entries(options).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
          {values[name] && !Object.hasOwn(options, values[name]) && (
            <option value={values[name]}>Unavailable</option>
          )}
        </select>
      </label>
    );
  }
  function save() {
    const name = window.prompt("Name this view. Search text is excluded.", "")?.trim();
    if (!name) return;
    if (presets.some((p) => p.name === name)) {
      toast.error("Choose another name.");
      return;
    }
    if (store([...presets, { name, values: { ...values, search: "" } }]))
      toast.success("View saved on this device.");
  }
  const controls = (
    <section
      ref={anchor}
      aria-label={desk + " filters"}
      className="ihe-filters scroll-mt-20 bg-card border-border mt-5 space-y-3 rounded-xl border p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={control + " flex-1 basis-48"}
          type="search"
          aria-label={"Search " + desk}
          placeholder={config.placeholder}
          value={values.search || ""}
          onChange={(e) => change({ search: e.target.value })}
        />
        <button
          className={control + " inline-flex items-center gap-2"}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={15} />
          More filters
        </button>
        <button
          className="text-primary px-1 text-sm"
          onClick={() => {
            setValues({});
            setPage(1);
          }}
        >
          Clear all
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {config.quick.map(([name, value, label]) => {
          const active = values[name] === value;
          return (
            <button
              key={label}
              aria-pressed={active}
              className={
                "rounded-full border px-3 py-1.5 text-sm " +
                (active
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-border hover:bg-muted")
              }
              onClick={() => change({ [name]: active ? "" : value })}
            >
              {label}
            </button>
          );
        })}
      </div>
      {expanded && (
        <div className="grid grid-cols-1 items-end gap-3 min-[365px]:grid-cols-2 lg:grid-cols-4">
          {Object.entries(fields).map(([name, field]) =>
            select(
              name,
              name,
              field.options ??
                Object.fromEntries(
                  [...new Set(rows.map(field.read).filter(Boolean))]
                    .toSorted()
                    .map((v) => [v, title(v)]),
                ),
              "All",
            ),
          )}
          {select(
            "period",
            "Created date · IST",
            Object.fromEntries(
              ["Today", "Yesterday", "This week", "This month", "Custom"].map((v) => [v, v]),
            ),
            "Any date",
          )}
          {values.period === "Custom" &&
            ["from", "to"].map((name) => (
              <label key={name} className="grid min-w-0 gap-1 text-xs">
                {title(name)}
                <input
                  className={control}
                  type="date"
                  value={values[name] || ""}
                  onChange={(e) => change({ [name]: e.target.value })}
                />
              </label>
            ))}
          {user && (
            <button className={control} disabled={invalid} onClick={save}>
              Save filters
            </button>
          )}
        </div>
      )}
      {invalid && (
        <p role="alert" className="text-destructive text-sm">
          From must be on or before To.
        </p>
      )}
      {presets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Saved views{" "}
          {presets.map((p) => (
            <span key={p.name} className="bg-muted inline-flex max-w-full rounded-md">
              <button
                className="truncate px-2 py-1"
                onClick={() => {
                  setValues(p.values);
                  setPage(1);
                }}
              >
                {p.name}
              </button>
              <button
                className="px-2"
                aria-label={"Delete view " + p.name}
                onClick={() => store(presets.filter((x) => x !== p))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {filters.map(([name, f]) => (
          <button
            key={name}
            className="bg-primary/5 text-primary rounded-md px-2 py-1"
            onClick={() => change({ [name]: "" })}
          >
            {name} · {f.options?.[values[name]] ?? title(values[name])} ×
          </button>
        ))}
        {values.period && (
          <button
            className="bg-primary/5 text-primary rounded-md px-2 py-1"
            onClick={() => change({ period: "" })}
          >
            Created ·{" "}
            {values.period === "Custom" ? (from || "Any") + " – " + (to || "Any") : values.period} ×
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <span aria-live="polite" className="text-muted-foreground mr-auto pb-2 text-sm">
          {matches.length ? offset + 1 : 0}–{offset + sliced.length} of {matches.length} matches ·{" "}
          {rows.length} total
        </span>
        {select(
          "sort",
          "Sort by",
          amount ? { Oldest: "Oldest", "Highest amount": "Highest amount" } : { Oldest: "Oldest" },
          "Latest",
        )}
        {select("size", "Per page", { "50": "50", "100": "100" }, "20")}
      </div>
    </section>
  );
  const pager = pages > 1 && (
    <div className="my-5 flex items-center justify-center gap-3 text-sm">
      <button
        className={control + " disabled:opacity-40"}
        disabled={current === 1}
        onClick={() => go(current - 1)}
      >
        Previous
      </button>
      {current} / {pages}
      <button
        className={control + " disabled:opacity-40"}
        disabled={current === pages}
        onClick={() => go(current + 1)}
      >
        Next
      </button>
    </div>
  );
  return { controls, pager, items: sliced, values, change };
}
