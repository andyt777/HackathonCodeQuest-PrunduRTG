"""Meetings with Scrib (spec §11): the phone records the meeting in ~30 s chunks, Scrib
transcribes each one as it arrives, and at the end proposes tasks for the organizer to
approve, edit or reject.
"""

import uuid

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.client import AIClient, get_ai
from app.core.config import get_settings
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import AppError
from app.crypto.at_rest import Sealer
from app.meetings import service
from app.meetings.schemas import (
    ChunkOut,
    MeetingCreate,
    MeetingDetail,
    MeetingOut,
    SuggestionApprove,
    SuggestionOut,
)

router = APIRouter(prefix="/meetings", tags=["meetings"])

# What the phone sends: AAC (Android, ADTS) or M4A (iOS); WAV/MP3/OGG/FLAC for uploaded files.
AUDIO_TYPES = {
    "audio/aac": "audio/aac",
    "audio/x-aac": "audio/aac",
    "audio/mp4": "audio/mp4",
    "audio/m4a": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/mpeg": "audio/mp3",
    "audio/mp3": "audio/mp3",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/ogg": "audio/ogg",
    "audio/flac": "audio/flac",
    "audio/webm": "audio/webm",
}


async def _audio_bytes(audio: UploadFile) -> tuple[bytes, str]:
    mime = (audio.content_type or "").split(";")[0].strip().lower()
    if mime not in AUDIO_TYPES:
        raise AppError(415, "audio_type", "Formatul audio nu este acceptat.")
    limit = get_settings().meeting_audio_max_mb * 1024 * 1024
    data = await audio.read(limit + 1)
    await audio.close()
    if len(data) > limit:
        raise AppError(413, "audio_too_large", "Înregistrarea este prea mare.")
    if not data:
        raise AppError(422, "audio_empty", "Înregistrarea este goală.")
    return data, AUDIO_TYPES[mime]


@router.post("", response_model=MeetingOut, status_code=status.HTTP_201_CREATED)
async def create_meeting(
    body: MeetingCreate,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> MeetingOut:
    """Start a meeting (leader or manager). Participants are used to match task owners."""
    await require(session, principal, "meeting.create")
    meeting = await service.create(
        session, sealer, principal.user, principal.device.id, body.title, body.participant_ids, body.group_id
    )
    return await service.to_out(session, sealer, meeting, principal.user)


@router.get("", response_model=list[MeetingOut])
async def list_meetings(
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> list[MeetingOut]:
    """Meetings I organised or took part in (managers: all), newest first."""
    await require(session, principal, "meeting.list")
    return await service.list_for(session, sealer, principal.user)


@router.get("/{meeting_id}", response_model=MeetingDetail)
async def get_meeting(
    meeting_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> MeetingDetail:
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.read", await service.resource(session, meeting))
    return await service.to_out(session, sealer, meeting, principal.user, detail=True)  # type: ignore[return-value]


@router.post("/{meeting_id}/chunks", response_model=ChunkOut, status_code=status.HTTP_201_CREATED)
async def upload_chunk(
    meeting_id: uuid.UUID,
    seq: int = Form(ge=0),
    duration_ms: int = Form(gt=0, le=30 * 60 * 1000),
    audio: UploadFile = File(),
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
    ai: AIClient = Depends(get_ai),
) -> ChunkOut:
    """One ~30 s audio chunk (or a whole recording, as fallback). Transcribed immediately;
    only the encrypted text is kept, the audio is discarded."""
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.record", await service.resource(session, meeting))
    data, mime = await _audio_bytes(audio)
    return await service.add_chunk(session, sealer, ai, meeting, seq, duration_ms, data, mime)


@router.post("/{meeting_id}/end", response_model=MeetingDetail)
async def end_meeting(
    meeting_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
    ai: AIClient = Depends(get_ai),
) -> MeetingDetail:
    """Close the meeting: one Scrib extraction over the full transcript → suggestions."""
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.record", await service.resource(session, meeting))
    meeting = await service.end(session, sealer, ai, meeting_id, principal.user, principal.device.id)
    return await service.to_out(session, sealer, meeting, principal.user, detail=True)  # type: ignore[return-value]


@router.get("/{meeting_id}/suggestions", response_model=list[SuggestionOut])
async def list_suggestions(
    meeting_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> list[SuggestionOut]:
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.read", await service.resource(session, meeting))
    return await service.suggestions(session, sealer, meeting)


@router.post("/{meeting_id}/suggestions/{suggestion_id}/approve", response_model=SuggestionOut)
async def approve_suggestion(
    meeting_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    body: SuggestionApprove | None = None,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> SuggestionOut:
    """Approve (optionally with edits). Only the organizer decides."""
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.decide", await service.resource(session, meeting))
    return await service.decide(
        session, sealer, meeting, suggestion_id, principal.user, principal.device.id, approve=True, edits=body
    )


@router.post("/{meeting_id}/suggestions/{suggestion_id}/reject", response_model=SuggestionOut)
async def reject_suggestion(
    meeting_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
    sealer: Sealer = Depends(service.get_sealer),
) -> SuggestionOut:
    meeting = await service.load(session, meeting_id)
    await require(session, principal, "meeting.decide", await service.resource(session, meeting))
    return await service.decide(
        session, sealer, meeting, suggestion_id, principal.user, principal.device.id, approve=False
    )
