import { describe, expect, it } from "vitest";
import { daysLeftLabel, formatDate, formatNumber, initials } from "../format";
import { linkToRoute } from "../links";
import { passwordProblem } from "@/features/auth/api";
import { buildUrl, friendlyError } from "@/shared/api/client";

describe("format", () => {
  it("memformat tanggal tanpa zona sebagai tanggal Indonesia", () => {
    expect(formatDate("2026-12-05")).toMatch(/05.*Des.*2026/);
    expect(formatDate("")).toBe("—");
  });
  it("memformat angka dan inisial", () => {
    expect(formatNumber(12345)).toBe("12.345");
    expect(initials("Budi Santoso")).toBe("BS");
    expect(initials("Sinta (BPJS)")).toBe("SB");
  });
  it("menjelaskan sisa hari", () => {
    expect(daysLeftLabel(-3)).toBe("lewat 3 hari");
    expect(daysLeftLabel(0)).toBe("hari ini");
    expect(daysLeftLabel(10)).toBe("10 hari lagi");
  });
});

describe("links", () => {
  it("menerjemahkan tautan lama server ke rute React", () => {
    expect(linkToRoute("settings:approvals")).toBe("/settings/approvals");
    expect(linkToRoute("bpjs", "check")).toBe("/bpjs?view=check");
    expect(linkToRoute("salaryModule")).toBe("/projects/gateway");
    expect(linkToRoute("tidak-dikenal")).toBeNull();
  });
});

describe("api client", () => {
  it("membangun query string tanpa nilai kosong", () => {
    expect(buildUrl("/api/v1/bpjs", { q: "budi", site: "", page: 2, x: undefined })).toBe("/api/v1/bpjs?q=budi&page=2");
  });
  it("memberi pesan kesalahan yang menyebut langkah berikutnya", () => {
    expect(friendlyError(0)).toMatch(/Server tidak terjangkau/);
    expect(friendlyError(403, "Akses ditolak.")).toMatch(/akun kunci/);
  });
});

describe("password", () => {
  it("mengikuti aturan server", () => {
    expect(passwordProblem("abc")).toMatch(/minimal 8/);
    expect(passwordProblem("abcdefgh")).toMatch(/huruf dan angka/);
    expect(passwordProblem("budi12345", "budi")).toMatch(/username/);
    expect(passwordProblem("Rahasia123", "budi")).toBe("");
  });
});
