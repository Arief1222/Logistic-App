/** Pantau job latar belakang server (progres X/N) sampai selesai. */
import { useEffect, useState } from "react";
import { api } from "@/shared/api/client";

export interface JobStatus {
  id: string;
  kind: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled" | "interrupted";
  stage_no: number;
  stage_total: number;
  stage_label: string;
  done: number;
  total: number;
  unit: string;
  percent: number;
  message: string;
  errors: string[];
  result: Record<string, unknown>;
  has_file: boolean;
}

const FINISHED = new Set(["done", "failed", "cancelled", "interrupted"]);

export function useJob(jobId: string | null, intervalMs = 800) {
  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string>("");
  useEffect(() => {
    setJob(null);
    setError("");
    if (!jobId) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const st = await api.get<JobStatus>(`/api/v1/jobs/${jobId}`);
        if (stop) return;
        setJob(st);
        if (!FINISHED.has(st.status)) timer = setTimeout(tick, intervalMs);
      } catch (e) {
        if (!stop) setError((e as Error).message);
      }
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [jobId, intervalMs]);
  return { job, error, finished: !!job && FINISHED.has(job.status) };
}

export function JobProgress({ job }: { job: JobStatus | null }) {
  if (!job) return <p className="muted">Memulai proses…</p>;
  return (
    <div className="job-progress" role="status" aria-live="polite">
      <div className="job-progress-head">
        <span>
          {job.stage_total ? `Tahap ${job.stage_no}/${job.stage_total} · ` : ""}
          {job.stage_label || job.message || "Memproses"}
        </span>
        <b>{job.percent}%</b>
      </div>
      <div className="job-bar">
        <span style={{ width: `${job.percent}%` }} />
      </div>
      {job.total > 0 && (
        <small className="muted">
          {job.done}/{job.total} {job.unit}
        </small>
      )}
    </div>
  );
}
