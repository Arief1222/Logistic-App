import type { ParsedMessage } from '@/utils/whatsapp/types';
import { EmptyState, WarningList } from '../components';
import {
  KIND_ICONS,
  KIND_LABELS,
  allWarnings,
  describeSender,
  maskLongNumbers,
  messageTime,
} from '../display';

function titleOf(message: ParsedMessage): string {
  if (message.kind === 'document') {
    return message.document?.fileName ?? 'Nama file tidak terbaca';
  }
  return KIND_LABELS[message.kind];
}

export function OthersTab({ items }: { items: ParsedMessage[] }) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon="📁"
        title="Belum ada pesan lain"
        description="Dokumen, video, dan audio dari grup yang dipantau akan muncul di sini."
      />
    );
  }

  return (
    <div>
      <p className="hint hint--top">
        Isi dokumen tidak diunduh. Hanya nama file dan keterangannya yang dicatat.
      </p>
      <ul className="list">
        {items.map((message) => (
          <li key={message.key} className="item item--row">
            <div className="item__icon" aria-hidden="true">
              {KIND_ICONS[message.kind]}
            </div>
            <div className="item__main">
              <div className="item__title">{titleOf(message)}</div>
              <div className="item__meta">
                {message.kind === 'document' && message.document?.metaText
                  ? `${message.document.metaText} · `
                  : `${KIND_LABELS[message.kind]} · `}
                {describeSender(message)} · {messageTime(message)}
              </div>
              {message.text && (
                <div className="item__caption">{maskLongNumbers(message.text)}</div>
              )}
              <WarningList warnings={allWarnings(message)} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}