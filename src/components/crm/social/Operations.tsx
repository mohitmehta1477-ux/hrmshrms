import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { socialRequest } from "@/lib/crm/social";
import { fileSizeText } from "@/lib/crm/social-upload";
type Stats = {
  files: number;
  bytes: number;
  parts: number;
  ongoing: number;
  stale: number;
  late: number;
  jobs: { name: string; last: string | null; checked: string; age: number; failures: number }[];
};
const size = (n: number) => (n ? fileSizeText(n) : "0 KB");
export function Operations() {
  const [confirm, set] = useState("");
  const stats = useQuery({
    queryKey: ["operations"],
    queryFn: () => socialRequest<Stats>("crm-operations", { op: "status" }),
    refetchInterval: 60000,
  });
  const cleanup = useMutation({
    mutationFn: () =>
      socialRequest<{ expired: number }>("crm-operations", { op: "cleanup", confirm }),
    onSuccess: async (r) => {
      set("");
      toast.success(r.expired + " stale uploads cleared");
      await stats.refetch();
    },
    onError: (e) => toast.error(e.message),
  });
  const d = stats.data;
  if (!d) return <p>{stats.error?.message ?? "Loading job status…"}</p>;
  return (
    <div className="grid gap-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Storage & background jobs</h3>
        <Button
          variant="outline"
          size="sm"
          disabled={stats.isFetching}
          onClick={() => void stats.refetch()}
        >
          Refresh status
        </Button>
      </div>
      <p>
        {d.files} saved media files · {size(d.bytes)} on disk. {d.ongoing} incomplete uploads ·{" "}
        {size(d.parts)} received.
      </p>
      {stats.error && <p role="alert">Refresh failed. Showing the last reading.</p>}
      {d.stale > 0 && (
        <div className="grid gap-2 rounded-xl border p-3">
          <p>
            {d.stale} incomplete uploads idle for over 24 hours. Automatic cleanup handles up to 50
            per run. Type CLEAN to run it now. Saved files stay in place.
          </p>
          <Input
            aria-label="Confirm cleanup"
            value={confirm}
            onChange={(e) => set(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={cleanup.isPending || confirm !== "CLEAN"}
            onClick={() => cleanup.mutate()}
          >
            Clear stale uploads
          </Button>
        </div>
      )}
      {d.late > 0 && (
        <p role="alert" className="text-destructive">
          {d.late} queued posts are more than 10 minutes late.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Last successful job checks in local time. Check individual post results under Publishing.
      </p>
      {!d.jobs.length && <p>Waiting for the first scheduler run.</p>}
      <div className="grid gap-2 md:grid-cols-2">
        {d.jobs.map((j) => {
          const stale = j.age > (j.name === "Backup" ? 1560 : 10);
          const status = j.failures ? "Failed × " + j.failures : stale ? "Overdue" : "OK";
          return (
            <div className="rounded-lg border p-3" key={j.name}>
              <div className="flex justify-between gap-2">
                {j.name}
                <strong className={status === "OK" ? "text-emerald-700" : "text-destructive"}>
                  {status}
                </strong>
              </div>
              <span className="text-xs">
                {j.last ? new Date(j.last).toLocaleString() : "No successful run yet"}
              </span>
            </div>
          );
        })}
      </div>
      {!d.jobs.some((j) => j.name === "Backup") && (
        <p>Backup not verified. Set up the private backup cron.</p>
      )}
    </div>
  );
}
