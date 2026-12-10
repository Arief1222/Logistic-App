/** Pencarian global (Ctrl+K): karyawan, kontrak, proyek, invoice — plus lompat ke menu. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Icon } from "@/shared/ui/Icon";
import { NAV_ITEMS } from "@/app/navigation";

interface Hit {
  type: string;
  id: string;
  title: string;
  sub?: string;
  go?: string;
  panel?: string;
  site?: string;
}

function routeFor(hit: Hit): string {
  const t = hit.type.toLowerCase();
  if (t === "karyawan") return `/employees?open=${encodeURIComponent(hit.id)}`;
  if (t === "pkwt") return "/pkwt";
  if (t === "pkhl") return "/pkhl";
  if (t === "proyek") return hit.sub?.startsWith("Gateway") ? "/projects/gateway" : "/projects/scm";
  if (t === "invoice") return "/projects/scm";
  return "/";
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const term = useDebounced(q.trim(), 250);
  const search = useQuery({
    queryKey: ["search", term],
    queryFn: () => api.get<{ items: Hit[] }>("/api/v1/search", { q: term }),
    enabled: term.length >= 2,
  });

  const menus = useMemo(
    () => NAV_ITEMS.filter((i) => (i.menu === null || can(i.menu)) && (!q || i.label.toLowerCase().includes(q.toLowerCase()))).slice(0, 6),
    [q, can],
  );
  const results = useMemo(
    () => [
      ...menus.map((m) => ({ key: `m:${m.path}`, type: "Menu", label: m.label, sub: m.description, to: m.path })),
      ...(search.data?.items ?? []).map((h) => ({ key: `${h.type}:${h.id}`, type: h.type, label: h.title, sub: h.sub ?? "", to: routeFor(h) })),
    ],
    [menus, search.data],
  );

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setActive(0), [q]);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <div className="cmdk" role="dialog" aria-modal="true" aria-label="Pencarian" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk-card">
        <div className="cmdk-input">
          <Icon name="search" />
          <input
            ref={inputRef}
            placeholder="Cari karyawan, nomor kontrak, proyek, invoice, atau menu…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, results.length - 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
              if (e.key === "Enter" && results[active]) go(results[active].to);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="cmdk-list" role="listbox">
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === active} className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => go(r.to)}>
              <span className="cmdk-type">{r.type}</span>
              <span className="cmdk-text">
                <b>{r.label}</b>
                {r.sub && <small>{r.sub}</small>}
              </span>
            </li>
          ))}
          {term.length >= 2 && search.isFetching && <li className="cmdk-empty">Mencari…</li>}
          {term.length >= 2 && !search.isFetching && results.length === 0 && <li className="cmdk-empty">Tidak ada hasil untuk “{term}”.</li>}
        </ul>
        <div className="cmdk-foot"><span>↑↓ pilih</span><span>Enter buka</span><span>Esc tutup</span></div>
      </div>
    </div>
  );
}
