"""Licensed Conners form registration, caregiver responses, and scoring."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from statistics import mean
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import log_action
from app.db import get_db
from app.models import Assessment, ConnersForm, Participant, User
from app.routers.assessments import get_scoped_participant
from app.schemas import AssessmentOut
from app.security import require_admin, require_clinician

router = APIRouter(prefix="/api/v1", tags=["conners"])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Version = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class FormDefinition(BaseModel):
    version: Version
    questions: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=900)]] = Field(min_length=26, max_length=28)
    instructions: str | None = Field(default=None, max_length=1200)
    options: list[Name] = Field(min_length=4, max_length=4)


class Domain(BaseModel):
    name: Name
    items: list[Annotated[int, Field(ge=1, le=28)]] = Field(min_length=1, max_length=28)


class FormRegistration(FormDefinition):
    domains: list[Domain] = Field(min_length=4, max_length=4)
    include_raw_total: bool = False
    reversed_items: list[Annotated[int, Field(ge=1, le=28)]] = Field(default_factory=list, max_length=28)

    @model_validator(mode="after")
    def validate_key(self):
        count = len(self.questions)
        if count not in (26, 28):
            raise ValueError("فرم کانرز باید ۲۶ یا ۲۸ سؤال داشته باشد.")
        if any(index > count for domain in self.domains for index in domain.items) or any(
            index > count for index in self.reversed_items
        ):
            raise ValueError("شمارهٔ سؤال در کلید از تعداد سؤال‌های فرم بیشتر است.")
        if len(set(self.options)) != 4 or len({domain.name for domain in self.domains}) != 4:
            raise ValueError("نام حیطه‌ها و گزینه‌های پاسخ باید یکتا باشند.")
        if any(len(set(domain.items)) != len(domain.items) for domain in self.domains):
            raise ValueError("شمارهٔ سؤال در هر حیطه باید یکتا باشد.")
        if len(set(self.reversed_items)) != len(self.reversed_items):
            raise ValueError("شماره‌های نمره‌گذاری معکوس باید یکتا باشند.")
        return self


class ResponseSubmission(BaseModel):
    version: Version
    caregiver: Literal["father", "mother"]
    answers: list[Annotated[int, Field(strict=True, ge=0, le=3)]] = Field(min_length=26, max_length=28)
    assessment_id: int | None = Field(default=None, gt=0)


@router.post("/conners/forms", response_model=FormDefinition, status_code=201)
def register_form(
    payload: FormRegistration,
    db: Session = Depends(get_db),
    current: User = Depends(require_admin),
):
    db.add(ConnersForm(version=payload.version, definition_json=payload.model_dump_json()))
    try:
        log_action(db, current, "REGISTER_CONNERS_FORM", entity="conners_form", entity_id=payload.version)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "این نسخه قبلاً ثبت شده است. برای تغییر فرم، شمارهٔ نسخهٔ تازه وارد کنید.") from exc
    return payload


@router.get("/conners/forms", response_model=list[FormDefinition])
def list_forms(db: Session = Depends(get_db), current: User = Depends(require_clinician)):
    return [
        FormDefinition.model_validate_json(form.definition_json)
        for form in db.scalars(select(ConnersForm).order_by(ConnersForm.version))
    ]


def score_responses(form: FormRegistration, responses: dict[str, list[int]]) -> dict:
    def item_scores(answers: list[int] | list[float]) -> list[float]:
        return [3 - value if index in form.reversed_items else value for index, value in enumerate(answers, 1)]

    def domains_for(scored: list[float]) -> dict[str, float]:
        return {
            domain.name: round(sum(scored[index - 1] for index in domain.items), 2)
            for domain in form.domains
        }

    averaged = [mean(values) for values in zip(*responses.values(), strict=True)]
    combined_scores = item_scores(averaged)
    caregiver_scores = {role: item_scores(answers) for role, answers in responses.items()}
    result = {
        "instrument": f"conners_parent_{len(form.questions)}",
        "responses": responses,
        "informants": len(responses),
        "mean_answers": averaged,
        "domains": domains_for(combined_scores),
        "caregiver_domains": {role: domains_for(scored) for role, scored in caregiver_scores.items()},
    }
    if form.include_raw_total:
        result["raw_total"] = round(sum(combined_scores), 2)
        result["caregiver_totals"] = {role: round(sum(scored), 2) for role, scored in caregiver_scores.items()}
    return result


@router.post("/participants/{participant_id}/conners", response_model=AssessmentOut)
def submit_conners(
    participant_id: int,
    payload: ResponseSubmission,
    db: Session = Depends(get_db),
    current: User = Depends(require_clinician),
):
    get_scoped_participant(db, participant_id, current)
    # Serialize updates to a round so two caregivers can submit concurrently.
    db.execute(
        update(Participant).where(Participant.id == participant_id).values(id=Participant.id)
    )
    form = db.get(ConnersForm, payload.version)
    if form is None:
        raise HTTPException(404, "نسخهٔ فرم پیدا نشد.")
    definition = FormRegistration.model_validate_json(form.definition_json)
    if len(payload.answers) != len(definition.questions):
        raise HTTPException(422, "همهٔ سؤال‌های نسخهٔ انتخاب‌شده باید پاسخ داده شوند.")
    responses = {}
    if payload.assessment_id is None:
        assessment = Assessment(participant_id=participant_id, kind="CONNERS", version=form.version)
        db.add(assessment)
    else:
        assessment = db.get(Assessment, payload.assessment_id)
        if assessment is None or assessment.participant_id != participant_id or assessment.kind != "CONNERS":
            raise HTTPException(404, "نوبت ارزیابی پیدا نشد.")
        previous = json.loads(assessment.scores_json)
        if assessment.version != form.version or previous.get("instrument") != f"conners_parent_{len(definition.questions)}":
            raise HTTPException(409, "نسخهٔ فرم با این نوبت ارزیابی هم‌خوانی ندارد.")
        responses = previous["responses"]
    if payload.caregiver in responses and responses[payload.caregiver] != payload.answers:
        raise HTTPException(409, "پاسخ این مراقب قبلاً در این نوبت ثبت شده است.")
    responses[payload.caregiver] = payload.answers
    assessment.scores_json = json.dumps(score_responses(definition, responses), ensure_ascii=False)
    assessment.assessed_at = datetime.now(UTC)
    db.flush()
    log_action(db, current, "SUBMIT_CONNERS", entity="assessment", entity_id=assessment.id,
               meta={"caregiver": payload.caregiver, "informants": len(responses)})
    db.commit()
    return AssessmentOut.model_validate(assessment)
