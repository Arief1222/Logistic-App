import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { downloadFile } from "@/shared/api/client";
import { Box, ErrorState, KpiCard, Segmented, Skeleton, type Tone } from "@/shared/ui/components";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { currentMonthWib, formatDateTimeShort, formatNumber } from "@/shared/lib/format";
import { linkToRoute } from "@/shared/lib/links";
import { actionLabel } from "@/features/audit/actions";
import { overviewApi, type AttentionItem, type Trend } from "./api";

const LEVEL_TONE: Record<AttentionItem["level"], Tone> = { red: "red", amber: "amber", violet: "violet", blue: "blue" };

function TrendChart({ trend, type }: { trend: Trend; type: "all" | "Reguler" | "PHL" }) {
  const rows = trend.series;
  const values = rows.map((r) => (type === "all" ? r.Reguler + r.PHL + r["Belum ditentukan"] : r[type]));
  const max = Math.max(1, ...values);
  if (!trend.available || values.every((v) => v === 0)) {
    return <div className="chart-empty">Belum ada absensi proyek pada periode ini.</div>;
  }
  const W = 720, H = 220, pad = 28, bw = (W - pad * 2) / rows.length;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Grafik tren kehadiran">
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line className="grid" x1={pad} x2={W - pad} y1={H - pad - t * (H - pad * 2)} y2={H - pad - t * (H - pad * 2)} />
          <text x={4} y={H - pad - t * (H - pad * 2) + 4}>{Math.round(max * t)}</text>
        </g>
      ))}
      {rows.map((r, i) => {
        const reg = type === "PHL" ? 0 : r.Reguler + (type === "all" ? r["Belum ditentukan"] : 0);
        const phl = type === "Reguler" ? 0 : r.PHL;
        const hReg = (reg / max) * (H - pad * 2);
        const hPhl = (phl / max) * (H - pad * 2);
        const x = pad + i * bw + bw * 0.15;
        return (
          <g key={r.key}>
            <title>{`${r.key}: Reguler ${r.Reguler}, PHL ${r.PHL}`}</title>
            <rect className="bar-a" x={x} width={bw * 0.7} y={H - pad - hReg} height={hReg} rx={2} />
            <rect style={{ fill: "var(--success-solid)" }} x={x} width={bw * 0.7} y={H - pad - hReg - hPhl} height={hPhl} rx={2} />
            {(i % Math.ceil(rows.length / 8) === 0 || i === rows.length - 1) && (
              <text x={x} y={H - 8}>{trend.mode === "daily" ? r.key.slice(8) + "/" + r.key.slice(5, 7) : r.key}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default function OverviewPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { toast } = useFeedback();
  const [month, setMonth] = useState(currentMonthWib());
  const [site, setSite] = useState("");
  const [trendMode, setTrendMode] = useState<"daily" | "monthly">("daily");
  const [trendType, setTrendType] = useState<"all" | "Reguler" | "PHL">("all");

  const summary = useQuery({ queryKey: ["overview", "summary", month, site], queryFn: () => overviewApi.summary(month, site) });
  const trend = useQuery({ queryKey: ["overview", "trend", trendMode, site], queryFn: () => overviewApi.trend(trendMode, site) });
  const sites = useQuery({ queryKey: ["employees", "sites"], queryFn: overviewApi.sites, enabled: can("employees") });
  const audit = useQuery({ queryKey: ["audit", "recent"], queryFn: overviewApi.recentAudit, enabled: can("audit") });

  const s = summary.data;
  const sec = s?.sections ?? {};
  const siteBars = useMemo(() => (sites.data?.items ?? []).filter((x) => x.active_count > 0).sort((a, b) => b.active_count - a.active_count).slice(0, 8), [sites.data]);
  const maxSite = Math.max(1, ...siteBars.map((x) => x.active_count));

  if (summary.isError) return <ErrorState error={summary.error} onRetry={() => summary.refetch()} />;

  const pkwtSoon = (s?.pkwt_alerts.soon ?? 0) + (s?.pkwt_alerts.expired ?? 0);
  const pkhlSoon = (s?.pkhl_alerts.soon ?? 0) + (s?.pkhl_alerts.expired ?? 0);
  const cov = s?.employees_coverage;
  const pct = (n = 0) => (cov && cov.total ? Math.round((n / cov.total) * 100) : 0);

  const exportXlsx = async () => {
    try {
      await downloadFile(`/api/v1/shelter/dashboard/summary.xlsx?month=${month}${site ? `&site=${encodeURIComponent(site)}` : ""}`, `ringkasan-${month}.xlsx`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="overview">
      <div className="ov-head">
        <div>
          <h2 className="section-title">Indikator utama</h2>
          <p className="subline">{s ? `Diperbarui ${formatDateTimeShort(s.generated_at)} · periode ${s.month}` : "Memuat ringkasan…"}</p>
        </div>
        <div className="filters ov-filters">
          <label className="inline-field">
            Periode <input type="month" value={month} onChange={(e) => setMonth(e.target.value || currentMonthWib())} aria-label="Periode ringkasan" />
          </label>
          <label className="inline-field">
            Site
            <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Site">
              <option value="">Semua site</option>
              {(sites.data?.items ?? []).map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="secondary" onClick={exportXlsx}>
            <Icon name="download" /> Excel
          </button>
        </div>
      </div>

      <div className="cards kpi-5">
        {sec.employees !== false && <KpiCard label="Karyawan aktif" value={formatNumber(s?.active_employees)} icon="users" loading={!s} foot={cov ? `${formatNumber(cov.reg)} Reguler · ${formatNumber(cov.phl)} PHL` : undefined} onClick={() => navigate("/employees")} />}
        {sec.pkwt && <KpiCard label="PKWT berakhir ≤ 30 hari" value={formatNumber(pkwtSoon)} tone={pkwtSoon ? "amber" : "green"} icon="file" loading={!s} foot={s ? `${formatNumber(s.pkwt_missing)} Reguler belum ada PKWT` : undefined} onClick={() => navigate("/pkwt")} />}
        {sec.pkhl && <KpiCard label="PKHL berakhir ≤ 30 hari" value={formatNumber(pkhlSoon)} tone={pkhlSoon ? "amber" : "green"} icon="file" loading={!s} foot={s ? `${formatNumber(s.pkhl_missing)} PHL belum ada PKHL` : undefined} onClick={() => navigate("/pkhl")} />}
        {sec.bpjs && <KpiCard label="Belum punya BPJS" value={formatNumber(s?.bpjs_reminders.no_bpjs)} tone={s?.bpjs_reminders.no_bpjs ? "violet" : "green"} icon="card" loading={!s} foot="Aktif > 30 hari tanpa KPJ" onClick={() => navigate("/bpjs")} />}
        {sec.approvals && <KpiCard label="Menunggu persetujuan" value={formatNumber(s?.approvals_pending)} tone={s?.approvals_pending ? "amber" : "slate"} icon="check" loading={!s} foot={s ? `${formatNumber(s.audit_24h)} aktivitas 24 jam terakhir` : undefined} onClick={() => navigate("/settings/approvals")} />}
      </div>

      <div className="ov-grid">
        <Box title="Perlu perhatian" subtitle="Pekerjaan yang menunggu tindakan, sesuai akses Anda" actions={<button type="button" className="secondary btn-sm" onClick={() => navigate("/alerts")}>Semua peringatan</button>}>
          {!s ? (
            <Skeleton height={120} />
          ) : s.attention.length === 0 ? (
            <p className="muted">Tidak ada yang perlu ditindaklanjuti. 🎉</p>
          ) : (
            <ul className="attn-list">
              {s.attention.map((a) => {
                const to = linkToRoute(a.go, a.panel);
                return (
                  <li key={a.key}>
                    <span className={`metric-icon ${LEVEL_TONE[a.level] === "blue" ? "" : LEVEL_TONE[a.level]}`}>
                      <Icon name="alert" />
                    </span>
                    <span className="attn-text">
                      <b>{a.title}</b>
                      <small>{a.hint}</small>
                    </span>
                    {to && (
                      <button type="button" className="secondary" onClick={() => navigate(to)}>
                        Buka
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Box>
        <Box title="Status & komposisi karyawan" subtitle="Dari Master Data Karyawan">
          {!s || !cov ? (
            <Skeleton height={120} />
          ) : (
            <div className="coverage">
              <div className="mix-track" aria-hidden="true">
                <span style={{ width: `${pct(cov.reg)}%`, background: "var(--primary)" }} />
                <span style={{ width: `${pct(cov.phl)}%`, background: "var(--success-solid)" }} />
                <span style={{ width: `${pct(cov.undetermined)}%`, background: "var(--warning-solid)" }} />
              </div>
              <div className="mix-legend">
                <span><i className="dot regular" /> Reguler <b>{formatNumber(cov.reg)}</b></span>
                <span><i className="dot phl" /> PHL <b>{formatNumber(cov.phl)}</b></span>
                <span><i className="dot unknown" /> Belum ditentukan <b>{formatNumber(cov.undetermined)}</b></span>
              </div>
              <dl className="stat-list">
                <div><dt>Aktif</dt><dd>{formatNumber(s.employees_status.aktif)}</dd></div>
                <div><dt>Resign</dt><dd>{formatNumber(s.employees_status.resign)}</dd></div>
                <div><dt>Blacklist</dt><dd>{formatNumber(s.employees_status.blacklist)}</dd></div>
                <div><dt>NIK lengkap</dt><dd>{pct(cov.nik)}%</dd></div>
                <div><dt>Rekening lengkap</dt><dd>{pct(cov.rek)}%</dd></div>
                <div><dt>BPJS terisi</dt><dd>{pct(cov.bpjs)}%</dd></div>
              </dl>
            </div>
          )}
        </Box>
      </div>

      <Box
        className="ov-trend"
        title="Tren kehadiran"
        subtitle="Orang hadir dari absensi proyek Gateway & SCM"
        actions={
          <>
            <Segmented label="Jenis karyawan" value={trendType} onChange={setTrendType} options={[{ value: "all", label: "Semua" }, { value: "Reguler", label: "Reguler" }, { value: "PHL", label: "PHL" }]} />
            <Segmented label="Rentang" value={trendMode} onChange={setTrendMode} options={[{ value: "daily", label: "30 hari" }, { value: "monthly", label: "12 bulan" }]} />
          </>
        }
      >
        <div className="chart-legend">
          <span><i style={{ background: "var(--primary)" }} />Reguler</span>
          <span><i style={{ background: "var(--success-solid)" }} />PHL</span>
        </div>
        {trend.data ? <TrendChart trend={trend.data} type={trendType} /> : <Skeleton height={220} />}
      </Box>

      <div className="ov-grid even">
        {can("employees") && (
          <Box title="Karyawan aktif per site" subtitle="Klik untuk membuka folder site di Master Data">
            {siteBars.length === 0 ? (
              <p className="muted">Belum ada karyawan aktif yang ditempatkan di site.</p>
            ) : (
              <div className="hbars">
                {siteBars.map((x) => (
                  <button key={x.name} type="button" className="hbar" onClick={() => navigate(`/employees?site=${encodeURIComponent(x.name)}`)}>
                    <span className="hbar-name">{x.name}</span>
                    <span className="hbar-track">
                      <span className="r" style={{ width: `${(x.reguler_active / maxSite) * 100}%` }} />
                      <span className="p" style={{ width: `${(x.phl_active / maxSite) * 100}%` }} />
                    </span>
                    <span className="hbar-val">{formatNumber(x.active_count)}</span>
                  </button>
                ))}
              </div>
            )}
          </Box>
        )}
        {can("audit") && (
          <Box title="Aktivitas terbaru" subtitle="Dari log aktivitas pengguna" actions={<button type="button" className="secondary btn-sm" onClick={() => navigate("/settings/audit")}>Lihat semua</button>}>
            <ul className="feed">
              {(audit.data?.items ?? []).map((a) => (
                <li key={a.id}>
                  <span className="feed-dot" />
                  <span>
                    <b>{a.username}</b> {actionLabel(a.action)}
                  </span>
                  <span className="feed-meta">{formatDateTimeShort(a.at)}</span>
                </li>
              ))}
              {audit.data && audit.data.items.length === 0 && <li className="muted">Belum ada aktivitas.</li>}
            </ul>
          </Box>
        )}
      </div>
    </div>
  );
}
