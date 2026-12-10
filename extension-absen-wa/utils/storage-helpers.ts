type StorageChangeListener = Parameters<
  typeof browser.storage.onChanged.addListener
>[0];

export type StorageAreaName = 'local' | 'session';

/**
 * Memantau perubahan satu key pada area storage tertentu.
 * Mengembalikan fungsi untuk berhenti memantau.
 */
export function watchStorageKey(
  area: StorageAreaName,
  key: string,
  callback: (newValue: unknown) => void,
): () => void {
  const listener: StorageChangeListener = (changes, areaName) => {
    if (areaName !== area) return;
    const change = changes[key];
    if (!change) return;
    const value: unknown = change.newValue;
    callback(value);
  };

  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}