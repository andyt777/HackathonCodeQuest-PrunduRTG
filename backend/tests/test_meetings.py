"""Meetings with Scrib: API flow, permissions, encryption at rest, AI fallback."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text, update

from app.ai.client import AIClient, AIResult, AIUnavailable, get_ai
from app.core.db import SessionLocal
from app.main import app
from app.users.models import User
from tests.helpers import make_user

CHUNK_TEXTS = [
    "Mihai, te rog să verifici migrarea bazei de date până vineri.",
    "Redactorul să pregătească notificarea către furnizor până luni.",
]


class FakeAI(AIClient):
    """Deterministic stand-in for Gemini: transcribes by looking up the audio bytes."""

    def __init__(self, *, down: bool = False) -> None:  # noqa: D107 – no real client
        self.down = down
        self.transcribed: list[bytes] = []
        self.extract_calls = 0
        self.extract_payload: dict | None = None

    async def transcribe(self, audio: bytes, mime_type: str, *, language: str = "ro") -> AIResult:
        if self.down:
            raise AIUnavailable
        self.transcribed.append(audio)
        index = int(audio.decode().rsplit("-", 1)[1])
        return AIResult(CHUNK_TEXTS[index], from_cache=False)

    async def extract(self, instructions, text, schema) -> AIResult:
        if self.down:
            raise AIUnavailable
        self.extract_calls += 1
        deadline = (datetime.now(UTC).date() + timedelta(days=3)).isoformat()
        payload = self.extract_payload or {
            "summary": "Ședință scurtă despre migrare și furnizor.",
            "decisions": ["Migrarea se verifică săptămâna aceasta."],
            "tasks": [
                {
                    "title": "Verifică migrarea bazei de date",
                    "description": "Verificare după migrare.",
                    "responsible": "Mihai",
                    "deadline": deadline,
                    "minute": 0,
                    "quote": CHUNK_TEXTS[0],
                },
                {
                    "title": "Pregătește notificarea către furnizor",
                    "description": "Draft de notificare.",
                    "responsible": "Redactorul",
                    "deadline": deadline,
                    "minute": 0,
                    "quote": "Redactorul să pregătească notificarea către furnizor",
                },
                {
                    "title": "Comandă pizza",
                    "description": "",
                    "responsible": None,
                    "deadline": None,
                    "minute": 1,
                    "quote": "hai să comandăm pizza pentru toată lumea",
                },
            ],
        }
        return AIResult(payload, from_cache=True)


@pytest.fixture
def fake_ai():
    ai = FakeAI()
    app.dependency_overrides[get_ai] = lambda: ai
    return ai


async def _rename(user_id: str, name: str) -> None:
    async with SessionLocal() as s:
        await s.execute(update(User).where(User.id == uuid.UUID(user_id)).values(name=name))
        await s.commit()


async def _upload(client, headers, meeting_id, seq, *, payload=None, mime="audio/aac"):
    return await client.post(
        f"/meetings/{meeting_id}/chunks",
        headers=headers,
        data={"seq": str(seq), "duration_ms": "30000"},
        files={"audio": (f"chunk-{seq}.aac", payload or f"audio-{seq}".encode(), mime)},
    )


@pytest.fixture
async def team(client):
    leader = await make_user(client, role="leader")
    mihai = await make_user(client)
    outsider = await make_user(client)
    await _rename(leader["user_id"], "Ana Popescu")
    await _rename(mihai["user_id"], "Mihai Ionescu")
    await _rename(outsider["user_id"], "Ioana Dumitru")
    return {"leader": leader, "mihai": mihai, "outsider": outsider}


async def _meeting(client, team, participants=("mihai",)):
    resp = await client.post(
        "/meetings",
        headers=team["leader"]["headers"],
        json={"title": "Sincron Juridic", "participant_ids": [team[p]["user_id"] for p in participants]},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_full_meeting_flow(client, team, fake_ai):
    meeting = await _meeting(client, team)
    assert meeting["status"] == "recording" and meeting["is_organizer"]
    mid = meeting["id"]

    for seq in (0, 1):
        resp = await _upload(client, team["leader"]["headers"], mid, seq)
        assert resp.status_code == 201, resp.text
        assert resp.json()["text"] == CHUNK_TEXTS[seq]
    assert resp.json()["chunk_count"] == 2 and resp.json()["recorded_ms"] == 60_000

    live = (await client.get(f"/meetings/{mid}", headers=team["leader"]["headers"])).json()
    assert [line["start_ms"] for line in live["transcript"]] == [0, 30_000]

    ended = await client.post(f"/meetings/{mid}/end", headers=team["leader"]["headers"])
    assert ended.status_code == 200, ended.text
    body = ended.json()
    assert body["status"] == "ended" and body["summary"].startswith("Ședință")
    assert body["ai_from_cache"] is True  # surfaced so the UI can show „rezultat din cache”
    assert body["suggestions"] == {"pending": 3, "approved": 0, "rejected": 0}

    sugg = (await client.get(f"/meetings/{mid}/suggestions", headers=team["leader"]["headers"])).json()
    assert sugg[0]["assignee"]["name"] == "Mihai Ionescu" and sugg[0]["quote_verified"] is True
    assert sugg[1]["assignee"] is None  # „Redactorul” is not a participant of this meeting
    assert sugg[2]["quote_verified"] is False  # invented quote → flagged for review

    # The participant can read the meeting and its suggestions…
    assert (await client.get(f"/meetings/{mid}", headers=team["mihai"]["headers"])).status_code == 200
    listed = (await client.get("/meetings", headers=team["mihai"]["headers"])).json()
    assert [m["id"] for m in listed] == [mid]
    # …but only the organizer decides.
    url = f"/meetings/{mid}/suggestions/{sugg[0]['id']}"
    assert (await client.post(f"{url}/approve", headers=team["mihai"]["headers"])).status_code == 403

    task_id = str(uuid.uuid4())
    approved = await client.post(
        f"{url}/approve",
        headers=team["leader"]["headers"],
        json={"title": "Verifică migrarea (editat)", "task_id": task_id},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved" and approved.json()["title"] == "Verifică migrarea (editat)"
    assert approved.json()["task_id"] == task_id

    again = await client.post(f"{url}/reject", headers=team["leader"]["headers"])
    assert again.status_code == 409 and again.json()["error"]["code"] == "suggestion_decided"

    rejected = await client.post(
        f"/meetings/{mid}/suggestions/{sugg[2]['id']}/reject", headers=team["leader"]["headers"]
    )
    assert rejected.json()["status"] == "rejected"

    # Closed meeting: no more audio.
    late = await _upload(client, team["leader"]["headers"], mid, 2)
    assert late.status_code == 409 and late.json()["error"]["code"] == "meeting_ended"


async def test_members_cannot_start_meetings(client, team, fake_ai):
    resp = await client.post("/meetings", headers=team["mihai"]["headers"], json={"title": "x"})
    assert resp.status_code == 403


async def test_outsider_cannot_read_or_record(client, team, fake_ai):
    mid = (await _meeting(client, team))["id"]
    h = team["outsider"]["headers"]
    assert (await client.get(f"/meetings/{mid}", headers=h)).status_code == 403
    assert (await client.get(f"/meetings/{mid}/suggestions", headers=h)).status_code == 403
    assert (await _upload(client, h, mid, 0)).status_code == 403
    assert (await client.post(f"/meetings/{mid}/end", headers=h)).status_code == 403
    assert (await client.get("/meetings", headers=h)).json() == []
    # even a participant cannot record or end someone else's meeting
    assert (await _upload(client, team["mihai"]["headers"], mid, 0)).status_code == 403


async def test_chunk_rules(client, team, fake_ai):
    mid = (await _meeting(client, team))["id"]
    h = team["leader"]["headers"]
    empty = await client.post(f"/meetings/{mid}/end", headers=h)
    assert empty.status_code == 409 and empty.json()["error"]["code"] == "meeting_empty"

    assert (await _upload(client, h, mid, 0)).status_code == 201
    dup = await _upload(client, h, mid, 0)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "chunk_duplicate"
    assert (await _upload(client, h, mid, 1, mime="application/pdf")).status_code == 415
    assert (await _upload(client, h, mid, 1, payload=b"x" * (20 * 1024 * 1024 + 1))).status_code == 413
    assert len(fake_ai.transcribed) == 1  # rejected uploads never reach the AI


async def test_ai_down_returns_503_and_meeting_can_retry(client, team, fake_ai):
    mid = (await _meeting(client, team))["id"]
    h = team["leader"]["headers"]
    fake_ai.down = True
    resp = await _upload(client, h, mid, 0)
    assert resp.status_code == 503 and resp.json()["error"]["code"] == "scrib_unavailable"
    fake_ai.down = False
    assert (await _upload(client, h, mid, 0)).status_code == 201  # same seq retried successfully


async def test_unknown_participant_is_rejected(client, team, fake_ai):
    resp = await client.post(
        "/meetings",
        headers=team["leader"]["headers"],
        json={"title": "x", "participant_ids": [str(uuid.uuid4())]},
    )
    assert resp.status_code == 422


async def test_database_holds_only_ciphertext(client, team, fake_ai, owner_engine):
    mid = (await _meeting(client, team))["id"]
    h = team["leader"]["headers"]
    await _upload(client, h, mid, 0)
    await client.post(f"/meetings/{mid}/end", headers=h)

    async with owner_engine.connect() as conn:
        rows = [
            *(await conn.execute(text("SELECT content_sealed FROM meetings WHERE id = :i"), {"i": mid})).all(),
            *(await conn.execute(text("SELECT transcript_sealed FROM meeting_chunks WHERE meeting_id = :i"), {"i": mid})).all(),
            *(await conn.execute(text("SELECT payload_sealed FROM meeting_suggestions WHERE meeting_id = :i"), {"i": mid})).all(),
        ]
    assert len(rows) >= 4
    for (blob,) in rows:
        raw = bytes(blob)
        for needle in ("Mihai", "migrarea", "Sincron", "furnizor"):
            assert needle.encode() not in raw


async def test_audit_records_meeting_and_agent_events(client, team, fake_ai, owner_engine):
    mid = (await _meeting(client, team))["id"]
    h = team["leader"]["headers"]
    await _upload(client, h, mid, 0)
    await client.post(f"/meetings/{mid}/end", headers=h)
    async with owner_engine.connect() as conn:
        rows = (
            await conn.execute(
                text("SELECT action, actor_type, payload_json::text FROM audit_events WHERE resource_id = :i ORDER BY id"),
                {"i": mid},
            )
        ).all()
    actions = [(r[0], r[1]) for r in rows]
    assert actions == [
        ("meeting.create", "human"),
        ("agent.scrib.transcribe", "agent"),
        ("meeting.end", "human"),
        ("agent.scrib.extract", "agent"),
    ]
    assert all("migrarea" not in r[2] for r in rows)  # no content in audit payloads
