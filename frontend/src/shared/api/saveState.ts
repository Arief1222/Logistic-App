/** Status simpan global ("Menyimpan…", "Tersimpan 10:24", "Gagal menyimpan") yang ditampilkan di header. */
export interface SaveSnapshot {
  pending: number;
  lastOk: number;
  lastErr: string;
}

type Listener = (s: SaveSnapshot) => void;

let state: SaveSnapshot = { pending: 0, lastOk: 0, lastErr: "" };
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l(state));

export const saveState = {
  begin() {
    state = { ...state, pending: state.pending + 1 };
    emit();
  },
  end(ok: boolean, msg?: string) {
    state = ok
      ? { pending: Math.max(0, state.pending - 1), lastOk: Date.now(), lastErr: "" }
      : { ...state, pending: Math.max(0, state.pending - 1), lastErr: msg || "Periksa koneksi lalu coba lagi" };
    emit();
  },
  get: () => state,
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
