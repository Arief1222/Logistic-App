/**
 * Penyimpanan token sesi. Disimpan di sessionStorage (hilang saat tab ditutup), sama seperti versi sebelumnya,
 * dengan kunci yang sama agar modul proyek lama tetap mengenali sesi.
 */
const TOKEN_KEY = "shelter_api_token";

export const sessionStore = {
  token(): string {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  },
  set(token: string) {
    sessionStorage.setItem(TOKEN_KEY, token);
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem("shelter_user");
  },
};
