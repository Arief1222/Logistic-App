/** Format tanggal, angka, dan teks. Semua waktu ditampilkan dalam WIB (Asia/Jakarta). */
const TZ = "Asia/Jakarta";

const dtFull = new Intl.DateTimeFormat("id-ID", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const dtShort = new Intl.DateTimeFormat("id-ID", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const dOnly = new Intl.DateTimeFormat("id-ID", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });
const tOnly = new Intl.DateTimeFormat("id-ID", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

const parse = (v?: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatDateTime = (v?: string | null) => {
  const d = parse(v);
  return d ? `${dtFull.format(d)} WIB` : v || "—";
};
export const formatDateTimeShort = (v?: string | null) => {
  const d = parse(v);
  return d ? dtShort.format(d) : v || "—";
};
export const formatTime = (v?: string | number | Date | null) => {
  const d = v instanceof Date ? v : typeof v === "number" ? new Date(v) : parse(v);
  return d ? tOnly.format(d) : "";
};

/** Tanggal "YYYY-MM-DD" (tanpa zona) → "05 Des 2026". */
export const formatDate = (v?: string | null) => {
  if (!v) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) return dOnly.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 5)));
  const d = parse(v);
  return d ? dOnly.format(d) : v;
};

export const formatNumber = (n?: number | null) => Number(n || 0).toLocaleString("id-ID");
export const formatRupiah = (n?: number | null) => "Rp " + Math.round(Number(n || 0)).toLocaleString("id-ID");

/** Hari ini dalam WIB sebagai "YYYY-MM-DD". */
export const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
export const currentMonthWib = () => todayWib().slice(0, 7);

export const initials = (name?: string) =>
  String(name || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

export const pluralize = (n: number, word: string) => `${formatNumber(n)} ${word}`;

export const daysLeftLabel = (days: number | null | undefined) => {
  if (days === null || days === undefined) return "";
  if (days < 0) return `lewat ${Math.abs(days)} hari`;
  if (days === 0) return "hari ini";
  return `${days} hari lagi`;
};

export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = { aktif: "Aktif", resign: "Resign", blacklist: "Blacklist" };
