import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/shared/auth/AuthProvider";
import { FeedbackProvider } from "@/shared/ui/feedback";
import { ProcessProvider, useProcesses } from "../ProcessProvider";
import { ProcessTray } from "../ProcessTray";

function Starter({ request }: { request: () => Promise<Record<string, unknown>> }) {
  const { run } = useProcesses();
  return <button onClick={() => run({ title: "Ekspor uji", kind: "export_rows", request })}>mulai</button>;
}

function setup(request: () => Promise<Record<string, unknown>>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <AuthProvider>
          <ProcessProvider>
            <Starter request={request} />
            <ProcessTray />
          </ProcessProvider>
        </AuthProvider>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

describe("panel Proses", () => {
  it("menampilkan proses yang berjalan tanpa memblokir, lalu hasilnya", async () => {
    let resolve!: (v: Record<string, unknown>) => void;
    setup(() => new Promise((r) => (resolve = r)));
    fireEvent.click(screen.getByText("mulai"));
    expect(screen.getByText(/1 proses berjalan/)).toBeInTheDocument();
    expect(screen.getByText("Ekspor uji")).toBeInTheDocument();
    await act(async () => resolve({ pending: true, message: "Menunggu persetujuan orang kedua." }));
    expect(screen.getByText(/Proses selesai/)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Buka detail proses"));
    expect(screen.getAllByText(/Menunggu persetujuan orang kedua/).length).toBeGreaterThan(0);
  });

  it("menandai proses gagal", async () => {
    setup(() => Promise.reject(new Error("Server tidak terjangkau")));
    await act(async () => fireEvent.click(screen.getByText("mulai")));
    expect(screen.getByText(/Gagal/)).toBeInTheDocument();
  });
});
