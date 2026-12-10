import { logger } from '../logger';

export interface MatchResult {
  element: Element;
  selector: string;
}

/**
 * Mencoba daftar selector secara berurutan dan mengembalikan elemen pertama yang cocok.
 * Selector tidak valid dicatat sebagai warning dan dilewati.
 */
export function queryFirst(
  candidates: readonly string[],
  root: ParentNode = document,
): MatchResult | null {
  for (const selector of candidates) {
    try {
      const element = root.querySelector(selector);
      if (element) {
        return { element, selector };
      }
    } catch (error) {
      logger.warn('Selector tidak valid, dilewati:', selector, error);
    }
  }
  return null;
}

export interface MatchAllResult {
  elements: Element[];
  selector: string | null;
}

/** Mengembalikan semua elemen dari kandidat selector pertama yang menghasilkan elemen. */
export function queryAllFirstNonEmpty(
  candidates: readonly string[],
  root: ParentNode = document,
): MatchAllResult {
  for (const selector of candidates) {
    try {
      const elements = Array.from(root.querySelectorAll(selector));
      if (elements.length > 0) {
        return { elements, selector };
      }
    } catch (error) {
      logger.warn('Selector tidak valid, dilewati:', selector, error);
    }
  }
  return { elements: [], selector: null };
}

/**
 * Memanggil callback saat halaman berubah, maksimal sekali per `throttleMs`.
 * Error di callback ditangkap agar observer tidak berhenti.
 * Mengembalikan fungsi untuk menghentikan pemantauan.
 */
export function observeDomChanges(
  callback: () => void,
  throttleMs = 500,
  target: Node = document.body,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = (): void => {
    timer = null;
    try {
      callback();
    } catch (error) {
      logger.error('Error saat memproses perubahan halaman:', error);
    }
  };

  const observer = new MutationObserver(() => {
    if (timer !== null) return;
    timer = setTimeout(run, throttleMs);
  });

  observer.observe(target, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  return () => {
    observer.disconnect();
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}