import { useEffect, useState } from 'react';
import {
  INITIAL_BACKEND_STATUS,
  loadBackendStatus,
  watchBackendStatus,
  type BackendStatus,
} from '@/utils/backend/status';
import {
  DEFAULT_CONFIG,
  loadConfig,
  watchConfig,
  type ExtensionConfig,
} from '@/utils/config-store';
import { logger } from '@/utils/logger';
import {
  loadMessageLog,
  loadWaStatus,
  watchMessageLog,
  watchWaStatus,
  type MessageLog,
} from '@/utils/status-store';
import type { StoredWaStatus } from '@/utils/whatsapp/types';
import { STALE_AFTER_MS } from './display';

export interface PopupData {
  status: StoredWaStatus | null;
  config: ExtensionConfig;
  configLoaded: boolean;
  log: MessageLog | null;
  backend: BackendStatus;
  isLive: boolean;
  activeChat: string | null;
  loadError: string | null;
}

/** Memuat dan memantau semua data yang dibutuhkan popup. */
export function usePopupData(): PopupData {
  const [status, setStatus] = useState<StoredWaStatus | null>(null);
  const [config, setConfig] = useState<ExtensionConfig>(DEFAULT_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [log, setLog] = useState<MessageLog | null>(null);
  const [backend, setBackend] = useState<BackendStatus>(INITIAL_BACKEND_STATUS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    let active = true;

    Promise.all([loadWaStatus(), loadConfig(), loadMessageLog(), loadBackendStatus()])
      .then(([loadedStatus, loadedConfig, loadedLog, loadedBackend]) => {
        if (!active) return;
        setStatus(loadedStatus);
        setConfig(loadedConfig);
        setConfigLoaded(true);
        setLog(loadedLog);
        setBackend(loadedBackend);
      })
      .catch((error: unknown) => {
        logger.error('Gagal memuat data popup:', error);
        setLoadError('Gagal memuat data extension.');
      });

    const unwatchStatus = watchWaStatus(setStatus);
    const unwatchConfig = watchConfig(setConfig);
    const unwatchLog = watchMessageLog(setLog);
    const unwatchBackend = watchBackendStatus(setBackend);
    const timer = setInterval(() => setNow(Date.now()), 5_000);

    return () => {
      active = false;
      unwatchStatus();
      unwatchConfig();
      unwatchLog();
      unwatchBackend();
      clearInterval(timer);
    };
  }, []);

  const isLive = status !== null && now - status.receivedAt <= STALE_AFTER_MS;
  const activeChat = isLive ? (status?.activeChatTitle ?? null) : null;

  return { status, config, configLoaded, log, backend, isLive, activeChat, loadError };
}