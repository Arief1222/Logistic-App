"""Data uji sintetis V59 (BUKAN data karyawan asli): PDF kontrak & surat pernyataan PKHL, ZIP, JPG."""
from __future__ import annotations

import io
import zipfile


def make_pdf(lines: list[str]) -> bytes:
    """PDF satu halaman berlapis teks (bisa dibaca pypdf) — cukup untuk menguji pembaca kontrak."""
    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    ops = ["BT", "/F1 9 Tf", "11 TL", "40 800 Td"]
    for ln in lines:
        ops.append(f"({esc(ln)}) Tj T*")
    ops.append("ET")
    stream = "\n".join(ops).encode("latin-1")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"]
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offs = []
    for i, o in enumerate(objs, start=1):
        offs.append(out.tell())
        out.write(f"{i} 0 obj\n".encode() + o + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for o in offs:
        out.write(f"{o:010d} 00000 n \n".encode())
    out.write(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return out.getvalue()


PAD = ["Pasal tambahan untuk memastikan teks kontrak cukup panjang agar dibaca sebagai PDF berteks tanpa OCR."] * 4


def kontrak_pdf(nik: str, name: str = "BUDI SANTOSO", number: str = "100001/XII/2026/PKHL/HRD-SIG/GYC02",
                tanggal: str = "04/12/2026", site: str = "JNT CARGO MADIUN", phone: str = "081234567890") -> bytes:
    return make_pdf(["PERJANJIAN KERJA HARIAN LEPAS", f"Nomor : {number}", "Yang bertanda tangan di bawah ini:",
                     "Nama lengkap : PEJABAT PERUSAHAAN", "Jabatan : Branch Manager",
                     "Bertindak untuk dan atas nama PT SHELTER INDONESIA GEMILANG, yang selanjutnya disebut sebagai PIHAK",
                     "PERTAMA, dan:", f"Nama lengkap : {name}", f"No. KTP : {nik}", "Jenis Kelamin : Laki-laki",
                     "Alamat : JL CONTOH NO 1 MADIUN", f"No. Telepon : {phone}",
                     "Bertindak untuk dan atas nama diri sendiri, yang selanjutnya disebut sebagai PIHAK KEDUA.",
                     f"Bahwa berdasarkan order adanya suatu pekerjaan yang bersifat sementara dari {site} dengan",
                     "PIHAK PERTAMA, yang dituangkan dalam Perjanjian Kerja Sama (PKS),",
                     f"1. PIHAK KEDUA bersedia bekerja sebagai PHL event dan ditugaskan di {site} khusus untuk tanggal {tanggal}.",
                     "2. PIHAK PERTAMA memberikan upah kepada PIHAK KEDUA atas pekerjaan yang telah dilaksanakannya",
                     "sebesar Rp85.000 per hari (untuk phl event dengan durasi 07.00 s/d 19.00 WIB)."] + PAD)


def surat_pdf(nik: str, name: str = "BUDI SANTOSO", rek: str = "1234567890", bank: str = "BNI",
              hari: str = "Jumat, 4 Desember 2026", site: str = "JNT CARGO MADIUN") -> bytes:
    return make_pdf(["SURAT PERNYATAAN", "Yang bertanda tangan di bawah ini:", f"Nama Lengkap : {name}",
                     "Jenis Kelamin : Laki-laki", "Tempat/Tanggal Lahir : MADIUN, 12/04/1997", f"No. KTP : {nik}",
                     "Alamat Sesuai KTP : JL CONTOH NO 1 MADIUN", f"Nomor Rekening : {rek}", f"Atas Nama : {name}",
                     f"Bank : {bank}", f"Hari / Tanggal : {hari}", "Jam Kerja : Pukul 07.00 s/d 19.00 WIB",
                     f"Site / Lokasi Kerja : {site}"] + PAD)


JPG = b"\xff\xd8\xff\xe0" + b"\x00\x10JFIF\x00" + b"\x00" * 64 + b"\xff\xd9"


def folder_files(nik: str, **kw) -> dict[str, bytes]:
    return {"kontrak.pdf": kontrak_pdf(nik, **{k: v for k, v in kw.items() if k in ("name", "number", "tanggal", "site", "phone")}),
            "surat_pernyataan.pdf": surat_pdf(kw.get("surat_nik", nik), **{k: v for k, v in kw.items() if k in ("name", "site")}),
            "perjanjian_bersama.pdf": make_pdf(["PERJANJIAN BERSAMA", f"NIK : {nik}"] + PAD),
            "ktp.jpg": JPG, "foto_masuk.jpg": JPG}


def make_zip(folders: dict[str, dict[str, bytes]], parent: str = "", extra: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for folder, files in folders.items():
            for name, data in files.items():
                z.writestr(f"{parent + '/' if parent else ''}{folder}/{name}", data)
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()
