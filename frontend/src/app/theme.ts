import { useCallback, useEffect, useState } from "react";

const KEY = "shelter_dashboard_theme";
export type Theme = "light" | "dark";

const initial = (): Theme => (localStorage.getItem(KEY) === "dark" ? "dark" : "light");

/** Tema terang/gelap disimpan di browser; atribut body[data-theme] dipakai design system & modul proyek. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.body.dataset.theme = theme;
    localStorage.setItem(KEY, theme);
  }, [theme]);
  const toggle = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  return { theme, toggle };
}

/** Terapkan tema tersimpan sebelum React dirender (mencegah kilatan tema terang). */
export function applyStoredTheme() {
  document.body.dataset.theme = initial();
}
