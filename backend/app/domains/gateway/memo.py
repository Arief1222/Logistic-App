"""Baca memo peakseason Gateway (manual + AI)."""
from __future__ import annotations

import base64
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from fastapi import HTTPException

from app.core.config import CLAUDE_API_KEY, CLAUDE_API_VERSION, CLAUDE_MODEL
from app.domains.auth.service import ENDPOINT_ACCESS
from app.domains.gateway import memo_reader as _gm


def _claude_json(prompt: str, images: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    for mime, b64 in images or []:
        content.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}})
    body = {"model": CLAUDE_MODEL, "max_tokens": 4000, "temperature": 0,
            "system": "Ikuti instruksi pengguna dengan teliti. Keluarkan hanya JSON valid tanpa markdown. Jangan mengarang data yang tidak terlihat.",
            "messages": [{"role": "user", "content": content}]}
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"content-type": "application/json", "x-api-key": CLAUDE_API_KEY, "anthropic-version": CLAUDE_API_VERSION})
    with urllib.request.urlopen(req, timeout=120) as r:
        res = json.loads(r.read().decode("utf-8"))
    txt = "\n".join(b.get("text", "") for b in res.get("content", []) if b.get("type") == "text")
    return _gm.parse_claude_json(txt)


def read_memo(content: bytes, filename: str) -> dict[str, Any]:
    try:
        text, method = _gm.extract_text(content, filename)
    except _gm.MemoError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    notes: list[str] = []
    memo: dict[str, Any] | None = None
    parser = "aturan"
    if CLAUDE_API_KEY:
        try:
            imgs = []
            if method == "ocr" and not content.startswith(b"%PDF-"):  # foto: kirim gambarnya juga agar angka tabel terbaca
                mime = "image/png" if content.startswith(b"\x89PNG") else "image/jpeg"
                imgs = [(mime, base64.b64encode(content).decode())] if len(content) <= 5 * 1024 * 1024 else []
            memo = _claude_json(_gm.MEMO_PROMPT + "\n\nIsi memo:\n" + text[:40000], imgs)
            parser = "claude"
        except Exception as exc:
            notes.append(f"Claude API tidak dipakai ({str(exc)[:120]}); memakai pembaca aturan.")
    if memo is None:
        memo = _gm.parse_memo(text)
    if not memo.get("periods"):
        notes.append("Periode peakseason tidak terbaca. Isi tanggal & tarif secara manual.")
    if method == "ocr":
        notes.append("Teks dibaca dengan OCR — periksa setiap angka sebelum menyimpan.")
    return {"ok": True, "memo": memo, "parser": parser, "text_method": method, "notes": notes,
            "excerpt": re.sub(r"\s+", " ", text)[:600]}


ENDPOINT_ACCESS["gw_read_memo"] = ("salaryModule", "edit")
