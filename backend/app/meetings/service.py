"""Meeting workflow: create → upload transcribed chunks → end (Scrib extraction) → decide."""

import json
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.client import AIClient, AIUnavailable
from app.audit import service as audit
from app.core.authz import Resource
from app.core.config import get_settings
from app.core.errors import AppError, Conflict, NotFound
from app.crypto.at_rest import Sealer
from app.meetings import scrib
from app.meetings.models import Meeting, MeetingChunk, MeetingParticipant, MeetingSuggestion
from app.meetings.schemas import (
    ChunkOut,
    MeetingDetail,
    MeetingOut,
    PersonOut,
    SuggestionApprove,
    SuggestionCounts,
    SuggestionOut,
    TranscriptLine,
)
from app.users.models import User

SCRIB_NAME = "Scrib"


class ScribUnavailable(AppError):
    def __init__(self, message: str = "Scrib nu este disponibil acum. Încearcă din nou în câteva momente.") -> None:
        super().__init__(503, "scrib_unavailable", message)


def get_sealer() -> Sealer:
    key = get_settings().scrib_storage_key
    if key is None or not key.get_secret_value():
        raise ScribUnavailable("Modulul de ședințe nu este configurat (lipsește SCRIB_STORAGE_KEY).")
    return Sealer.from_b64(key.get_secret_value())


# --- sealing helpers ------------------------------------------------------------------------
def _content_aad(meeting_id: uuid.UUID) -> str:
    return f"meeting:{meeting_id}:content"


def _chunk_aad(meeting_id: uuid.UUID, seq: int) -> str:
    return f"meeting:{meeting_id}:chunk:{seq}"


def _suggestion_aad(suggestion_id: uuid.UUID) -> str:
    return f"meeting-suggestion:{suggestion_id}"


def _seal_json(sealer: Sealer, data: dict[str, Any], aad: str) -> bytes:
    return sealer.seal(json.dumps(data, ensure_ascii=False, default=str).encode("utf-8"), aad)


def _open_json(sealer: Sealer, blob: bytes | None, aad: str) -> dict[str, Any]:
    return json.loads(sealer.open(blob, aad)) if blob else {}


# --- loading --------------------------------------------------------------------------------
async def participant_ids(session: AsyncSession, meeting_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        (
            await session.scalars(
                select(MeetingParticipant.user_id).where(MeetingParticipant.meeting_id == meeting_id)
            )
        ).all()
    )


async def load(session: AsyncSession, meeting_id: uuid.UUID, *, for_update: bool = False) -> Meeting:
    query = select(Meeting).where(Meeting.id == meeting_id)
    if for_update:
        # populate_existing: refresh an instance already loaded in this session with the locked row.
        query = query.with_for_update().execution_options(populate_existing=True)
    meeting = await session.scalar(query)
    if meeting is None:
        raise NotFound("Ședința nu există.")
    return meeting


async def resource(session: AsyncSession, meeting: Meeting) -> Resource:
    return Resource(
        "meeting",
        meeting.id,
        owner_id=meeting.organizer_id,
        attrs={"participant_ids": set(await participant_ids(session, meeting.id))},
    )


async def _people(session: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, PersonOut]:
    if not ids:
        return {}
    users = (await session.scalars(select(User).where(User.id.in_(ids)))).all()
    return {u.id: PersonOut(id=u.id, name=u.name, type=u.type) for u in users}


async def _scrib_id(session: AsyncSession) -> uuid.UUID | None:
    return await session.scalar(
        select(User.id).where(User.type == "agent", User.name == SCRIB_NAME).limit(1)
    )


# --- views ----------------------------------------------------------------------------------
async def to_out(
    session: AsyncSession, sealer: Sealer, meeting: Meeting, viewer: User, *, detail: bool = False
) -> MeetingOut | MeetingDetail:
    pids = await participant_ids(session, meeting.id)
    people = await _people(session, {meeting.organizer_id, *pids})
    counts = SuggestionCounts()
    rows = await session.execute(
        select(MeetingSuggestion.status, func.count())
        .where(MeetingSuggestion.meeting_id == meeting.id)
        .group_by(MeetingSuggestion.status)
    )
    for status, n in rows.all():
        setattr(counts, status, n)
    content = _open_json(sealer, meeting.content_sealed, _content_aad(meeting.id))
    base = dict(
        id=meeting.id,
        title=content.get("title", ""),
        status=meeting.status,
        organizer=people[meeting.organizer_id],
        is_organizer=meeting.organizer_id == viewer.id,
        group_id=meeting.group_id,
        participants=[people[p] for p in pids if p in people],
        chunk_count=meeting.chunk_count,
        recorded_ms=meeting.recorded_ms,
        suggestions=counts,
        ai_from_cache=meeting.ai_from_cache,
        created_at=meeting.created_at,
        ended_at=meeting.ended_at,
    )
    if not detail:
        return MeetingOut(**base)

    chunks = (
        await session.scalars(
            select(MeetingChunk).where(MeetingChunk.meeting_id == meeting.id).order_by(MeetingChunk.seq)
        )
    ).all()
    lines: list[TranscriptLine] = []
    offset = 0
    for c in chunks:
        text = sealer.open(c.transcript_sealed, _chunk_aad(meeting.id, c.seq)).decode("utf-8")
        lines.append(TranscriptLine(seq=c.seq, start_ms=offset, text=text, from_cache=c.from_cache))
        offset += c.duration_ms
    return MeetingDetail(
        **base,
        transcript=lines,
        summary=content.get("summary"),
        decisions=content.get("decisions", []),
    )


async def list_for(session: AsyncSession, sealer: Sealer, user: User) -> list[MeetingOut]:
    query = select(Meeting).order_by(Meeting.created_at.desc()).limit(50)
    if user.role != "manager":
        participant = select(MeetingParticipant.meeting_id).where(MeetingParticipant.user_id == user.id)
        query = query.where(or_(Meeting.organizer_id == user.id, Meeting.id.in_(participant)))
    meetings = (await session.scalars(query)).all()
    return [await to_out(session, sealer, m, user) for m in meetings]  # type: ignore[misc]


# --- commands -------------------------------------------------------------------------------
async def create(
    session: AsyncSession,
    sealer: Sealer,
    organizer: User,
    device_id: uuid.UUID,
    title: str,
    participant_ids_in: list[uuid.UUID],
    group_id: uuid.UUID | None,
) -> Meeting:
    wanted = set(participant_ids_in) - {organizer.id}
    if wanted:
        found = set(
            (
                await session.scalars(select(User.id).where(User.id.in_(wanted), User.status == "active"))
            ).all()
        )
        if found != wanted:
            raise AppError(422, "unknown_participant", "Unul dintre participanți nu există sau nu este activ.")
    meeting = Meeting(
        id=uuid.uuid4(),
        group_id=group_id,
        organizer_id=organizer.id,
        status="recording",
        chunk_count=0,
        recorded_ms=0,
        ai_from_cache=False,
    )
    meeting.content_sealed = _seal_json(sealer, {"title": title.strip()}, _content_aad(meeting.id))
    session.add(meeting)
    await session.flush()
    session.add_all(MeetingParticipant(meeting_id=meeting.id, user_id=uid) for uid in wanted)
    await audit.record(
        session,
        action="meeting.create",
        actor_id=organizer.id,
        device_id=device_id,
        resource_type="meeting",
        resource_id=meeting.id,
        payload={"participants": len(wanted), "group_id": str(group_id) if group_id else None},
    )
    await session.commit()
    return meeting


def _require_recording(meeting: Meeting) -> None:
    if meeting.status != "recording":
        raise Conflict("meeting_ended", "Ședința s-a încheiat; nu se mai pot adăuga înregistrări.")


async def add_chunk(
    session: AsyncSession,
    sealer: Sealer,
    ai: AIClient,
    meeting: Meeting,
    seq: int,
    duration_ms: int,
    audio: bytes,
    mime_type: str,
) -> ChunkOut:
    """Transcribe one audio chunk and store only the (sealed) text. The audio is never written."""
    _require_recording(meeting)
    if seq >= get_settings().meeting_max_chunks:
        raise AppError(422, "too_many_chunks", "Ședința a atins durata maximă.")
    existing = await session.scalar(
        select(MeetingChunk.id).where(MeetingChunk.meeting_id == meeting.id, MeetingChunk.seq == seq)
    )
    if existing is not None:
        raise Conflict("chunk_duplicate", "Fragmentul acesta a fost deja transcris.")

    # The model call happens before taking the row lock, so slow transcriptions do not block.
    try:
        result = await ai.transcribe(audio, mime_type)
    except AIUnavailable:
        raise ScribUnavailable() from None
    text = str(result.data or "").strip()
    del audio  # nothing keeps a reference to the audio past this point

    locked = await load(session, meeting.id, for_update=True)
    _require_recording(locked)
    session.add(
        MeetingChunk(
            meeting_id=locked.id,
            seq=seq,
            duration_ms=duration_ms,
            transcript_sealed=sealer.seal(text.encode("utf-8"), _chunk_aad(locked.id, seq)),
            from_cache=result.from_cache,
        )
    )
    locked.chunk_count += 1
    locked.recorded_ms += duration_ms
    locked.ai_from_cache = locked.ai_from_cache or result.from_cache
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise Conflict("chunk_duplicate", "Fragmentul acesta a fost deja transcris.") from None
    await audit.record(
        session,
        action="agent.scrib.transcribe",
        actor_id=await _scrib_id(session),
        actor_type="agent",
        resource_type="meeting",
        resource_id=locked.id,
        payload={"seq": seq, "duration_ms": duration_ms, "chars": len(text), "from_cache": result.from_cache},
    )
    await session.commit()
    return ChunkOut(
        seq=seq,
        duration_ms=duration_ms,
        chunk_count=locked.chunk_count,
        recorded_ms=locked.recorded_ms,
        text=text,
        from_cache=result.from_cache,
    )


async def _candidates(session: AsyncSession, meeting: Meeting) -> list[scrib.Candidate]:
    pids = set(await participant_ids(session, meeting.id))
    # Stable order: the prompt (and therefore the AI cache key) must not depend on row order.
    query = select(User).where(User.status == "active").order_by(User.name, User.id)
    # Without an explicit participant list, Scrib matches against every active colleague.
    if pids:
        query = query.where(User.id.in_(pids | {meeting.organizer_id}))
    users = (await session.scalars(query)).all()
    return [scrib.Candidate(u.id, u.name) for u in users]


async def end(
    session: AsyncSession, sealer: Sealer, ai: AIClient, meeting_id: uuid.UUID, user: User, device_id: uuid.UUID
) -> Meeting:
    meeting = await load(session, meeting_id, for_update=True)
    _require_recording(meeting)
    if meeting.chunk_count == 0:
        raise Conflict("meeting_empty", "Ședința nu are nicio înregistrare transcrisă.")

    chunks = (
        await session.scalars(select(MeetingChunk).where(MeetingChunk.meeting_id == meeting.id))
    ).all()
    transcript = scrib.build_transcript(
        [
            scrib.ChunkText(
                c.seq, c.duration_ms, sealer.open(c.transcript_sealed, _chunk_aad(meeting.id, c.seq)).decode()
            )
            for c in chunks
        ]
    )
    reference = meeting.created_at.astimezone(UTC).date()
    candidates = await _candidates(session, meeting)

    if transcript.strip():
        try:
            result = await ai.extract(
                scrib.instructions(reference, candidates), transcript, scrib.GeminiExtraction
            )
        except AIUnavailable:
            raise ScribUnavailable() from None
        extraction = scrib.validate_extraction(result.data, transcript, reference, candidates)
        from_cache = result.from_cache
    else:
        extraction, from_cache = scrib.Extraction(summary="Nu s-a vorbit în timpul înregistrării."), False

    content = _open_json(sealer, meeting.content_sealed, _content_aad(meeting.id))
    content.update(transcript=transcript, summary=extraction.summary, decisions=extraction.decisions)
    meeting.content_sealed = _seal_json(sealer, content, _content_aad(meeting.id))
    meeting.status = "ended"
    meeting.ended_at = datetime.now(UTC)
    meeting.ai_from_cache = meeting.ai_from_cache or from_cache

    for position, suggestion in enumerate(extraction.suggestions):
        sid = uuid.uuid4()
        payload = suggestion.model_dump(mode="json", exclude={"assignee_id"})
        session.add(
            MeetingSuggestion(
                id=sid,
                meeting_id=meeting.id,
                position=position,
                payload_sealed=_seal_json(sealer, payload, _suggestion_aad(sid)),
                assignee_id=suggestion.assignee_id,
                status="pending",
            )
        )
    await audit.record(
        session,
        action="meeting.end",
        actor_id=user.id,
        device_id=device_id,
        resource_type="meeting",
        resource_id=meeting.id,
        payload={"chunks": meeting.chunk_count, "recorded_ms": meeting.recorded_ms},
    )
    await audit.record(
        session,
        action="agent.scrib.extract",
        actor_id=await _scrib_id(session),
        actor_type="agent",
        resource_type="meeting",
        resource_id=meeting.id,
        payload={
            "suggestions": len(extraction.suggestions),
            "quotes_verified": sum(s.quote_verified for s in extraction.suggestions),
            "decisions": len(extraction.decisions),
            "from_cache": from_cache,
        },
    )
    await session.commit()
    return meeting


async def suggestions(session: AsyncSession, sealer: Sealer, meeting: Meeting) -> list[SuggestionOut]:
    rows = (
        await session.scalars(
            select(MeetingSuggestion)
            .where(MeetingSuggestion.meeting_id == meeting.id)
            .order_by(MeetingSuggestion.position)
        )
    ).all()
    people = await _people(session, {r.assignee_id for r in rows if r.assignee_id})
    return [_suggestion_out(sealer, r, people) for r in rows]


def _suggestion_out(sealer: Sealer, row: MeetingSuggestion, people: dict[uuid.UUID, PersonOut]) -> SuggestionOut:
    p = _open_json(sealer, row.payload_sealed, _suggestion_aad(row.id))
    return SuggestionOut(
        id=row.id,
        position=row.position,
        status=row.status,
        title=p.get("title", ""),
        description=p.get("description", ""),
        responsible=p.get("responsible"),
        assignee=people.get(row.assignee_id) if row.assignee_id else None,
        deadline=p.get("deadline"),
        minute=p.get("minute"),
        quote=p.get("quote", ""),
        quote_verified=bool(p.get("quote_verified")),
        task_id=row.task_id,
        decided_at=row.decided_at,
    )


async def _load_pending(session: AsyncSession, meeting: Meeting, suggestion_id: uuid.UUID) -> MeetingSuggestion:
    row = await session.scalar(
        select(MeetingSuggestion)
        .where(MeetingSuggestion.id == suggestion_id, MeetingSuggestion.meeting_id == meeting.id)
        .with_for_update()
    )
    if row is None:
        raise NotFound("Sugestia nu există.")
    if row.status != "pending":
        raise Conflict("suggestion_decided", "Sugestia a fost deja aprobată sau respinsă.")
    return row


async def decide(
    session: AsyncSession,
    sealer: Sealer,
    meeting: Meeting,
    suggestion_id: uuid.UUID,
    user: User,
    device_id: uuid.UUID,
    *,
    approve: bool,
    edits: SuggestionApprove | None = None,
) -> SuggestionOut:
    row = await _load_pending(session, meeting, suggestion_id)
    edited: list[str] = []
    if approve and edits is not None:
        payload = _open_json(sealer, row.payload_sealed, _suggestion_aad(row.id))
        for field in ("title", "description", "deadline"):
            value = getattr(edits, field)
            if value is not None:
                payload[field] = value.isoformat() if field == "deadline" else value.strip()
                edited.append(field)
        if edits.deadline is not None and edits.deadline < meeting.created_at.date():
            raise AppError(422, "deadline_past", "Termenul nu poate fi în trecut.")
        if edits.assignee_id is not None:
            assignee = await session.get(User, edits.assignee_id)
            if assignee is None or assignee.status != "active":
                raise AppError(422, "unknown_assignee", "Responsabilul ales nu există sau nu este activ.")
            row.assignee_id = assignee.id
            edited.append("assignee")
        row.payload_sealed = _seal_json(sealer, payload, _suggestion_aad(row.id))
        row.task_id = edits.task_id
    row.status = "approved" if approve else "rejected"
    row.decided_by = user.id
    row.decided_at = datetime.now(UTC)
    await audit.record(
        session,
        action="meeting.suggestion_approved" if approve else "meeting.suggestion_rejected",
        actor_id=user.id,
        device_id=device_id,
        resource_type="meeting_suggestion",
        resource_id=row.id,
        payload={
            "meeting_id": str(meeting.id),
            "edited": edited,
            "task_id": str(row.task_id) if row.task_id else None,
        },
    )
    await session.commit()
    people = await _people(session, {row.assignee_id} if row.assignee_id else set())
    return _suggestion_out(sealer, row, people)
