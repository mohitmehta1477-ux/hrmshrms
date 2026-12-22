import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { db } from "@/lib/crm/db";
import { DOC_TYPES, docTypeLabel } from "@/lib/crm/extras";
import { card, field, useEmployees, nameOf } from "./shared";
import { errorMessage } from "@/lib/checked";

import { isHostingerBackend } from "@/lib/crm/backend";
import { DocumentExpiry } from "./TeamTools";
const openDoc = async (path: string) => {
  try {
    const url = await db.employeeDocumentUrl(path);
    window.open(url, "_blank", "noopener");
  } catch (e) {
    toast.error(errorMessage(e));
  }
};

/**
 * Employee document locker.
 * HR uploads and sees everyone's files; an employee sees only their own.
 */
export function DocumentsTab({ manage, meId }: { manage: boolean; meId: string }) {
  const qc = useQueryClient();
  const employees = useEmployees();
  const docs = useQuery({
    queryKey: ["employee-documents", manage ? "all" : meId],
    queryFn: () => db.listEmployeeDocuments(manage ? undefined : meId),
  });

  const [userId, setUserId] = useState("");
  const [limit, show] = useState(25);
  const [expires, setExpires] = useState("");
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<string>(DOC_TYPES[0].value);
  const [file, setFile] = useState<File | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["employee-documents"] });

  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose a file to upload.");
      return db.uploadEmployeeDocument({
        user_id: userId || meId,
        ...(expires ? { expires } : {}),
        title: title.trim(),
        doc_type: docType,
        file,
      });
    },
    onSuccess: () => {
      toast.success("Document uploaded");
      setTitle("");
      setExpires("");
      setFile(null);
      void invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: (d: { id: string; storage_path: string }) =>
      db.deleteEmployeeDocument(d.id, d.storage_path),
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      {manage ? (
        <section className={card}>
          <h2 className="text-section">Upload a document</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label className="text-xs">Employee</Label>
              <select className={field} value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Select employee</option>
                {(employees.data ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name || e.email}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="text-xs">Type</Label>
              <select
                className={field}
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
              >
                {DOC_TYPES.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="text-xs">Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">File</Label>
              <Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
            {isHostingerBackend && (
              <label className="text-xs">
                Expiry date (optional)
                <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
              </label>
            )}
          </div>
          <Button
            className="mt-4"
            disabled={!userId || !title.trim() || !file || upload.isPending}
            onClick={() => upload.mutate()}
          >
            Upload
          </Button>
        </section>
      ) : null}

      <section className={card}>
        <h2 className="text-section">{manage ? "All documents" : "My documents"}</h2>
        <div className="mt-4 space-y-2">
          {(docs.data ?? []).slice(0, limit).map((d) => (
            <div
              key={d.id}
              className="hairline bg-secondary/25 hover:bg-secondary/55 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm transition-colors"
            >
              <span className="font-medium">{d.title}</span>
              {manage ? <span>{nameOf(employees.data, d.user_id)}</span> : null}
              <span className="text-muted-foreground">{docTypeLabel(d.doc_type)}</span>
              <span className="text-muted-foreground text-xs">{d.file_name}</span>
              {isHostingerBackend && (
                <DocumentExpiry
                  key={d.id + (d.expires ?? "")}
                  id={d.id}
                  expires={d.expires ?? ""}
                  manage={manage}
                />
              )}
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void openDoc(d.storage_path)}>
                  Open
                </Button>
                {manage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => remove.mutate({ id: d.id, storage_path: d.storage_path })}
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
          {(docs.data?.length ?? 0) > limit && (
            <Button variant="outline" onClick={() => show(limit + 25)}>
              Show next documents
            </Button>
          )}
          {docs.data?.length === 0 ? (
            <p className="text-muted-foreground text-sm">No documents yet.</p>
          ) : null}
        </div>
      </section>
    </>
  );
}
