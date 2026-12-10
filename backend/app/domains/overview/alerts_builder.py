"""Penyusun daftar peringatan lintas domain."""
from __future__ import annotations

from typing import Any

from app.domains.contracts.service import _alerts_step_renewal
from app.domains.invoices.service import _alerts_step_invoices
from app.domains.overview.service import _alerts_core
from app.domains.projects.alerts import _alerts_step_projects


def build_alerts(actor: dict[str, Any], site: str | None = None) -> dict[str, Any]:
    """V58: satu fungsi Peringatan (dulu dibungkus berlapis per versi).
    Inti (kontrak, BPJS, data karyawan) → proyek GW/SCM → keputusan perpanjangan → invoice telat."""
    data = _alerts_core(actor, site)
    for step in (_alerts_step_projects, _alerts_step_renewal, _alerts_step_invoices):
        data = step(data, actor, site)
    return data
