"""Administrative index of printable clinical assessments and gaze sessions."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, literal, select, union_all
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Assessment, EyeTrackingSession, Participant, User
from app.security import require_admin

router = APIRouter(prefix="/api/v1", tags=["clinical reports"])


@router.get("/admin/clinical-reports")
def clinical_reports(
    kind: Literal["CONNERS", "IVA2", "EYE_TRACKING"] | None = None,
    research_id: str | None = Query(default=None, max_length=100),
    since: datetime | None = None,
    before: datetime | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
    current: User = Depends(require_admin),
):
    assessments = select(
        Assessment.id.label("id"), Assessment.kind.label("kind"),
        Assessment.participant_id.label("participant_id"),
        func.coalesce(Assessment.assessed_at, Assessment.created_at).label("recorded_at"),
        Assessment.version.label("detail"),
    ).where(Assessment.kind.in_(("CONNERS", "IVA2")))
    sessions = select(
        EyeTrackingSession.id, literal("EYE_TRACKING"), EyeTrackingSession.participant_id,
        EyeTrackingSession.started_at, EyeTrackingSession.status,
    )
    records = union_all(assessments, sessions).subquery()
    query = select(records, Participant.research_id).join(Participant, Participant.id == records.c.participant_id)
    if kind:
        query = query.where(records.c.kind == kind)
    if research_id:
        query = query.where(Participant.research_id.contains(research_id, autoescape=True))
    if since:
        query = query.where(records.c.recorded_at >= since)
    if before:
        query = query.where(records.c.recorded_at < before)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.execute(query.order_by(records.c.recorded_at.desc(), records.c.kind, records.c.id.desc()).offset(skip).limit(limit))
    return {"items": [dict(row) for row in rows.mappings()], "total": total, "skip": skip, "limit": limit}
