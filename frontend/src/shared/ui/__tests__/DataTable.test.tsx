import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable } from "../DataTable";

const rows = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `Karyawan ${i}` }));

describe("DataTable", () => {
  it("menampilkan halaman pertama dan berpindah halaman", () => {
    render(<DataTable rows={rows} rowKey={(r) => r.id} columns={[{ key: "n", header: "Nama", render: (r) => r.name }]} pageSize={25} unit="karyawan" />);
    expect(screen.getByText("Karyawan 0")).toBeInTheDocument();
    expect(screen.queryByText("Karyawan 30")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Berikutnya"));
    expect(screen.getByText("Karyawan 30")).toBeInTheDocument();
  });
  it("menampilkan status kosong", () => {
    render(<DataTable rows={[]} rowKey={(r: { id: string }) => r.id} columns={[]} empty={<span>Tidak ada data</span>} />);
    expect(screen.getByText("Tidak ada data")).toBeInTheDocument();
  });
});
