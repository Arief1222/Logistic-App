import { watchStorageKey } from './storage-helpers';
import type { DateOrderSetting } from './whatsapp/date';

export interface ExtensionConfig {
  monitoringEnabled: boolean;
  /** Nama grup target, harus sama persis dengan judul chat di WhatsApp Web. */
  targetGroupName: string;
  /** Rentang tanggal pesan yang diambil ('YYYY-MM-DD'). '' = tanpa batas. */
  sinceDate: string;
  untilDate: string;
  /** Urutan tanggal di WhatsApp. 'auto' = dipelajari otomatis. */
  dateOrder: DateOrderSetting;
}

const CONFIG_KEY = 'config';
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_ORDER_VALUES: ReadonlySet<string> = new Set(['auto', 'mdy', 'dmy']);

export const DEFAULT_CONFIG: ExtensionConfig = {
  monitoringEnabled: false,
  targetGroupName: '',
  sinceDate: '',
  untilDate: '',
  dateOrder: 'auto',
};

function validDateOrEmpty(value: unknown): string {
  return typeof value === 'string' && ISO_DATE_PATTERN.test(value) ? value : '';
}

function normalizeConfig(value: unknown): ExtensionConfig {
  if (typeof value !== 'object' || value === null) {
    return { ...DEFAULT_CONFIG };
  }
  const candidate = value as Partial<ExtensionConfig>;
  return {
    monitoringEnabled:
      typeof candidate.monitoringEnabled === 'boolean'
        ? candidate.monitoringEnabled
        : DEFAULT_CONFIG.monitoringEnabled,
    targetGroupName:
      typeof candidate.targetGroupName === 'string'
        ? candidate.targetGroupName
        : DEFAULT_CONFIG.targetGroupName,
    sinceDate: validDateOrEmpty(candidate.sinceDate),
    untilDate: validDateOrEmpty(candidate.untilDate),
    dateOrder:
      typeof candidate.dateOrder === 'string' && DATE_ORDER_VALUES.has(candidate.dateOrder)
        ? candidate.dateOrder
        : DEFAULT_CONFIG.dateOrder,
  };
}

export async function loadConfig(): Promise<ExtensionConfig> {
  const result = await browser.storage.local.get(CONFIG_KEY);
  return normalizeConfig(result[CONFIG_KEY]);
}

export async function updateConfig(
  patch: Partial<ExtensionConfig>,
): Promise<ExtensionConfig> {
  const current = await loadConfig();
  const next: ExtensionConfig = { ...current, ...patch };
  await browser.storage.local.set({ [CONFIG_KEY]: next });
  return next;
}

export function watchConfig(
  callback: (config: ExtensionConfig) => void,
): () => void {
  return watchStorageKey('local', CONFIG_KEY, (value) => {
    callback(normalizeConfig(value));
  });
}