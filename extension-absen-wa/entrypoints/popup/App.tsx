import { useMemo, useState } from "react";
import type { ParsedMessage } from "@/utils/whatsapp/types";
import { TabBar, type TabItem } from "./components";
import { describeRange } from "./DataFilterSection";
import { describeMonitoring } from "./display";
import { OthersTab } from "./tabs/OthersTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { PhotosTab } from "./tabs/PhotosTab";
import { RekapView } from "./RekapView";
import { TextsTab } from "./tabs/TextsTab";
import { usePopupData } from "./usePopupData";

type TabId = "overview" | "photos" | "texts" | "others";

/** Pesan tanpa tanggal tetap ditampilkan agar tidak tersembunyi. */
function isWithinRange(
  message: ParsedMessage,
  since: string,
  until: string,
): boolean {
  if (!since && !until) return true;
  if (!message.isoDate) return true;
  return (
    (!since || message.isoDate >= since) && (!until || message.isoDate <= until)
  );
}

function App() {
  const manifest = browser.runtime.getManifest();
  const data = usePopupData();
  const [tab, setTab] = useState<TabId>("overview");
  const [mode, setMode] = useState<"monitor" | "rekap">(() =>
    localStorage.getItem("waToolsMode") === "rekap" ? "rekap" : "monitor",
  );
  const pickMode = (m: "monitor" | "rekap") => {
    setMode(m);
    localStorage.setItem("waToolsMode", m);
  };
  const [showFullNumbers, setShowFullNumbers] = useState(false);

  const { sinceDate, untilDate } = data.config;
  const filterActive = Boolean(sinceDate || untilDate);

  const visibleMessages = useMemo(
    () =>
      (data.log?.recent ?? []).filter((message) =>
        isWithinRange(message, sinceDate, untilDate),
      ),
    [data.log, sinceDate, untilDate],
  );

  const photos = useMemo(
    () => visibleMessages.filter((m) => m.kind === "photo"),
    [visibleMessages],
  );
  const texts = useMemo(
    () => visibleMessages.filter((m) => m.kind === "text"),
    [visibleMessages],
  );
  const others = useMemo(
    () =>
      visibleMessages.filter((m) => m.kind !== "photo" && m.kind !== "text"),
    [visibleMessages],
  );

  const stats = data.log?.stats;
  const monitoring = describeMonitoring(data.config, data.status, data.isLive);
  const target = data.config.targetGroupName.trim();

  // Saat filter aktif, angka tab mengikuti isi yang ditampilkan.
  const tabs: TabItem<TabId>[] = [
    { id: "overview", label: "Ringkasan" },
    {
      id: "photos",
      label: "Foto",
      count: filterActive
        ? photos.length
        : (stats?.photosReady ?? 0) + (stats?.photosFailed ?? 0),
    },
    {
      id: "texts",
      label: "Teks",
      count: filterActive ? texts.length : (stats?.texts ?? 0),
    },
    {
      id: "others",
      label: "Lainnya",
      count: filterActive
        ? others.length
        : (stats?.documents ?? 0) + (stats?.others ?? 0),
    },
  ];

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header__top">
          <h1 className="app-header__title">
            <span className="app-header__logo" aria-hidden="true">
              ✓
            </span>
            WA Tools · Monitoring Center
          </h1>
          <span className="app-header__version">v{manifest.version}</span>
        </div>
        <div className="mode-switch" role="tablist" aria-label="Pilih fitur">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "monitor"}
            className={mode === "monitor" ? "is-active" : ""}
            onClick={() => pickMode("monitor")}
          >
            Monitor Absensi
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "rekap"}
            className={mode === "rekap" ? "is-active" : ""}
            onClick={() => pickMode("rekap")}
          >
            Rekap Permintaan
          </button>
        </div>
        {mode === "monitor" && (
          <div className={`status-pill status-pill--${monitoring.tone}`}>
            <span className="status-pill__dot" />
            {monitoring.label}
            {target ? ` · ${target}` : ""}
          </div>
        )}
      </header>

      {mode === "rekap" ? (
        <main className="app-body">
          <RekapView />
        </main>
      ) : (
        <>
          <TabBar tabs={tabs} active={tab} onChange={setTab} />

          <main className="app-body">
            {data.loadError && <p className="error">{data.loadError}</p>}

            {filterActive && tab !== "overview" && (
              <p className="hint hint--info hint--top">
                🗓️ Filter: {describeRange(sinceDate, untilDate)}
              </p>
            )}

            {tab === "overview" && data.configLoaded && (
              <OverviewTab
                key={data.config.targetGroupName}
                status={data.status}
                config={data.config}
                log={data.log}
                backend={data.backend}
                isLive={data.isLive}
                activeChat={data.activeChat}
                onNavigate={setTab}
              />
            )}
            {tab === "photos" && (
              <PhotosTab photos={photos} showFullNumbers={showFullNumbers} />
            )}
            {tab === "texts" && (
              <TextsTab
                texts={texts}
                showFullNumbers={showFullNumbers}
                onToggleNumbers={setShowFullNumbers}
              />
            )}
            {tab === "others" && <OthersTab items={others} />}
          </main>
        </>
      )}
    </div>
  );
}

export default App;
