"""Unit tests for Scrib's validation of model output (no database, no AI)."""

import uuid
from datetime import date

from app.meetings import scrib

REF = date(2026, 12, 4)  # a Friday
MIHAI = scrib.Candidate(uuid.uuid4(), "Mihai Ionescu")
IOANA = scrib.Candidate(uuid.uuid4(), "Ioana Dumitru")
REDACTOR = scrib.Candidate(uuid.uuid4(), "Redactor")
CANDIDATES = [MIHAI, IOANA, REDACTOR]

TRANSCRIPT = scrib.build_transcript(
    [
        scrib.ChunkText(1, 30_000, "Redactorul să pregătească notificarea către furnizor până luni."),
        scrib.ChunkText(0, 30_000, "Mihai, te rog să verifici migrarea bazei de date până vineri."),
    ]
)


def test_transcript_is_ordered_with_timestamps():
    lines = TRANSCRIPT.splitlines()
    assert lines[0].startswith("[00:00] Mihai")
    assert lines[1].startswith("[00:30] Redactorul")


def test_quote_verification_exact_fuzzy_and_invented():
    assert scrib.verify_quote("te rog să verifici migrarea bazei de date", TRANSCRIPT)
    # diacritics / punctuation differences still match
    assert scrib.verify_quote("Redactorul sa pregateasca notificarea catre furnizor", TRANSCRIPT)
    # one word slightly off: fuzzy >= 0.9
    assert scrib.verify_quote("te rog să verifici migrarea bazelor de date până vineri", TRANSCRIPT)
    assert not scrib.verify_quote("Ioana trimite raportul financiar mâine", TRANSCRIPT)
    assert not scrib.verify_quote("", TRANSCRIPT)


def test_responsible_matching_is_unique_and_deterministic():
    assert scrib.match_responsible("Mihai", CANDIDATES) == MIHAI.id
    assert scrib.match_responsible("Redactorul", CANDIDATES) == REDACTOR.id
    assert scrib.match_responsible("Ioana Dumitru", CANDIDATES) == IOANA.id
    assert scrib.match_responsible("Andrei", CANDIDATES) is None
    assert scrib.match_responsible(None, CANDIDATES) is None
    twin = scrib.Candidate(uuid.uuid4(), "Mihai Popa")
    assert scrib.match_responsible("Mihai", [*CANDIDATES, twin]) is None  # ambiguous → human picks


def test_deadline_validation():
    assert scrib.parse_deadline("2026-12-07", REF) == date(2026, 12, 7)
    assert scrib.parse_deadline("2026-12-01", REF) is None  # in the past
    assert scrib.parse_deadline("2029-01-01", REF) is None  # too far
    assert scrib.parse_deadline("vineri", REF) is None


def test_validate_extraction_end_to_end():
    raw = {
        "summary": "S-au stabilit două sarcini.",
        "decisions": ["Migrarea se face săptămâna aceasta."],
        "tasks": [
            {
                "title": "Verifică migrarea bazei de date",
                "description": "Verificare completă.",
                "responsible": "Mihai",
                "deadline": "2026-12-11",
                "minute": 0,
                "quote": "Mihai, te rog să verifici migrarea bazei de date până vineri.",
            },
            {
                "title": "Sarcină inventată",
                "description": "",
                "responsible": "Necunoscut",
                "deadline": "mâine",
                "minute": -5,
                "quote": "nimeni nu a spus asta vreodată în ședință",
            },
            {"title": "   ", "description": "", "quote": "x"},
        ],
    }
    result = scrib.validate_extraction(raw, TRANSCRIPT, REF, CANDIDATES)
    assert len(result.suggestions) == 2  # empty title dropped
    first, second = result.suggestions
    assert first.assignee_id == MIHAI.id and first.quote_verified and first.deadline == date(2026, 12, 11)
    assert second.assignee_id is None and not second.quote_verified
    assert second.deadline is None and second.minute is None


def test_malformed_model_output_yields_empty_extraction():
    assert scrib.validate_extraction({"oops": 1}, TRANSCRIPT, REF, CANDIDATES).suggestions == []
    assert scrib.validate_extraction("not json", TRANSCRIPT, REF, CANDIDATES).suggestions == []
