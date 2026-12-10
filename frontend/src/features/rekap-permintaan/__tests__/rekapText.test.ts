import { describe, expect, it } from "vitest";
import { labelTanggal, rekapText } from "../rekapText";
import type { RekapKuota, RekapSummary } from "../types";

const k = (gateway: string, shift: string, vendor: string, jumlah: number, extra: Partial<RekapKuota> = {}): RekapKuota => ({
  image_id: "i", gateway, shift, vendor, hari: "jumat", tanggal: "2026-12-11", jumlah, dikoreksi: false, cocok_total: true, chat: "", msg_date: "", ...extra,
});
const s = (project: string, slot: string, total: number, ada_qty = true): RekapSummary => ({
  tanggal: "2026-12-11", project, slot, total, ada_qty, pesan: 1, tanpa_jumlah: ada_qty ? 0 : 1, jenis: ["PHL"],
});

describe("rekapText", () => {
  it("format sama dengan panel extension", () => {
    const txt = rekapText("2026-12-11", [s("Nabati", "06.00 - 15.00", 5), s("Nabati", "Malam", 3), s("Wings", "Pagi", 0, false)],
      [k("SBY", "08:00-20:00", "SHELTER", 10), k("SBY", "08:00-20:00", "BSM", 5), k("SBY", "20:00-08:00", "SHELTER", 12, { dikoreksi: true })], ["SHELTER"]);
    expect(txt).toBe(
      "*GATEWAY SBY*\nShift 08:00-20:00 — total 10\n- SHELTER 10\nShift 20:00-08:00 — total 12\n- SHELTER 12*\nTotal SBY: 22\n\n" +
      "_* dikoreksi otomatis dari baris total_\n\n" +
      "Nabati\nshift 06.00 - 15.00 - total 5\nshift Malam - total 3\n\nWings\nshift Pagi - total ?",
    );
  });
  it("kosong", () => {
    expect(labelTanggal("2026-12-11")).toBe("Jumat, 11 Desember 2026");
    expect(rekapText("2026-12-11", [], [], [])).toBe("Tidak ada permintaan untuk Jumat, 11 Desember 2026");
  });
});
