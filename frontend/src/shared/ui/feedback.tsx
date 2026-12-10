/** Toast & dialog konfirmasi pengganti alert/confirm/prompt bawaan browser. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

type ToastKind = "info" | "ok" | "warn" | "error";
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ConfirmOptions {
  title?: string;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
}
interface PromptOptions extends ConfirmOptions {
  value?: string;
  placeholder?: string;
}

interface DialogState {
  title: string;
  message: string;
  input: boolean;
  value: string;
  placeholder?: string;
  okText: string;
  cancelText: string;
  danger: boolean;
  resolve: (v: string | boolean | null) => void;
}

interface FeedbackApi {
  toast: (message: string, kind?: ToastKind, ms?: number) => void;
  confirm: (message: string, opts?: ConfirmOptions) => Promise<boolean>;
  prompt: (message: string, opts?: PromptOptions) => Promise<string | null>;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);

  const toast = useCallback((message: string, kind: ToastKind = "info", ms = 4500) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);

  const open = useCallback(
    (message: string, input: boolean, opts: PromptOptions = {}) =>
      new Promise<string | boolean | null>((resolve) => {
        setDialog({
          title: opts.title || (input ? "Masukkan nilai" : "Konfirmasi"),
          message,
          input,
          value: opts.value || "",
          placeholder: opts.placeholder,
          okText: opts.okText || (input ? "Simpan" : "Ya, lanjutkan"),
          cancelText: opts.cancelText || "Batal",
          danger: !!opts.danger,
          resolve,
        });
      }),
    [],
  );

  const close = (v: string | boolean | null) => {
    dialog?.resolve(v);
    setDialog(null);
  };

  useEffect(() => {
    if (!dialog) return;
    const t = setTimeout(() => (dialog.input ? inputRef.current : okRef.current)?.focus(), 20);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close(dialog.input ? null : false);
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog]);

  const value: FeedbackApi = {
    toast,
    confirm: (m, o) => open(m, false, o).then((v) => v === true),
    prompt: (m, o) => open(m, true, o).then((v) => (typeof v === "string" ? v : null)),
  };

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="ui-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`ui-toast ${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
            {t.message}
          </div>
        ))}
      </div>
      {dialog && (
        <div className="ui-dialog" role="dialog" aria-modal="true" aria-labelledby="uiDialogTitle" onMouseDown={(e) => e.target === e.currentTarget && close(dialog.input ? null : false)}>
          <div className="ui-dialog-card">
            <h3 id="uiDialogTitle">{dialog.title}</h3>
            <p>{dialog.message}</p>
            {dialog.input && (
              <input
                ref={inputRef}
                defaultValue={dialog.value}
                placeholder={dialog.placeholder}
                onKeyDown={(e) => e.key === "Enter" && close((e.target as HTMLInputElement).value)}
              />
            )}
            <div className="ui-dialog-actions">
              <button type="button" className="secondary" onClick={() => close(dialog.input ? null : false)}>
                {dialog.cancelText}
              </button>
              <button
                type="button"
                ref={okRef}
                className={dialog.danger ? "danger" : ""}
                onClick={() => close(dialog.input ? inputRef.current?.value ?? "" : true)}
              >
                {dialog.okText}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackApi {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error("useFeedback harus dipakai di dalam <FeedbackProvider>");
  return ctx;
}
