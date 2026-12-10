"""Gabungan router semua domain.

Urutan pendaftaran sama dengan urutan endpoint versi sebelumnya, sehingga pencocokan path
(mis. ``/api/v1/pkwt/check`` sebelum ``/api/v1/pkwt/{employee_id}``) tidak berubah.
"""
from __future__ import annotations

from fastapi import APIRouter

from app.domains.absen_wa.router import router as absen_wa
from app.domains.absensi_ocr.router import router as absensi_ocr
from app.domains.account.router import router as account
from app.domains.approvals.router import router as approvals
from app.domains.audit.router import router as audit
from app.domains.auth.router import router as auth
from app.domains.backup.router import router as backup
from app.domains.bpjs.router import router as bpjs
from app.domains.contracts.router import router as contracts
from app.domains.digest.router import router as digest
from app.domains.documents.router import router as documents
from app.domains.employees.router import router as employees
from app.domains.export_templates.router import router as export_templates
from app.domains.exports.router import router as exports
from app.domains.gateway.router import router as gateway
from app.domains.invoices.router import router as invoices
from app.domains.jobs.router import router as jobs
from app.domains.notifications.router import router as notifications
from app.domains.overview.router import router as overview
from app.domains.pkhl.router import router as pkhl
from app.domains.pkwt.router import router as pkwt
from app.domains.projects.router import router as projects
from app.domains.registration.router import router as registration
from app.domains.reports.router import router as reports
from app.domains.search.router import router as search
from app.domains.system.router import router as system
from app.domains.users.router import router as users

DOMAIN_ROUTERS: list[APIRouter] = [
    auth, account, users, registration, audit, projects, employees, documents, bpjs, pkhl, pkwt, exports,
    overview, approvals, notifications, system, gateway, backup, digest, contracts, invoices, reports, search,
    jobs, export_templates, absensi_ocr, absen_wa,
]

api_router = APIRouter()
for _r in DOMAIN_ROUTERS:
    api_router.include_router(_r)
