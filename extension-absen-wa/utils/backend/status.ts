import { watchStorageKey } from '../storage-helpers';

export type BackendState =
  | 'unknown'
  | 'ok'
  | 'offline'
  | 'unauthorized'
  | 'not_configured';

export interface BackendStatus {
  state: BackendState;
  /** Pesan menunggu dikirim. */
  pending: number;
  /** Pesan ditolak server (perlu dicek). */
  rejected: number;
  sentThisSession: number;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
}

const STATUS_KEY = 'backendStatus';

export const INITIAL_BACKEND_STATUS: BackendStatus = {
  state: 'unknown',
  pending: 0,
  rejected: 0,
  sentThisSession: 0,
  lastSuccessAt: null,
  lastAttemptAt: null,
  lastError: null,
};

function normalize(value: unknown): BackendStatus {
  if (typeof value !== 'object' || value === null) {
    return { ...INITIAL_BACKEND_STATUS };
  }
  const candidate = value as Partial<BackendStatus>;
  return {
    state: typeof candidate.state === 'string' ? candidate.state : 'unknown',
    pending: typeof candidate.pending === 'number' ? candidate.pending : 0,
    rejected: typeof candidate.rejected === 'number' ? candidate.rejected : 0,
    sentThisSession:
      typeof candidate.sentThisSession === 'number' ? candidate.sentThisSession : 0,
    lastSuccessAt:
      typeof candidate.lastSuccessAt === 'number' ? candidate.lastSuccessAt : null,
    lastAttemptAt:
      typeof candidate.lastAttemptAt === 'number' ? candidate.lastAttemptAt : null,
    lastError: typeof candidate.lastError === 'string' ? candidate.lastError : null,
  };
}

export async function loadBackendStatus(): Promise<BackendStatus> {
  const result = await browser.storage.session.get(STATUS_KEY);
  return normalize(result[STATUS_KEY]);
}

type StatusPatch =
  | Partial<BackendStatus>
  | ((current: BackendStatus) => Partial<BackendStatus>);

// Antrian agar pembaruan status berurutan (mencegah race condition).
let updateQueue: Promise<void> = Promise.resolve();

export function updateBackendStatus(patch: StatusPatch): Promise<void> {
  const task = updateQueue.then(async () => {
    const current = await loadBackendStatus();
    const resolved = typeof patch === 'function' ? patch(current) : patch;
    await browser.storage.session.set({ [STATUS_KEY]: { ...current, ...resolved } });
  });
  updateQueue = task.catch(() => undefined);
  return task;
}

export function watchBackendStatus(
  callback: (status: BackendStatus) => void,
): () => void {
  return watchStorageKey('session', STATUS_KEY, (value) => {
    callback(normalize(value));
  });
}