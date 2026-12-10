/** Komponen tampilan dasar yang memakai kelas design system (src/styles/design-system.css). */
import { useEffect, type ReactNode } from "react";
import { Icon } from "./Icon";

export function Box({ title, subtitle, actions, children, className = "", bodyClassName = "" }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`box ${className}`}>
      {(title || actions) && (
        <div className="box-head">
          <div>
            {title && <h3>{title}</h3>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      <div className={`box-body ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export type Tone = "blue" | "green" | "amber" | "violet" | "red" | "slate";
const TONE_CLASS: Record<Tone, string> = { blue: "", green: "green", amber: "amber", violet: "violet", red: "red", slate: "slate" };

export function KpiCard({ label, value, icon, tone = "blue", foot, onClick, loading }: {
  label: string;
  value: ReactNode;
  icon: string;
  tone?: Tone;
  foot?: ReactNode;
  onClick?: () => void;
  loading?: boolean;
}) {
  const body = (
    <>
      <small>
        <span className={`metric-icon ${TONE_CLASS[tone]}`}>
          <Icon name={icon} />
        </span>
        {label}
      </small>
      <div className="num">{loading ? <span className="skeleton num loading" /> : value}</div>
      {foot && <span className="metric-foot">{foot}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="card metric-card" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="card metric-card">{body}</div>
  );
}

export type BadgeTone = "ok" | "warn" | "bad" | "info" | "muted" | "type-reg" | "type-phl" | "type-unk";
export function Badge({ tone = "muted", children, title }: { tone?: BadgeTone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone}`} title={title}>
      {children}
    </span>
  );
}

export function EmploymentTypeBadge({ type }: { type?: string }) {
  if (type === "Reguler") return <Badge tone="type-reg">Reguler</Badge>;
  if (type === "PHL") return <Badge tone="type-phl">PHL</Badge>;
  return <Badge tone="type-unk">{type || "Belum ditentukan"}</Badge>;
}

export function EmploymentStatusBadge({ status }: { status?: string }) {
  if (status === "blacklist") return <Badge tone="bad">Blacklist</Badge>;
  if (status === "resign") return <Badge tone="muted">Resign</Badge>;
  return <Badge tone="ok">Aktif</Badge>;
}

export function EmptyState({ title = "Belum ada data", children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="empty-state error" role="alert">
      <strong>Data gagal dimuat</strong>
      <span>{error instanceof Error ? error.message : String(error)}</span>
      {onRetry && (
        <button type="button" className="secondary btn-sm" onClick={onRetry}>
          Coba lagi
        </button>
      )}
    </div>
  );
}

export function Skeleton({ height = 16, width = "100%" }: { height?: number; width?: number | string }) {
  return <span className="skeleton" style={{ display: "block", height, width }} />;
}

export function Field({ label, hint, children, full, htmlFor }: { label: ReactNode; hint?: ReactNode; children: ReactNode; full?: boolean; htmlFor?: string }) {
  return (
    <div className={`field${full ? " full" : ""}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function useEscape(onClose: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, active]);
}

export function Modal({ title, children, footer, onClose, wide }: {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  useEscape(onClose);
  return (
    <div className="ui-dialog" role="dialog" aria-modal="true" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`ui-dialog-card${wide ? " wide" : ""}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="ghost icon-btn" aria-label="Tutup" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="ui-dialog-actions">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ title, subtitle, children, footer, onClose }: {
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}) {
  useEscape(onClose);
  useEffect(() => {
    document.body.classList.add("drawer-open");
    return () => document.body.classList.remove("drawer-open");
  }, []);
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="muted" style={{ fontSize: 12.5 }}>{subtitle}</p>}
          </div>
          <button type="button" className="ghost icon-btn" aria-label="Tutup" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  );
}

export function Pagination({ page, pages, total, onPage, unit = "baris" }: { page: number; pages: number; total: number; onPage: (p: number) => void; unit?: string }) {
  if (total <= 0) return null;
  return (
    <div className="pager">
      <span>
        {total.toLocaleString("id-ID")} {unit}
      </span>
      <div className="pager-btns">
        <button type="button" className="secondary btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Sebelumnya
        </button>
        <span>
          {page} / {Math.max(1, pages)}
        </span>
        <button type="button" className="secondary btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Berikutnya
        </button>
      </div>
    </div>
  );
}

export function PageIntro({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-intro">
      <div>
        <h2 className="section-title">{title}</h2>
        {description && <p className="subline">{description}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
