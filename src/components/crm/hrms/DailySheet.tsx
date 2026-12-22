import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { socialRequest } from "@/lib/crm/social";
import type { Report } from "./TeamTools";
import { card } from "./shared";

const choices = new Map([
  ["present", "Present"],
  ["absent", "Absent"],
  ["half_day", "Half day"],
  ["work_from_home", "WFH"],
  ["leave", "Leave"],
  ["week_off", "Week off"],
  ["holiday", "Holiday"],
]);
type Entry = {
  id: string;
  status: string;
  start: string | null;
  end: string | null;
  version: string | null;
};
export function DailySheet({ data }: { data: Report }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, Entry>>({});
  const [error, setError] = useState("");
  const date = data.today;
  const off =
    data.holidays.find((h) => h.dateKey === date)?.title ||
    (data.weekOffs.includes(new Date(date).getUTCDay()) ? "Weekly off" : "");
  const saved = new Map(
    data.attendance.filter((m) => m.work_date === date).map((m) => [m.user_id, m]),
  );
  const leaves = data.leaves.filter((l) => l.start_date <= date && l.end_date >= date);
  const pending = new Set(leaves.filter((l) => l.status === "pending").map((l) => l.user_id));
  const approved = new Set(leaves.filter((l) => l.status === "approved").map((l) => l.user_id));
  const rows = data.people
    .filter((p) => !p.joined || p.joined <= date)
    .map((p) => {
      const mark = saved.get(p.id);
      const lock = mark?.approved
        ? "Approved"
        : approved.has(p.id)
          ? "On leave"
          : pending.has(p.id)
            ? "Pending leave"
            : mark && !mark.stamp
              ? "Refresh required"
              : "";
      const original: Entry = {
        id: p.id,
        status: mark?.status ?? (approved.has(p.id) ? "leave" : ""),
        start: mark?.check_in || null,
        end: mark?.check_out || null,
        version: mark?.stamp ?? null,
      };
      const incomplete = Boolean(original.start) !== Boolean(original.end);
      const ready =
        mark?.stamp &&
        !mark.approved &&
        !pending.has(p.id) &&
        (!approved.has(p.id) || mark.status === "leave") &&
        !incomplete;
      return { name: p.name, lock, original, entry: draft[p.id] ?? original, ready, incomplete };
    });
  const dirty = Object.values(draft);
  const pendingRows = rows.filter((r) => r.ready).map((r) => r.original);
  const openPunches = rows.filter((r) => r.incomplete && !r.lock).length;
  const blank = rows.filter((r) => !r.lock && !r.entry.status && !r.entry.start && !r.entry.end);
  const stale = dirty.some(
    (d) => !rows.some((r) => r.original.id === d.id && !r.lock && r.original.version === d.version),
  );
  const update = (entry: Entry, patch: Partial<Entry>) => {
    setError("");
    setDraft((prev) => ({ ...prev, [entry.id]: { ...entry, ...patch } }));
  };
  const submit = useMutation({
    mutationFn: async (mode: "save" | "approve") => {
      const list = mode === "save" ? dirty : pendingRows;
      let done = 0;
      try {
        for (let i = 0; i < list.length; i += 60) {
          const batch = list.slice(i, i + 60);
          const result = await socialRequest<{ count: number }>("hr-daily", {
            mode,
            date,
            rows: batch,
          });
          done += result.count;
          if (mode === "save")
            setDraft((prev) => {
              const next = { ...prev };
              for (const item of batch) delete next[item.id];
              return next;
            });
        }
      } catch (e) {
        throw new Error(
          (done ? done + " already processed. " : "") +
            (e instanceof Error ? e.message : "Review the saved records before retrying."),
          { cause: e },
        );
      }
      return done;
    },
    onSuccess: (count, mode) => {
      setError("");
      toast.success(count + (mode === "save" ? " saved" : " approved"));
    },
    onError: (e: Error) => setError(e.message),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ["attendance"] });
    },
  });
  const busy = submit.isPending;
  if (!rows.length) return null;
  return (
    <section className={card + " min-w-0"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-section">Daily attendance sheet</h2>
        <span className="text-xs text-muted-foreground">{date} · IST</span>
      </div>
      {off ? (
        <p className="mt-2 text-sm">{off} · Use individual attendance for exceptions.</p>
      ) : (
        <>
          <p className="my-3 text-xs text-muted-foreground">
            {rows.length} staff · {blank.length} not marked · {pendingRows.length} ready to approve
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !blank.length || stale}
            onClick={() => {
              setError("");
              setDraft((prev) => {
                const next = { ...prev };
                for (const r of blank) next[r.entry.id] = { ...r.entry, status: "present" };
                return next;
              });
            }}
          >
            Mark All Present
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">
            Fills blank rows only. Review before saving. Times are in IST.
          </p>
          <div className="mt-3 max-h-[55vh] space-y-2 overflow-y-auto">
            {rows.map(({ name, entry, lock }) => {
              const disabled = busy || !!lock || stale;
              const editableTime =
                ["present", "work_from_home", "half_day"].includes(entry.status) ||
                !!entry.start ||
                !!entry.end;
              return (
                <div
                  key={entry.id}
                  className="grid min-w-0 grid-cols-2 items-center gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_9rem_8rem_8rem]"
                >
                  <div className="min-w-0 break-words text-sm font-medium">
                    {name}
                    <span className="block text-xs text-muted-foreground">
                      {lock ||
                        (draft[entry.id]
                          ? "Unsaved"
                          : entry.version
                            ? "Pending approval"
                            : "Not marked")}
                    </span>
                  </div>
                  <select
                    className="h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm"
                    aria-label={name + " status"}
                    disabled={disabled}
                    value={entry.status}
                    onChange={(e) => {
                      const status = e.target.value;
                      if (choices.has(status)) update(entry, { status });
                    }}
                  >
                    <option value="" disabled>
                      Not marked
                    </option>
                    {Array.from(choices, ([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <div className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:contents">
                    {(["start", "end"] as const).map((k) => (
                      <label key={k} className="min-w-0 text-xs text-muted-foreground">
                        {k === "start" ? "In" : "Out"}
                        <input
                          type="time"
                          aria-label={name + (k === "start" ? " in" : " out")}
                          className="block h-9 w-full min-w-0 rounded-md border bg-background px-1 text-foreground"
                          disabled={disabled || !editableTime}
                          value={entry[k]?.slice(0, 5) ?? ""}
                          onChange={(e) => update(entry, { [k]: e.target.value || null })}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {openPunches > 0 && (
            <p className="mt-2 text-xs">
              Open punches left pending · {openPunches}
            </p>
          )}
          {(error || stale) && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {stale ? "Records changed. Discard drafts and review the latest attendance." : error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || stale || !dirty.length}
              onClick={() => submit.mutate("save")}
            >
              Save All ({dirty.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !!dirty.length || !pendingRows.length}
              onClick={() => {
                if (
                  window.confirm(
                    "Approve " +
                      pendingRows.length +
                      " saved records for " +
                      date +
                      "? Approval locks punches for these records.",
                  )
                )
                  submit.mutate("approve");
              }}
            >
              Approve Today ({pendingRows.length})
            </Button>
            {!!dirty.length && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDraft({});
                  setError("");
                }}
              >
                Discard drafts
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
