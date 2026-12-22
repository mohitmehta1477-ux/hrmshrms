import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogHeader,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  SOCIAL_WORK_TYPES,
  socialWorkType,
  socialRequest,
  type SocialBoard,
} from "@/lib/crm/social";
import { field, select } from "./shared";

type Previous = {
  id: string;
  title: string;
  instructions: string;
  target: number;
  workType: string;
  category: string;
  priority: string;
};
type Result = {
  slots?: { date: string; existing: number; count: number }[];
  rows?: Previous[];
  prior?: string;
  page?: number;
  more?: boolean;
  titles?: string[];
  days: number;
  capacity: number;
  schedule: { date: string; count: number }[];
  signature: string;
  created?: number;
  problem?: string;
};
type Props = {
  board: SocialBoard;
  month: string;
  person: string;
  done: (month: string, person: string) => Promise<void>;
};
export function BulkMonth({ board, month, person, done }: Props) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState("reels");
  const [warning, setWarning] = useState("");
  const [mode, setMode] = useState("manual");
  const [previous, setPrevious] = useState<Previous[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [prior, setPrior] = useState("");
  const copy = mode === "previous";
  const total = previous.reduce((n, r) => (chosen.includes(r.id) ? n + r.target : n), 0);
  const client = useQueryClient();
  const request = useMutation({
    retry: false,
    mutationFn: async (values: FormData) => {
      const common = { month: values.get("month"), assigneeId: values.get("assigneeId") };
      const action = values.get("prepare");
      const body =
        action === "previous"
          ? { ...common, mode: action, page: Number(values.get("page") ?? 0) }
          : copy
            ? {
                ...common,
                copy: chosen,
                daily: Number(values.get("daily")),
                weekdays: values.getAll("weekdays").map(Number),
                confirm: values.get("confirm") ?? undefined,
              }
            : {
                ...Object.fromEntries(values),
                quantity: Number(values.get("quantity")),
                daily: Number(values.get("daily")),
                weekdays: values.getAll("weekdays").map(Number),
              };
      const result = await socialRequest<Result>(
        "social-bulk-month",
        body,
        new Blob([JSON.stringify(body)]).size > 15000,
      );
      if (result.problem) throw Error(result.problem);
      return result;
    },
    onSuccess: async (r, values) => {
      if (r.rows) {
        setPrevious(r.rows);
        setPage(r.page ?? 0);
        setMore(!!r.more);
        setPrior(r.prior ?? "");
        setChosen(r.rows.map((x) => x.id));
      }
      if (!r.created) return;
      setOpen(false);
      toast.success(r.created + " individual tasks assigned");
      await client.invalidateQueries({ queryKey: ["social-monthly"] });
      const m = values.get("month"),
        employee = values.get("assigneeId");
      if (typeof m === "string" && typeof employee === "string") await done(m, employee);
    },
  });
  function clearDraft() {
    setPrevious([]);
    setChosen([]);
    setWarning("");
    request.reset();
  }
  const plan = request.data;
  const ready = !!plan?.schedule?.length;
  const people = board.people.filter((p) => p.id !== board.userId);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={request.isPending || !month}
        onClick={() => {
          request.reset();
          setType("reels");
          setMode("manual");
          clearDraft();
          setWarning("");
          setOpen(true);
        }}
      >
        Monthly bulk assignment
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!request.isPending) setOpen(v);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Monthly bulk assignment</DialogTitle>
            <DialogDescription>
              Plan one employee’s month. Each unit gets its own task and approval.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            {[
              ["manual", "New plan"],
              ["previous", "Copy previous month"],
            ].map(([key, text]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={mode === key ? "default" : "outline"}
                aria-pressed={mode === key}
                disabled={request.isPending}
                onClick={() => {
                  if (key !== mode) {
                    clearDraft();
                    setMode(key ?? "manual");
                  }
                }}
              >
                {text}
              </Button>
            ))}
          </div>
          <form
            className="grid gap-4"
            onChange={(e) => {
              const el = e.target;
              if (
                (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) &&
                ["month", "assigneeId", "quantity", "workType"].includes(el.name)
              )
                clearDraft();
              if (!request.isPending) request.reset();
              setWarning("");
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (request.isPending) return;
              const values = new FormData(e.currentTarget);
              if (copy && !previous.length) {
                values.set("prepare", mode);
                request.mutate(values);
                return;
              }
              if (copy && (!total || total > 100)) {
                setWarning("Select between 1 and 100 units.");
                return;
              }
              if (copy) values.set("quantity", String(total));
              if (!values.has("weekdays")) {
                setWarning("Select at least one working day.");
                return;
              }
              if (ready && plan) values.set("confirm", plan.signature);
              request.mutate(values);
            }}
          >
            <fieldset className="grid gap-3 sm:grid-cols-2" disabled={request.isPending}>
              <label className={field}>
                Month
                <Input type="month" name="month" defaultValue={month} required />
              </label>
              <label className={field}>
                Employee
                <select name="assigneeId" className={select} required defaultValue={person}>
                  <option value="">Select employee</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.designation}
                    </option>
                  ))}
                </select>
              </label>
              {copy ? (
                <div className="sm:col-span-2 grid gap-2 text-sm">
                  <p>
                    Copies briefs, priorities and work types from the previous calendar month. Each
                    target unit becomes a fresh task. Review recurring work to avoid overlap. Files,
                    shoot links, approvals and campaigns stay behind.
                  </p>
                  {previous.length > 0 && (
                    <>
                      <div className="flex items-center justify-between">
                        <strong>
                          {prior} · {total} units selected
                        </strong>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            request.reset();
                            setChosen(chosen.length ? [] : previous.map((x) => x.id));
                          }}
                        >
                          {chosen.length ? "Clear all" : "Select all"}
                        </Button>
                      </div>
                      <div className="max-h-60 overflow-auto divide-y">
                        {(page > 0 || more) && (
                          <div className="flex items-center justify-between gap-2 py-2">
                            {[-1, 1].map((step) => (
                              <Button
                                variant="outline"
                                size="sm"
                                type="button"
                                key={step}
                                disabled={step < 0 ? !page : !more}
                                onClick={(e) => {
                                  if (!e.currentTarget.form) return;
                                  const values = new FormData(e.currentTarget.form);
                                  values.set("prepare", "previous");
                                  values.set("page", String(page + step));
                                  request.mutate(values);
                                }}
                              >
                                {step < 0 ? "Previous 100" : "Next 100"}
                              </Button>
                            ))}
                            <span>Page {page + 1} · one page per batch</span>
                          </div>
                        )}
                        {previous.map((r) => (
                          <div className="py-2" key={r.id}>
                            <label className="flex items-start gap-2">
                              <input
                                type="checkbox"
                                checked={chosen.includes(r.id)}
                                onChange={(e) =>
                                  setChosen(
                                    e.target.checked
                                      ? [...chosen, r.id]
                                      : chosen.filter((id) => id !== r.id),
                                  )
                                }
                              />
                              <span>
                                {r.title} × {r.target}
                                <small className="block">
                                  {socialWorkType(r.workType)} · {r.category} · {r.priority}
                                </small>
                              </span>
                            </label>
                            <details className="pl-5 text-xs">
                              <summary>Brief</summary>
                              <p className="whitespace-pre-wrap break-words">{r.instructions}</p>
                            </details>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <label className={field}>
                    Work type
                    <select
                      name="workType"
                      className={select}
                      value={type}
                      onChange={(e) => setType(e.target.value)}
                    >
                      {SOCIAL_WORK_TYPES.map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={field}>
                    Category
                    <select
                      name="category"
                      className={select}
                      key={type === "ad_campaign" ? "ad" : "regular"}
                    >
                      {type !== "ad_campaign" && <option value="social_media">Social Media</option>}
                      <option value="marketing">Marketing</option>
                    </select>
                  </label>
                  <label className={field}>
                    Task title
                    <Input
                      required
                      minLength={3}
                      maxLength={175}
                      name="title"
                      placeholder="Kitchen reel"
                    />
                  </label>
                  <label className={field}>
                    Priority
                    <select name="priority" className={select} defaultValue="medium">
                      {["low", "medium", "high", "urgent"].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={field}>
                    New tasks this month
                    <Input
                      type="number"
                      required
                      name="quantity"
                      min={1}
                      max={100}
                      defaultValue={20}
                    />
                  </label>
                </>
              )}
              <label className={field}>
                Daily limit including existing work
                <Input type="number" required name="daily" min={1} max={100} defaultValue={2} />
              </label>
              <div className="sm:col-span-2">
                <strong className="text-sm">Working days</strong>
                <div className="flex flex-wrap gap-3 py-2">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
                    <label key={day} className="text-sm">
                      <input type="checkbox" name="weekdays" value={i + 1} defaultChecked /> {day}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Skips past dates, Sundays, HR week-offs, holidays and approved leave. Deadlines
                  are at day end in India. Smart workload counts all units already due that day,
                  including approved work.
                </p>
              </div>
              {!copy && (
                <label className={field + " sm:col-span-2"}>
                  Instructions for every task
                  <Textarea required name="instructions" minLength={3} maxLength={8000} />
                </label>
              )}
            </fieldset>
            {(warning || request.error) && (
              <p role="alert" className="text-sm text-destructive">
                {warning || request.error?.message}
              </p>
            )}
            {plan?.schedule && (
              <div aria-live="polite" className="rounded-xl border p-3 text-sm">
                <strong>
                  {plan.days} available days · capacity {plan.capacity}
                </strong>
                {ready ? (
                  <>
                    <p className="mb-2">
                      Preview · {plan.schedule.reduce((n, r) => n + r.count, 0)} new tasks. Check
                      the dates before assigning.
                    </p>
                    {plan.titles && (
                      <details className="my-2">
                        <summary>Review tasks by date</summary>
                        <ol className="max-h-56 overflow-auto">
                          {plan.schedule
                            .flatMap((r) => Array.from({ length: r.count }, () => r.date))
                            .map((date, i) => (
                              <li key={i} className="border-b py-1">
                                {date} · {plan.titles?.[i]}
                              </li>
                            ))}
                        </ol>
                      </details>
                    )}
                    <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                      {(plan.slots ?? plan.schedule.map((x) => ({ ...x, existing: 0 }))).map(
                        (r) => (
                          <div className="rounded-md bg-muted p-2" key={r.date}>
                            {r.date}
                            <br />
                            {r.existing} existing · <b>+{r.count} new</b>
                          </div>
                        ),
                      )}
                    </div>
                  </>
                ) : (
                  <p role="alert">
                    {plan.days
                      ? "Only " +
                        plan.capacity +
                        " units fit. Reduce the quantity, add days or raise the daily limit."
                      : "No available days. Change month or working days."}
                  </p>
                )}
              </div>
            )}
            <Button type="submit" disabled={request.isPending || !people.length}>
              {request.isPending
                ? "Please wait…"
                : copy && !previous.length
                  ? "Load previous month"
                  : ready
                    ? "Assign " +
                      Number(request.variables?.get("quantity")) +
                      (request.variables?.get("quantity") === "1" ? " task" : " tasks")
                    : "Preview dates"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
