import { useEffect, useState } from "react";

/** Nilai yang baru berubah setelah pengguna berhenti mengetik selama `ms` milidetik. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
