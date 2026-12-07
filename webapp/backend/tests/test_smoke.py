"""Smoke tests for auth/refresh, list envelopes, Quality Gate and reports.

Environment must be configured before importing the application so the test
database is an isolated in-memory SQLite database.
"""

from __future__ import annotations

import json
import os

os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
os.environ["JWT_SECRET"] = "test-only-secret-not-for-production"
os.environ["ADMIN_EMAIL"] = "admin@test.local"
os.environ["ADMIN_PASSWORD"] = "test-password-123"
os.environ["CORS_ORIGINS"] = "http://localhost:5173"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

REPORT_SECTION_KEYS = {
    "identity",
    "quality",
    "eye_tracking",
    "conners",
    "iva2",
    "comparison",
    "model",
    "xai",
    "limitations",
    "conclusion",
}


@pytest.fixture(scope="module")
def client() -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


def _login(client: TestClient) -> dict[str, object]:
    response = client.post(
        "/api/v1/auth/login",
        json={"email": settings.ADMIN_EMAIL, "password": settings.ADMIN_PASSWORD},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _headers(client: TestClient) -> dict[str, str]:
    return {"Authorization": f"Bearer {_login(client)['access_token']}"}


def _participant(client: TestClient, research_id: str) -> int:
    response = client.post(
        "/api/v1/participants",
        headers=_headers(client),
        json={"research_id": research_id, "age": 24, "consent_assent": True},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_login(client: TestClient) -> None:
    body = _login(client)
    assert body["access_token"]
    assert body["token_type"] == "bearer"
    assert body["refresh_token"]
    assert body["user"]["role"] == "admin"
    me = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["role"] == "admin"


def test_refresh_rotates_token(client: TestClient) -> None:
    first = _login(client)
    refresh_token = first["refresh_token"]
    assert isinstance(refresh_token, str)

    response = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["access_token"]
    assert body["token_type"] == "bearer"
    assert body["refresh_token"] and body["refresh_token"] != refresh_token

    # Old token is revoked after rotation.
    replay = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert replay.status_code == 401

    # New access token authenticates normally.
    me = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me.status_code == 200


def test_create_participant(client: TestClient) -> None:
    headers = _headers(client)
    response = client.post(
        "/api/v1/participants",
        headers=headers,
        json={
            "research_id": "P-SMOKE-001",
            "birth_year": 2000,
            "age": 24,
            "sex": "Other",
            "consent_guardian": False,
            "consent_assent": True,
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["research_id"] == "P-SMOKE-001"
    assert "name" not in body  # no identity/PII in participant records


def test_list_envelopes(client: TestClient) -> None:
    headers = _headers(client)
    for path in (
        "/api/v1/sessions",
        "/api/v1/participants",
        "/api/v1/models",
        "/api/v1/clinics",
        "/api/v1/users",
        "/api/v1/audit",
    ):
        response = client.get(path, headers=headers)
        assert response.status_code == 200, (path, response.text)
        body = response.json()
        assert set(("items", "total", "skip", "limit")).issubset(body), path
        assert isinstance(body["items"], list), path


def test_config_quality_protocol(client: TestClient) -> None:
    response = client.get("/api/v1/config/quality", headers=_headers(client))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["stimulus_target"] == 9
    assert body["stimulus_duration_sec"] == 10


def test_invalid_quality_has_no_features_and_no_risk(client: TestClient) -> None:
    headers = _headers(client)
    participant = client.get("/api/v1/participants", headers=headers).json()["items"][0]

    created = client.post(
        "/api/v1/sessions",
        headers=headers,
        json={
            "participant_id": participant["id"],
            "label": "UNKNOWN",
            "stimulus_set": "default-10",
            "screen_width": 1920,
            "screen_height": 1080,
            "calibration": {"coef": [[0.0]], "mean_error_px": 10.0, "points": []},
            "idempotency_key": "smoke-session-invalid-1",
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]

    samples = client.post(
        f"/api/v1/sessions/{session_id}/samples",
        headers=headers,
        json={
            "stimulus": "1.jpg",
            "samples": [
                {
                    "timestamp": index * 0.1,
                    "gaze_x": 100.0,
                    "gaze_y": 100.0,
                    "gaze_valid": False,
                    "brightness": 128.0,
                }
                for index in range(20)
            ],
        },
    )
    assert samples.status_code == 200, samples.text
    assert samples.json()["accepted"] == 20

    completed = client.post(
        f"/api/v1/sessions/{session_id}/complete",
        headers=headers,
        json={},
    )
    assert completed.status_code == 200, completed.text
    body = completed.json()
    assert body["status"] == "INVALID"
    assert body["features"] is None
    assert body["risk"] is None
    assert isinstance(body["quality"]["reasons"], list)
    assert "LOW_VALID_GAZE_RATIO" in body["quality"]["reasons"]
    assert "Not Calculated" in body["message"]

    detail = client.get(f"/api/v1/sessions/{session_id}", headers=headers)
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["risk"] is None
    assert detail_body["features"] is None
    assert detail_body["quality"]["status"] == "INVALID"
    assert isinstance(detail_body["quality"]["reasons"], list)

    report = client.get(f"/api/v1/reports/session/{session_id}", headers=headers)
    assert report.status_code == 200, report.text
    sections = report.json()["sections"]
    assert isinstance(sections, list)
    assert len(sections) == 10
    assert {section["key"] for section in sections} == REPORT_SECTION_KEYS
    assert all(
        set(("key", "title", "content", "status")).issubset(section) for section in sections
    )
    assert all(
        section["status"] in {"OK", "PENDING", "NOT_CALCULATED", "NO_DATA"} for section in sections
    )


def test_off_screen_valid_gaze_is_not_tracking_loss(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-OFFSCREEN")

    created = client.post(
        "/api/v1/sessions",
        headers=headers,
        json={
            "participant_id": participant_id,
            "label": "ADHD",
            "screen_width": 1920,
            "screen_height": 1080,
            "calibration": {"coef": [[0.0]], "mean_error_px": 10.0, "points": []},
            "idempotency_key": "smoke-session-offscreen-1",
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]

    samples = [
        {
            "timestamp": index * 0.1,
            "gaze_x": -50.0 if index % 3 == 0 else 500.0,
            "gaze_y": 500.0,
            "gaze_valid": True,
            "off_screen": index % 3 == 0,
            "brightness": 128.0,
        }
        for index in range(30)
    ]
    response = client.post(
        f"/api/v1/sessions/{session_id}/samples",
        headers=headers,
        json={"stimulus": "1.jpg", "samples": samples},
    )
    assert response.status_code == 200, response.text

    completed = client.post(
        f"/api/v1/sessions/{session_id}/complete",
        headers=headers,
        json={},
    )
    assert completed.status_code == 200, completed.text
    body = completed.json()
    assert body["status"] == "VALID", body
    assert body["quality"]["tracking_loss_ratio"] == 0.0
    assert body["quality"]["off_screen_ratio"] > 0
    assert body["quality"]["reasons"] == []


def test_sync_batch_is_idempotent(client: TestClient) -> None:
    headers = _headers(client)
    batch = {
        "events": [
            {
                "idempotency_key": "smoke-sync-participant-1",
                "type": "CREATE_PARTICIPANT",
                "payload": {"research_id": "P-SMOKE-SYNC"},
            }
        ]
    }
    first = client.post("/api/v1/sync/batch", headers=headers, json=batch)
    assert first.status_code == 200, first.text
    assert first.json()["results"][0]["status"] == "ok"

    second = client.post("/api/v1/sync/batch", headers=headers, json=batch)
    assert second.status_code == 200, second.text
    assert second.json()["results"][0]["status"] == "duplicate"

    status = client.get("/api/v1/sync/status", headers=headers)
    assert status.status_code == 200
    assert status.json()["total_events"] == 1


def test_parent_rating_definition(client: TestClient) -> None:
    response = client.get("/api/v1/rating-scales/parent", headers=_headers(client))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["instrument"] == "SNAP-IV-26"
    assert len(body["items"]) == 26
    assert len(body["likert"]) == 4
    assert [section["key"] for section in body["sections"]] == [
        "inattention", "hyperactivity", "odd"
    ]


def test_parent_rating_autosaves_to_participant(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-PARENT-RATING")
    # 26 answers: zeros for inattention, ones for hyperactivity, twos for ODD.
    answers = [
        {"item_id": item_id, "value": 0 if item_id <= 9 else (1 if item_id <= 18 else 2)}
        for item_id in range(1, 27)
    ]
    created = client.post(
        f"/api/v1/participants/{participant_id}/parent-rating",
        headers=headers,
        json={"answers": answers, "notes": "پاسخ والد"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["participant_id"] == participant_id
    assert body["kind"] == "PARENT_RATING"
    assert body["version"] == "SNAP-IV-26"

    scores = json.loads(body["scores_json"])
    subscales = scores["subscales"]
    assert scores["answered"] == 26
    assert subscales["inattention"]["mean"] == 0.0
    assert subscales["inattention"]["severity_code"] == "normal"
    assert subscales["hyperactivity"]["mean"] == 1.0
    assert subscales["hyperactivity"]["severity_code"] == "borderline"
    assert subscales["odd"]["mean"] == 2.0
    assert subscales["odd"]["severity_code"] == "elevated"
    assert subscales["adhd_total"]["mean"] == 0.5

    listed = client.get(
        f"/api/v1/participants/{participant_id}/assessments", headers=headers
    )
    assert listed.status_code == 200, listed.text
    assert [item["id"] for item in listed.json()["items"]] == [body["id"]]


def test_parent_rating_rejects_incomplete_answers(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-PARENT-RATING-BAD")
    response = client.post(
        f"/api/v1/participants/{participant_id}/parent-rating",
        headers=headers,
        json={"answers": [{"item_id": 1, "value": 0}]},
    )
    assert response.status_code == 422, response.text


def test_cpt_protocol_shape(client: TestClient) -> None:
    response = client.get("/api/v1/cpt/protocol", headers=_headers(client))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["protocol_version"] == "IVA-CPT-1"
    assert body["target_digit"] == 1
    assert body["non_target_digit"] == 2
    assert body["total_trials"] == 40
    assert len(body["trials"]) == 40
    assert sum(1 for t in body["trials"] if t["modality"] == "visual") == 20
    assert sum(1 for t in body["trials"] if t["modality"] == "auditory") == 20
    # Each modality is balanced: 10 targets and 10 non-targets.
    for modality in ("visual", "auditory"):
        block = [t for t in body["trials"] if t["modality"] == modality]
        assert sum(1 for t in block if t["digit"] == 1) == 10
        assert sum(1 for t in block if t["digit"] == 2) == 10


def test_iva_cpt_scores_and_autosaves(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-IVA-CPT")
    protocol_body = client.get("/api/v1/cpt/protocol", headers=headers).json()
    trials = protocol_body["trials"]

    # Perfect visual block, no responses at all in the auditory block.
    results = []
    for trial in trials:
        if trial["modality"] == "visual" and trial["digit"] == 1:
            results.append({"trial_index": trial["index"], "reaction_ms": 500.0, "response_count": 1})
        else:
            results.append({"trial_index": trial["index"], "reaction_ms": None, "response_count": 0})

    created = client.post(
        f"/api/v1/participants/{participant_id}/iva-cpt",
        headers=headers,
        json={"results": results},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["kind"] == "IVA2"
    assert body["version"] == "IVA-CPT-1"
    assert body["participant_id"] == participant_id

    scores = json.loads(body["scores_json"])
    visual = scores["per_modality"]["visual"]
    auditory = scores["per_modality"]["auditory"]
    assert visual["hits"] == 10, visual
    assert visual["misses"] == 0
    assert visual["false_alarms"] == 0
    assert visual["correct_rejections"] == 10
    assert visual["hit_rate"] == 1.0
    assert visual["false_alarm_rate"] == 0.0
    assert visual["mean_hit_rt_ms"] == 500.0
    assert auditory["hits"] == 0
    assert auditory["misses"] == 10
    assert auditory["false_alarms"] == 0
    assert auditory["correct_rejections"] == 10
    assert scores["overall"]["hits"] == 10

    listed = client.get(
        f"/api/v1/participants/{participant_id}/assessments", headers=headers
    )
    assert [item["id"] for item in listed.json()["items"]] == [body["id"]]


def test_iva_cpt_rejects_partial_results(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-IVA-CPT-BAD")
    response = client.post(
        f"/api/v1/participants/{participant_id}/iva-cpt",
        headers=headers,
        json={"results": [{"trial_index": 0, "reaction_ms": 400, "response_count": 1}]},
    )
    assert response.status_code == 422, response.text


def test_model_readiness_gate_and_pending_report(client: TestClient) -> None:
    headers = _headers(client)
    readiness = client.get("/api/v1/models/readiness", headers=headers)
    assert readiness.status_code == 200, readiness.text
    body = readiness.json()
    assert body["required_participants"] == 100
    assert body["labeled_participants"] < 100
    assert body["ready"] is False
    assert "۱۰۰" in body["message"]

    participant_id = _participant(client, "P-SMOKE-MODEL-PENDING")
    created = client.post(
        "/api/v1/sessions",
        headers=headers,
        json={
            "participant_id": participant_id,
            "label": "ADHD",
            "screen_width": 1920,
            "screen_height": 1080,
            "calibration": {"coef": [[0.0]], "mean_error_px": 10.0, "points": []},
            "idempotency_key": "smoke-session-model-pending-1",
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]
    samples = client.post(
        f"/api/v1/sessions/{session_id}/samples",
        headers=headers,
        json={
            "stimulus": "1.jpg",
            "samples": [
                {
                    "timestamp": index * 0.1,
                    "gaze_x": 600.0 + index,
                    "gaze_y": 500.0,
                    "gaze_valid": True,
                    "brightness": 128.0,
                }
                for index in range(30)
            ],
        },
    )
    assert samples.status_code == 200, samples.text
    completed = client.post(
        f"/api/v1/sessions/{session_id}/complete", headers=headers, json={}
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "VALID"
    # Valid quality but no model: no risk, no "insufficient quality" message.
    assert completed.json()["risk"] is None
    assert completed.json()["message"] is None
    assert completed.json()["features"] is not None

    report = client.get(f"/api/v1/reports/session/{session_id}", headers=headers)
    assert report.status_code == 200, report.text
    sections = {section["key"]: section for section in report.json()["sections"]}
    model = sections["model"]
    assert model["status"] == "PENDING", model
    assert "مدل در حال تکمیل" in model["content"]["message"]
    assert model["content"]["features"] is not None
    assert sections["xai"]["status"] == "PENDING"
    assert sections["conclusion"]["status"] == "PENDING"


def test_global_heatmap_averages_all_stimuli(client: TestClient) -> None:
    headers = _headers(client)
    participant_id = _participant(client, "P-SMOKE-GLOBAL-HEATMAP")
    created = client.post(
        "/api/v1/sessions",
        headers=headers,
        json={
            "participant_id": participant_id,
            "label": "ADHD",
            "screen_width": 1920,
            "screen_height": 1080,
            "calibration": {"coef": [[0.0]], "mean_error_px": 10.0, "points": []},
            "idempotency_key": "smoke-session-global-heatmap-1",
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]
    for stimulus, x, y in (("1.jpg", 960.0, 540.0), ("2.jpg", 480.0, 270.0)):
        response = client.post(
            f"/api/v1/sessions/{session_id}/samples",
            headers=headers,
            json={
                "stimulus": stimulus,
                "samples": [
                    {
                        "timestamp": index * 0.1,
                        "gaze_x": x,
                        "gaze_y": y,
                        "gaze_valid": True,
                        "brightness": 128.0,
                    }
                    for index in range(10)
                ],
            },
        )
        assert response.status_code == 200, response.text

    overall = client.get("/api/v1/heatmap/global", headers=headers)
    assert overall.status_code == 200, overall.text
    body = overall.json()
    assert body["grid_width"] == 48
    assert body["grid_height"] == 27
    assert len(body["grid"]) == 27
    assert all(len(row) == 48 for row in body["grid"])
    assert body["point_count"] >= 20
    assert body["session_count"] >= 1
    assert {"1.jpg", "2.jpg"}.issubset(set(body["stimuli"]))
    assert max(value for row in body["grid"] for value in row) == 1.0

    filtered = client.get("/api/v1/heatmap/global", headers=headers, params={"stimulus": "1.jpg"})
    assert filtered.status_code == 200, filtered.text
    filtered_body = filtered.json()
    assert filtered_body["stimuli"] == ["1.jpg"]
    assert filtered_body["point_count"] < body["point_count"]


def test_clinic_scope_applies_to_reports_predictions_and_offline_assessments(client: TestClient) -> None:
    admin = _headers(client)
    clinic = client.post(
        "/api/v1/clinics", headers=admin, json={"code": "SCOPE", "name": "Scope test clinic"}
    )
    assert clinic.status_code == 201, clinic.text
    clinician = client.post(
        "/api/v1/users",
        headers=admin,
        json={
            "email": "scope-clinician@test.local",
            "password": "scope-test-password",
            "name": "Scope clinician",
            "role": "clinician",
            "clinic_id": clinic.json()["id"],
        },
    )
    assert clinician.status_code == 201, clinician.text

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "scope-clinician@test.local", "password": "scope-test-password"},
    )
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    participant = _participant(client, "P-SMOKE-SCOPE")
    created = client.post(
        "/api/v1/sessions",
        headers=admin,
        json={
            "participant_id": participant,
            "screen_width": 1920,
            "screen_height": 1080,
            "idempotency_key": "smoke-scope-session",
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]

    for suffix in ("", ".pdf"):
        assert client.get(f"/api/v1/reports/session/{session_id}{suffix}", headers=headers).status_code == 404
    assert client.post(
        "/api/v1/models/test/predict", headers=headers, json={"session_id": session_id},
    ).status_code == 404

    response = client.post(
        "/api/v1/sync/batch",
        headers=headers,
        json={"events": [{
            "type": "ASSESSMENT_CREATE",
            "idempotency_key": "smoke-scope-assessment",
            "payload": {"participant_id": participant, "kind": "CONNERS", "scores": {"total": 10}},
        }]},
    )
    assert response.status_code == 200, response.text
    assert response.json()["results"][0]["status"] == "error"
    assert client.get("/api/v1/sync/status", headers=headers).json()["total_events"] == 0


def test_sync_normalizes_legacy_sample_times_and_retries_once(client: TestClient) -> None:
    headers = _headers(client)
    participant = _participant(client, "P-SMOKE-TIMING")
    session = client.post(
        "/api/v1/sessions",
        headers=headers,
        json={
            "participant_id": participant,
            "screen_width": 1920,
            "screen_height": 1080,
            "idempotency_key": "smoke-timing-session",
        },
    )
    assert session.status_code == 201, session.text
    session_id = session.json()["id"]
    batch = {"events": [{
        "type": "SESSION_SAMPLES",
        "idempotency_key": "smoke-timing-samples",
        "payload": {
            "session_id": session_id,
            "stimulus": "first",
            "timestamp_unit": "ms",
            "samples": [
                {"timestamp": index * 33, "gaze_valid": index != 5, "gaze_x": 100, "gaze_y": 100, "brightness": 100}
                for index in range(10)
            ],
        },
    }]}
    for expected in ("ok", "duplicate"):
        response = client.post("/api/v1/sync/batch", headers=headers, json=batch)
        assert response.status_code == 200, response.text
        assert response.json()["results"][0]["status"] == expected

    completed = client.post(f"/api/v1/sessions/{session_id}/complete", headers=headers, json={})
    assert completed.status_code == 200, completed.text
    quality = completed.json()["quality"]
    assert quality["status"] == "VALID"
    assert quality["sample_count"] == 10
    assert 0 < quality["max_tracking_gap_s"] < 0.1


def test_conners_caregivers_and_administrative_report(client: TestClient) -> None:
    headers = _headers(client)
    form = {
        "version": "smoke-test-form",
        "questions": [f"Test item {i}" for i in range(1, 29)],
        "options": ["Never", "Rarely", "Often", "Always"],
        "domains": [{"name": f"Domain {i + 1}", "items": list(range(i * 7 + 1, i * 7 + 8))} for i in range(4)],
        "reversed_items": [1],
    }
    assert client.post("/api/v1/conners/forms", headers=headers, json={**form, "questions": form["questions"][:-1]}).status_code == 422
    assert client.post("/api/v1/conners/forms", headers=headers, json=form).status_code == 201
    assert client.post("/api/v1/conners/forms", headers=headers, json=form).status_code == 409
    definitions = client.get("/api/v1/conners/forms", headers=headers).json()
    definition = next(item for item in definitions if item["version"] == form["version"])
    assert len(definition["questions"]) == 28 and "domains" not in definition

    participant_id = _participant(client, "P-SMOKE-CONNERS")
    url = f"/api/v1/participants/{participant_id}/conners"
    father = {"version": form["version"], "caregiver": "father", "answers": [1] * 28}
    response = client.post(url, headers=headers, json=father)
    assert response.status_code == 200, response.text
    assessment_id = response.json()["id"]
    single = json.loads(response.json()["scores_json"])
    assert single["informants"] == 1 and single["domains"]["Domain 1"] == 8
    mother = {**father, "caregiver": "mother", "answers": [2] * 28, "assessment_id": assessment_id}
    assert client.post(url, headers=headers, json=mother).status_code == 200
    assert client.post(url, headers=headers, json={**mother, "answers": [0] * 28}).status_code == 409
    saved = client.get(f"/api/v1/assessments/{assessment_id}", headers=headers)
    combined = json.loads(saved.json()["scores_json"])
    assert combined["informants"] == 2
    assert combined["mean_answers"] == [1.5] * 28
    assert combined["domains"] == {f"Domain {i}": 10.5 for i in range(1, 5)}
    report = client.get("/api/v1/admin/clinical-reports", headers=headers, params={
        "research_id": "P-SMOKE-CONNERS", "kind": "CONNERS", "since": "2000-01-01T00:00:00Z",
    })
    assert report.status_code == 200, report.text
    assert report.json()["total"] == 1 and report.json()["items"][0]["id"] == assessment_id


def test_seeded_conners_26_scores_against_supplied_key(client: TestClient) -> None:
    headers = _headers(client)
    version = "CPRS-R:S-FA-26-WHALAVA"
    forms = client.get("/api/v1/conners/forms", headers=headers).json()
    form = next(item for item in forms if item["version"] == version)
    assert len(form["questions"]) == 26 and len(form["options"]) == 4

    participant_id = _participant(client, "P-SMOKE-WHALAVA-26")
    url = f"/api/v1/participants/{participant_id}/conners"
    father = {"version": version, "caregiver": "father", "answers": [1] * 26}
    assert client.post(url, headers=headers, json={**father, "answers": [1] * 28}).status_code == 422

    response = client.post(url, headers=headers, json=father)
    assert response.status_code == 200, response.text
    data = response.json()
    single = json.loads(data["scores_json"])
    assert single["instrument"] == "conners_parent_26"
    assert list(single["domains"].values()) == [6, 6, 7, 12]
    assert single["raw_total"] == 26

    mother_answers = [1] * 26
    mother_answers[10] = 3  # Item 11 contributes to both Oppositional and ADHD Index.
    response = client.post(url, headers=headers, json={
        "version": version, "caregiver": "mother",
        "assessment_id": data["id"], "answers": mother_answers,
    })
    assert response.status_code == 200, response.text
    combined = json.loads(response.json()["scores_json"])
    assert combined["mean_answers"][10] == 2
    assert list(combined["domains"].values()) == [7, 6, 7, 13]
    assert combined["raw_total"] == 27 and combined["caregiver_totals"] == {"father": 26, "mother": 28}


def test_randomized_cpt_rebuilds_the_served_sequence_and_persists_raw_trials(client: TestClient) -> None:
    headers = _headers(client)
    url = "/api/v1/cpt/protocol?randomized=true"
    first = client.get(url, headers=headers).json()
    second = client.get(url, headers=headers).json()
    assert first["protocol_version"] == "IVA-CPT-2"
    assert first["seed"] != second["seed"]
    assert first["trials"] != second["trials"]
    participant_id = _participant(client, "P-SMOKE-RANDOM-CPT")
    submit_url = f"/api/v1/participants/{participant_id}/iva-cpt"
    results = [
        {"trial_index": trial["index"], "reaction_ms": 275 if trial["digit"] == 1 else None,
         "response_count": int(trial["digit"] == 1)}
        for trial in first["trials"]
    ]
    incomplete = {"protocol_version": "IVA-CPT-2", "results": results}
    assert client.post(submit_url, headers=headers, json=incomplete).status_code == 422
    response = client.post(submit_url, headers=headers, json={**incomplete, "seed": first["seed"]})
    assert response.status_code == 201, response.text
    data = json.loads(response.json()["scores_json"])
    assert data["overall"]["hits"] == 20
    assert data["overall"]["false_alarms"] == 0
    assert [entry["digit"] for entry in data["trial_results"]] == [entry["digit"] for entry in first["trials"]]


def test_mixed_cpt_covers_twelve_minutes_and_compares_sustained_performance(client: TestClient) -> None:
    from collections import Counter

    headers = _headers(client)
    protocol = client.get("/api/v1/cpt/protocol?mixed=true", headers=headers).json()
    assert protocol["protocol_version"] == "IVA-CPT-3"
    assert protocol["total_trials"] == 360
    assert (protocol["stimulus_duration_ms"] + protocol["inter_trial_interval_ms"]) * 360 == 720_000
    for start in range(0, 360, 60):
        combos = Counter((item["modality"], item["digit"]) for item in protocol["trials"][start:start + 60])
        assert len(combos) == 4 and set(combos.values()) == {15}

    participant = _participant(client, "P-SMOKE-MIXED-CPT")
    results = [
        {"trial_index": trial["index"], "reaction_ms": 400 if trial["digit"] == 1 and trial["index"] < 300 else None,
         "response_count": int(trial["digit"] == 1 and trial["index"] < 300)}
        for trial in protocol["trials"]
    ]
    response = client.post(f"/api/v1/participants/{participant}/iva-cpt", headers=headers, json={
        "protocol_version": protocol["protocol_version"], "seed": protocol["seed"], "results": results,
    })
    assert response.status_code == 201, response.text
    data = json.loads(response.json()["scores_json"])
    assert len(data["periods"]) == 6 and len(data["trial_results"]) == 360
    assert data["periods"][0]["overall"]["accuracy"] == 1
    assert data["periods"][-1]["overall"]["accuracy"] == 0.5
    assert data["overall"]["accuracy_change"] == -0.5 and data["overall"]["mean_rt_change_ms"] is None
    assert data["overall"]["mean_hit_rt_ms"] == 400 and data["overall"]["rt_cv"] == 0
