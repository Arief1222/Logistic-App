/** Tabel data generik: kolom deklaratif, status memuat/kosong/galat, pilih baris, dan paginasi sisi klien. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { EmptyState, ErrorState, Pagination, Skeleton } from "./components";

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  className?: string;
  width?: number | string;
}

interface Props<T> {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  pageSize?: number;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (s: Set<string>) => void;
  onRowClick?: (row: T) => void;
  className?: string;
  unit?: string;
  /** Kunci yang bila berubah mengembalikan halaman ke 1 (mis. filter). */
  resetKey?: string;
}

export function DataTable<T>({
  rows, columns, rowKey, loading, error, onRetry, empty, pageSize = 50, selectable, selected, onSelectedChange, onRowClick,
  className = "", unit, resetKey,
}: Props<T>) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const all = rows ?? [];
  const pages = Math.max(1, Math.ceil(all.length / pageSize));
  const current = Math.min(page, pages);
  const visible = useMemo(() => all.slice((current - 1) * pageSize, current * pageSize), [all, current, pageSize]);
  const colSpan = columns.length + (selectable ? 1 : 0);
  const allVisibleSelected = selectable && visible.length > 0 && visible.every((r) => selected?.has(rowKey(r)));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectedChange?.(next);
  };
  const toggleAll = () => {
    const next = new Set(selected);
    visible.forEach((r) => (allVisibleSelected ? next.delete(rowKey(r)) : next.add(rowKey(r))));
    onSelectedChange?.(next);
  };

  return (
    <>
      <div className="tablewrap">
        <table className={className}>
          <thead>
            <tr>
              {selectable && (
                <th className="sel">
                  <input type="checkbox" aria-label="Pilih semua baris di halaman ini" checked={!!allVisibleSelected} onChange={toggleAll} />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} className={c.className} style={c.width ? { width: c.width } : undefined}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={`s${i}`}>
                  <td colSpan={colSpan}>
                    <Skeleton height={18} />
                  </td>
                </tr>
              ))}
            {!loading && error != null && (
              <tr>
                <td colSpan={colSpan}>
                  <ErrorState error={error} onRetry={onRetry} />
                </td>
              </tr>
            )}
            {!loading && error == null && visible.length === 0 && (
              <tr>
                <td colSpan={colSpan}>{empty ?? <EmptyState />}</td>
              </tr>
            )}
            {!loading &&
              error == null &&
              visible.map((r) => {
                const id = rowKey(r);
                return (
                  <tr key={id} className={onRowClick ? "clickable" : undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                    {selectable && (
                      <td className="sel" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label="Pilih baris" checked={!!selected?.has(id)} onChange={() => toggle(id)} />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} className={c.className}>
                        {c.render(r)}
                      </td>
                    ))}
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      {!loading && error == null && <Pagination page={current} pages={pages} total={all.length} onPage={setPage} unit={unit} />}
    </>
  );
}
