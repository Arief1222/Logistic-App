import type { ExtensionConfig } from '@/utils/config-store';
import type {
  MessageKind,
  ParsedMessage,
  StoredWaStatus,
} from '@/utils/whatsapp/types';

/** Jika tidak ada kabar dari WhatsApp Web lebih dari ini, status dianggap tidak aktif. */
export const STALE_AFTER_MS = 45_000;

export type Tone = 'ok' | 'warn' | 'muted' | 'error' | 'info';

export interface BadgeInfo {
  label: string;
  tone: Tone;
}

export const KIND_LABELS: Record<MessageKind, string> = {
  photo: 'Foto',
  text: 'Teks',
  document: 'Dokumen',
  video: 'Video',
  audio: 'Audio',
  other: 'Lainnya',
};

export const KIND_ICONS: Record<MessageKind, string> = {
  photo: '🖼️',
  text: '💬',
  document: '📄',
  video: '🎬',
  audio: '🎙️',
  other: '📌',
};

/** Menyamarkan deretan angka panjang (NIK, no rekening): 3573••••••••0012 */
export function maskLongNumbers(text: string): string {
  return text.replace(/\d{8,}/g, (digits) =>
    `${digits.slice(0, 4)}${'•'.repeat(digits.length - 8)}${digits.slice(-4)}`,
  );
}

export function displayText(text: string, showFullNumbers: boolean): string {
  return showFullNumbers ? text : maskLongNumbers(text);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function describeSender(message: ParsedMessage): string {
  if (message.senderName) return message.senderName;
  if (message.fromMe === true) return 'Anda';
  return 'Pengirim tidak terbaca';
}

export function messageTime(message: ParsedMessage): string {
  return message.dateTimeText ?? message.timeText ?? '—';
}

export function allWarnings(message: ParsedMessage): string[] {
  return [
    ...message.warnings,
    ...(message.media?.status === 'ready' ? message.media.warnings : []),
  ];
}

export function describeWhatsApp(
  status: StoredWaStatus | null,
  isLive: boolean,
): BadgeInfo {
  if (!status) return { label: 'Tidak terbuka', tone: 'muted' };
  if (!isLive) return { label: 'Tidak aktif', tone: 'muted' };
  switch (status.state) {
    case 'ready':
      return { label: 'Terhubung', tone: 'ok' };
    case 'qr':
      return { label: 'Belum login', tone: 'warn' };
    case 'loading':
      return { label: 'Memuat…', tone: 'muted' };
    case 'unknown':
      return { label: 'Tidak dikenali', tone: 'error' };
  }
}

export function describeMonitoring(
  config: ExtensionConfig,
  status: StoredWaStatus | null,
  isLive: boolean,
): BadgeInfo {
  const target = config.targetGroupName.trim();
  if (!config.monitoringEnabled) return { label: 'Monitoring berhenti', tone: 'muted' };
  if (!target) return { label: 'Grup belum diatur', tone: 'warn' };
  if (!isLive || !status || status.state !== 'ready') {
    return { label: 'WhatsApp tidak siap', tone: 'warn' };
  }
  if (status.activeChatTitle !== target) {
    return { label: 'Menunggu grup dibuka', tone: 'warn' };
  }
  return { label: 'Aktif membaca', tone: 'ok' };
}