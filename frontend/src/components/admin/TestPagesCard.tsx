import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

export interface TestPage {
  id: string;
  place: string;
  job_catcher: string;
  frames: number;
  boxes: number;
  replaced: number;
  size: number;
  raw_size: number;
  created_at: string | null;
  file_name: string;
}

const KEY = ["admin", "recordings"];

/** "1.2 MB" / "340 KB". */
export function sizeSays(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** Hand a downloaded file to the browser under its own name. */
function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Saved test pages (spec 053): real application pages sent from Job Catcher's
 * "Save this page for testing", personal details already replaced. Download
 * one into extension/test/real-private/ and the replay test runs on it.
 */
export function TestPagesCard() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery<{ items: TestPage[]; total: number }>({
    queryKey: KEY,
    queryFn: () => api.get("/v1/admin/recordings"),
    staleTime: 60_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/admin/recordings/${id}`),
    onSuccess: () => {
      setConfirming(null);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: Error) => setProblem(e.message || "Couldn't delete it."),
  });

  async function download(p: TestPage) {
    setBusy(p.id);
    setProblem(null);
    try {
      saveFile(await api.getBlob(`/v1/admin/recordings/${p.id}/file`), p.file_name);
    } catch (e) {
      setProblem((e as Error).message || "Couldn't download it.");
    } finally {
      setBusy(null);
    }
  }

  const items = data?.items ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Saved test pages{data ? ` (${data.total})` : ""}</CardTitle>
        <CardDescription>
          Real application pages sent from Job Catcher, with personal details replaced. Download one into
          extension/test/real-private/ and the replay test fills it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
        {error && <p className="text-sm text-destructive">Couldn't load saved pages. {(error as Error).message}</p>}
        {!isLoading && !error && items.length === 0 && (
          <p className="text-sm text-muted-foreground">None yet. Job Catcher's "Save this page for testing" sends them here.</p>
        )}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ul className="divide-y rounded-lg border">
          {items.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="break-all text-sm font-medium">{p.place || "(no address)"}</p>
                <p className="text-xs text-muted-foreground">
                  {p.created_at ? new Date(p.created_at).toLocaleString() : ""} · Job Catcher {p.job_catcher || "?"} ·{" "}
                  {p.boxes} boxes · {p.frames} {p.frames === 1 ? "part" : "parts"} · {p.replaced} details replaced ·{" "}
                  {sizeSays(p.size)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="h-11" disabled={busy === p.id} onClick={() => download(p)}>
                  {busy === p.id ? <Loader2 className="animate-spin" /> : <Download />}
                  Download
                </Button>
                {confirming === p.id ? (
                  <Button
                    variant="destructive"
                    className="h-11"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(p.id)}
                  >
                    {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
                    Delete for good
                  </Button>
                ) : (
                  <Button variant="ghost" className="h-11" aria-label={`Delete ${p.place}`} onClick={() => setConfirming(p.id)}>
                    <Trash2 />
                    Delete
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
