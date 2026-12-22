import { DailySheet } from "./DailySheet";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { socialRequest as request } from "@/lib/crm/social";
import { card, field } from "./shared";

type Person = {
  id: string;
  name: string;
  code?: string;
  active?: number;
  joined?: string;
  team?: string;
};
type List = { people: Person[]; steps: Record<string, Record<string, string>> };
type Items = {
  items: { phase: string; item: string; done: number; actor: string; stamp: string }[];
};
const problem = (e: Error) => toast.error(e.message);
export function Checklist({ me }: { me: string }) {
  const [user, pick] = useState(""),
    [phase, select] = useState("onboarding");
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ["hr-checklist", me],
    queryFn: () => request<List>("hr-checklist", {}),
  });
  const key = ["hr-steps", me, user];
  const state = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: () => request<Items>("hr-checklist", { user }),
  });
  const save = useMutation({
    mutationFn: (change: { phase: string; item: string; done: boolean }) =>
      request<Items>("hr-checklist", { user, change }),
    onSuccess: (r) => {
      client.setQueryData(key, r);
    },
    onError: problem,
  });
  const options = Object.entries(list.data?.steps[phase] ?? {});
  const done = state.data?.items.filter((x) => x.phase === phase && x.done).length ?? 0;
  return (
    <section className={card}>
      <h2 className="text-section">Onboarding & exit checklist</h2>
      <p className="my-2 text-sm text-muted-foreground">
        Record steps after completing them. Ticking a box does not change access, payroll or
        employment.
      </p>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Checklist employee"
          className={field + " sm:max-w-sm"}
          value={user}
          disabled={save.isPending}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">Select employee</option>
          {list.data?.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {p.code} {p.active ? "" : "(inactive)"}
            </option>
          ))}
        </select>
        {["onboarding", "exit"].map((k) => (
          <Button
            key={k}
            disabled={save.isPending}
            variant={phase === k ? "default" : "outline"}
            onClick={() => select(k)}
          >
            {k === "exit" ? "Exit" : "Onboarding"}
          </Button>
        ))}
      </div>
      <p role="alert">{list.error?.message || state.error?.message}</p>
      {user && state.data && (
        <>
          <p className="mt-4 text-sm">
            {done} of {options.length} complete
          </p>
          <progress className="w-full accent-primary" max={options.length || 1} value={done} />
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map(([item, label]) => {
              const record = state.data.items.find((x) => x.phase === phase && x.item === item);
              return (
                <label key={item} className="rounded-lg border p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mr-2 accent-primary"
                    checked={!!record?.done}
                    disabled={save.isPending || state.isFetching}
                    onChange={(e) => save.mutate({ phase, item, done: e.target.checked })}
                  />
                  {label}
                  {record && (
                    <small className="block pl-5 text-muted-foreground">
                      {record.actor} · {record.stamp.slice(0, 16)} UTC
                    </small>
                  )}
                </label>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

export function DocumentExpiry({
  id,
  expires,
  manage,
}: {
  id: string;
  expires: string;
  manage: boolean;
}) {
  const [date, set] = useState(expires);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => request("hr-document-expiry", { id, expires: date || null }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["employee-documents"] });
      toast.success("Expiry updated");
    },
    onError: problem,
  });
  const [today] = useState(() => new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  const left = (Date.parse(expires) - Date.parse(today)) / 86400000;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {expires && (
        <strong className={left <= 30 ? "text-destructive" : ""}>
          {left < 0 ? "Expired" : left === 0 ? "Expires today" : "Expires"} · {expires}
        </strong>
      )}
      {manage && (
        <>
          <input
            className="max-w-full rounded border bg-background px-2 py-2"
            type="date"
            aria-label="Document expiry"
            disabled={save.isPending}
            value={date}
            onChange={(e) => set(e.target.value)}
          />
          {date !== expires && (
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
              {date ? "Save expiry" : "Remove expiry"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
type Calendar = {
  today: string;
  weekOffs: number[];
  holidays: { dateKey: string; title: string }[];
  leaves: { user_id: string; start_date: string; end_date: string; status: string }[];
  attendance: {
    user_id: string;
    work_date: string;
    status: string;
    check_in?: string | null;
    check_out?: string | null;
    approved?: number;
    stamp?: string;
  }[];
};
type Row = Person & { days: number; pending: number; total: number; done: number };
export type Report = Calendar & { people: Row[] };
export function TeamMonth({
  period,
  view,
  me,
  self = false,
  daily = false,
}: {
  period: string;
  view: "calendar" | "performance";
  me: string;
  self?: boolean;
  daily?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const query = useQuery({
    queryKey: ["attendance", "team-month", me, period, view, self],
    queryFn: () => request<Report>("hr-team-month", { period, view, self }),
    refetchInterval: 120000,
  });
  const data = query.data;
  const people =
    data?.people.filter((p) =>
      (p.name + " " + (p.team ?? "")).toLowerCase().includes(filter.toLowerCase()),
    ) ?? [];
  const page = Math.min(index, Math.max(0, Math.ceil(people.length / 25) - 1));
  return (
    <>
      {daily &&
        !self &&
        view === "calendar" &&
        data &&
        data.today.startsWith(period.slice(0, 7)) && (
          <DailySheet key={me + data.today} data={data} />
        )}
      <section className={card + " min-w-0"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-section">
            {view === "calendar"
              ? self
                ? "My attendance & leave"
                : "Team attendance & leave"
              : "Attendance & task productivity"}
          </h2>
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Refresh
          </Button>
        </div>
        {!self && (
          <Input
            className="my-3 sm:max-w-xs"
            aria-label="Search team"
            placeholder="Employee or department"
            value={filter}
            onChange={(e) => {
              setIndex(0);
              setFilter(e.target.value);
            }}
          />
        )}
        {query.error && <p role="alert">{query.error.message}</p>}
        {query.isLoading && "Loading…"}
        {data &&
          (people.length === 0 ? (
            <p>No matching staff.</p>
          ) : view === "calendar" ? (
            <CalendarGrid key={period} data={data} people={people} period={period} />
          ) : (
            <>
              <p className="my-3 text-sm text-muted-foreground">
                Approved attendance includes work from home and half days. Tasks are project and
                social tasks due this month. Done means project completion or final social approval.
              </p>
              {people.length > 25 && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!page}
                    onClick={() => setIndex(page - 1)}
                  >
                    Previous
                  </Button>
                  {page * 25 + 1}–{Math.min(people.length, (page + 1) * 25)} of {people.length}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={(page + 1) * 25 >= people.length}
                    onClick={() => setIndex(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
              <div className="grid max-h-96 gap-2 overflow-auto">
                {people.slice(page * 25, (page + 1) * 25).map((p) => (
                  <div
                    key={p.id}
                    className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-4"
                  >
                    <strong>
                      {p.name}
                      <small className="block font-normal">{p.team}</small>
                    </strong>
                    <div>
                      {p.days} days worked
                      {p.pending > 0 && (
                        <small className="block">{p.pending} attendance entries pending</small>
                      )}
                    </div>
                    <div>
                      {p.done} / {p.total} done ·{" "}
                      {p.total ? Math.round((100 * p.done) / p.total) + "%" : "—"}
                      <progress
                        value={p.done}
                        max={p.total || 1}
                        className="block w-full accent-primary"
                      />
                    </div>
                    <div>{p.days ? (p.done / p.days).toFixed(2) : "—"} tasks / approved day</div>
                  </div>
                ))}
              </div>
            </>
          ))}
      </section>
    </>
  );
}
function CalendarGrid({
  data,
  period,
  people,
}: {
  data: Calendar;
  period: string;
  people: Person[];
}) {
  const month = period.slice(0, 7);
  const [selected, setDay] = useState(data.today.startsWith(month) ? data.today : period);
  const dates = Array.from({ length: 31 }, (_, i) =>
    new Date(Date.parse(period) + i * 86400000).toISOString().slice(0, 10),
  ).filter((x) => x.startsWith(month));
  const members = new Set(people.map((p) => p.id));
  const [planning, setPlanning] = useState(false);
  const attendance = new Map(data.attendance.map((a) => [a.work_date + a.user_id, a]));
  const days = dates.map((date) => {
    const future = date > data.today;
    const weekday = new Date(date).getUTCDay();
    const off =
      data.holidays.find((x) => x.dateKey === date)?.title ||
      (data.weekOffs.includes(weekday) ? "Weekly off" : "");
    const leave = new Map<string, string>();
    for (const l of data.leaves) {
      if (
        members.has(l.user_id) &&
        l.start_date <= date &&
        l.end_date >= date &&
        leave.get(l.user_id) !== "approved"
      )
        leave.set(l.user_id, l.status);
    }
    const rows = people
      .filter((p) => !p.joined || p.joined <= date)
      .map((p) => {
        const mark = attendance.get(date + p.id);
        const approved = leave.get(p.id) === "approved";
        const pending = !approved && leave.get(p.id) === "pending";
        const actual = approved ? "leave" : mark?.status || (off ? "week_off" : "unmarked");
        const plan = pending
          ? "pending"
          : actual === "unmarked" && date >= data.today
            ? "scheduled"
            : actual;
        return { ...p, actual, plan, mark, pending };
      });
    const present = rows.filter((r) => r.actual === "present").length;
    const available = rows.filter((r) =>
      ["present", "work_from_home", "scheduled"].includes(r.plan),
    ).length;
    const count = planning ? available : present;
    const blank = !rows.length || (!planning && future);
    const description =
      off ||
      (!rows.length
        ? "No staff"
        : blank
          ? "Upcoming"
          : count + (planning ? " available" : " present"));
    return { date, weekday, off, rows, future, count, blank, description };
  });
  const current = days.find((d) => d.date === selected);
  const labels: Record<string, string> = {
    present: "Present",
    absent: "Absent",
    leave: "On leave",
    half_day: "Half day",
    work_from_home: "WFH",
    unmarked: "Not marked",
    week_off: "Week off",
    holiday: "Holiday",
    scheduled: "Scheduled",
    pending: "Pending leave",
  };
  const totals = new Map<string, number>();
  for (const row of current?.rows ?? []) {
    const status = planning ? row.plan : row.actual;
    totals.set(status, (totals.get(status) ?? 0) + 1);
  }
  return (
    <>
      <div className="my-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {["Attendance", "Leave planning"].map((title, i) => (
          <button
            type="button"
            key={title}
            aria-pressed={planning === (i === 1)}
            className={
              "rounded-md py-2 text-xs font-semibold " +
              (planning === (i === 1)
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground")
            }
            onClick={() => setPlanning(i === 1)}
          >
            {title}
          </button>
        ))}
      </div>
      <p className="my-2 text-xs text-muted-foreground">
        {planning
          ? "Estimated full-day availability / staff. Scheduled means expected at work. Pending leave is excluded."
          : "Present / staff. WFH and half days are shown separately. Future dates have no attendance count."}
      </p>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <strong key={d}>{d}</strong>
        ))}
        {days.map((d, i) => (
          <button
            key={d.date}
            type="button"
            style={i === 0 ? { gridColumnStart: d.weekday + 1 } : undefined}
            aria-pressed={selected === d.date}
            aria-label={d.date + " " + d.description}
            className={
              "min-w-0 rounded-md py-2 " +
              (selected === d.date
                ? "bg-primary text-primary-foreground"
                : d.off || d.blank
                  ? "bg-muted text-muted-foreground"
                  : d.count < d.rows.length
                    ? "bg-amber-500/15"
                    : "bg-emerald-500/10")
            }
            onClick={() => setDay(d.date)}
          >
            {i + 1}
            <span className="block min-h-4 text-[10px] tabular-nums">
              {d.off ? "Off" : d.blank ? "" : d.count + "/" + d.rows.length}
            </span>
          </button>
        ))}
      </div>
      {current && (
        <div className="mt-3 text-sm">
          <strong>
            {current.date} ·{" "}
            {current.off ||
              (current.blank
                ? current.description
                : current.count +
                  "/" +
                  current.rows.length +
                  (planning ? " available" : " present"))}
          </strong>
          {current.future && !planning && !current.off && current.rows.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Open Leave planning to see expected availability.
            </p>
          )}
          {(planning || !current.future) &&
            (!current.off || (!planning && current.rows.some((p) => p.mark))) && (
              <>
                <div className="my-3 flex flex-wrap gap-1.5">
                  {Array.from(totals, ([status, total]) => (
                    <span
                      key={status}
                      className={
                        "rounded-md px-2 py-1 text-xs font-medium " +
                        (status === "present"
                          ? "bg-emerald-500/15"
                          : status === "absent"
                            ? "bg-red-500/15"
                            : status === "unmarked"
                              ? "bg-muted"
                              : "bg-amber-500/15")
                      }
                    >
                      {labels[status] ?? status} · {total}
                    </span>
                  ))}
                </div>
                <div className="grid max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
                  {current.rows.map((p) => (
                    <div key={p.id} className="min-w-0 rounded-lg border px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="break-words font-medium">{p.name}</span>
                        <span className="text-xs">
                          {planning ? (labels[p.plan] ?? p.plan) : (labels[p.actual] ?? p.actual)}
                        </span>
                      </div>
                      {!planning && (
                        <div className="mt-1 flex flex-wrap gap-x-4 text-xs tabular-nums text-muted-foreground">
                          <span>In {p.mark?.check_in?.slice(0, 5) || "—"}</span>
                          <span>Out {p.mark?.check_out?.slice(0, 5) || "—"}</span>
                          {p.mark && (
                            <span>{p.mark.approved ? "Approved" : "Pending approval"}</span>
                          )}
                          {p.pending && <span>Pending leave</span>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
        </div>
      )}
    </>
  );
}
