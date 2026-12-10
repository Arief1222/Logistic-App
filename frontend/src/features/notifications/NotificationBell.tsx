import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { Icon } from "@/shared/ui/Icon";
import { formatDateTimeShort } from "@/shared/lib/format";
import { linkToRoute } from "@/shared/lib/links";

interface Notification {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  created_at: string;
  read_at: string;
}

export function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.get<{ items: Notification[]; unread: number }>("/api/v1/notifications", { limit: 30 }),
    refetchInterval: 120_000,
  });
  const markRead = useMutation({
    mutationFn: (ids?: number[]) => api.post("/api/v1/notifications/read", ids ? { ids } : {}, { silent: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, []);

  const unread = q.data?.unread ?? 0;
  return (
    <div className="notif" ref={ref}>
      <button type="button" className="secondary icon-btn notif-btn" aria-label={`Notifikasi${unread ? ` (${unread} belum dibaca)` : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name="bell" />
        {unread > 0 && <span className="notif-dot">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifikasi">
          <div className="notif-head">
            <strong>Notifikasi</strong>
            {unread > 0 && (
              <button type="button" className="linklike" onClick={() => markRead.mutate(undefined)}>
                Tandai semua dibaca
              </button>
            )}
          </div>
          <ul className="notif-list">
            {(q.data?.items ?? []).length === 0 && <li className="muted notif-empty">Belum ada notifikasi.</li>}
            {(q.data?.items ?? []).map((n) => (
              <li key={n.id} className={n.read_at ? "" : "unread"}>
                <button
                  type="button"
                  onClick={() => {
                    if (!n.read_at) markRead.mutate([n.id]);
                    const to = linkToRoute(n.link);
                    setOpen(false);
                    if (to) navigate(to);
                  }}
                >
                  <b>{n.title}</b>
                  {n.body && <span>{n.body}</span>}
                  <small>{formatDateTimeShort(n.created_at)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
