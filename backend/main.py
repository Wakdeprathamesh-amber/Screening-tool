from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from typing import Dict, List, Optional
from pydantic import BaseModel
from enum import Enum
from datetime import datetime
from pathlib import Path
import csv
import io
import json
import os
import re

from dotenv import load_dotenv
from openai import OpenAI
import pdfplumber
import docx


app = FastAPI(
    title="Screening Assistance API",
    description="AI-powered resume screening and candidate ranking",
    version="0.1.0",
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # TODO: tighten in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RoleCreate(BaseModel):
    title: str
    jd_text: str
    must_have_skills: Optional[List[str]] = None
    nice_to_have_skills: Optional[List[str]] = None
    min_experience_years: Optional[float] = None
    max_experience_years: Optional[float] = None
    location: Optional[str] = None
    team_context: Optional[str] = None


class Role(RoleCreate):
    id: int


class CandidateBase(BaseModel):
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    current_title: Optional[str] = None
    current_company: Optional[str] = None
    years_experience: Optional[float] = None
    location: Optional[str] = None
    source: Optional[str] = None


class CandidateStatus(str, Enum):
    UNDER_REVIEW = "under_review"
    SHORTLISTED = "shortlisted"
    REJECTED = "rejected"


class Candidate(CandidateBase):
    id: int
    resume_filename: Optional[str] = None
    resume_text: Optional[str] = None
    applied_on: datetime
    status: CandidateStatus = CandidateStatus.UNDER_REVIEW


class CandidateScore(BaseModel):
    candidate_id: int
    role_id: int
    overall_score: float
    rating_5: float
    ai_tag: str
    skills_score: Optional[float] = None
    experience_score: Optional[float] = None
    domain_score: Optional[float] = None
    soft_skills_score: Optional[float] = None
    summary_points: List[str] = []
    risks: List[str] = []


class BulkCandidateRowError(BaseModel):
    row_number: int
    name: Optional[str] = None
    error: str


class BulkCandidateResponse(BaseModel):
    created: List[Candidate]
    errors: List[BulkCandidateRowError]


# In-memory storage for MVP demo purposes only.
ROLES: List[Role] = []
CANDIDATES: List[Candidate] = []
ROLE_COUNTER = 1
CANDIDATE_COUNTER = 1
# Mapping of role_id -> list of candidate_ids
ROLE_CANDIDATE_IDS: Dict[int, List[int]] = {}

# Load environment variables from backend/.env
BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4.1-mini")
openai_client: Optional[OpenAI] = OpenAI(api_key=OPENAI_API_KEY) if OPENAI_API_KEY else None


def _candidate_name_from_filename(filename: str) -> str:
    base = Path(filename).stem
    cleaned = re.sub(r"[_\-]+", " ", base).strip()
    return cleaned.title() if cleaned else "Unknown Candidate"


def _tokenize_text(value: str) -> List[str]:
    tokens = re.findall(r"[a-zA-Z][a-zA-Z0-9+#.\-]{1,}", value.lower())
    stop_words = {
        "the", "and", "for", "with", "from", "that", "this", "are", "was",
        "have", "has", "you", "your", "our", "their", "will", "into", "via",
        "using", "used", "use", "role", "resume", "candidate", "intern",
    }
    return [t for t in tokens if t not in stop_words]


def _score_candidate_heuristic(
    role: "Role",
    candidate: "Candidate",
    *,
    fallback_reason: Optional[str] = None,
) -> "CandidateScore":
    role_tokens = set(_tokenize_text(f"{role.title} {role.jd_text} {role.team_context or ''}"))
    resume_tokens = _tokenize_text(candidate.resume_text or "")

    overlap = 0
    if role_tokens and resume_tokens:
        resume_set = set(resume_tokens)
        overlap = len(role_tokens.intersection(resume_set))
        overlap_ratio = overlap / max(1, len(role_tokens))
    else:
        overlap_ratio = 0.0

    base = 2.2 + (overlap_ratio * 2.4)
    if candidate.years_experience and candidate.years_experience >= 1:
        base += 0.2
    if candidate.source and candidate.source.lower() in {"referral", "internal"}:
        base += 0.15

    rating_5 = max(1.0, min(5.0, round(base, 1)))
    overall = round(rating_5 * 20.0, 1)

    if rating_5 >= 4.5:
        tag = "must hire"
    elif rating_5 >= 3.5:
        tag = "hire"
    elif rating_5 >= 2.5:
        tag = "okay okay"
    else:
        tag = "no"

    summary_points = [
        f"Fallback scoring based on JD-resume keyword overlap ({overlap} matched terms).",
        "Provide richer role JD and required skills to improve ranking signal.",
    ]
    if fallback_reason:
        summary_points.append(f"AI call failed: {fallback_reason}")

    return CandidateScore(
        candidate_id=candidate.id,
        role_id=role.id,
        overall_score=overall,
        rating_5=rating_5,
        ai_tag=tag,
        skills_score=None,
        experience_score=None,
        domain_score=None,
        soft_skills_score=None,
        summary_points=summary_points,
        risks=[],
    )


def _extract_pdf_text_from_bytes(data: bytes, filename: Optional[str] = None) -> Optional[str]:
    """
    Extract text from a resume file (PDF, DOC, DOCX, or plain text) given as raw bytes.

    Returns None if extraction fails.
    """
    if not data:
        return None

    ext = ""
    if filename and "." in filename:
        ext = filename.rsplit(".", 1)[-1].lower()

    # PDF parsing
    if ext == "pdf":
        try:
            with pdfplumber.open(io.BytesIO(data)) as pdf:
                pages = [page.extract_text() or "" for page in pdf.pages]
            text = "\n".join(pages).strip()
            return text or None
        except Exception:
            # Some files with .pdf extension may not be valid PDFs.
            # Fall through to plain-text decode as a last resort.
            pass

    # DOC / DOCX parsing
    if ext in {"doc", "docx"}:
        try:
            document = docx.Document(io.BytesIO(data))
            text = "\n".join(p.text for p in document.paragraphs).strip()
            return text or None
        except Exception:
            # Fall through to plain-text decode as a last resort.
            pass

    # Fallback: try to decode as UTF-8 text
    try:
        return data.decode("utf-8", errors="ignore").strip() or None
    except Exception:
        return None


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.post("/roles", response_model=Role)
def create_role(payload: RoleCreate):
    global ROLE_COUNTER
    role = Role(id=ROLE_COUNTER, **payload.dict())
    ROLE_COUNTER += 1
    ROLES.append(role)
    ROLE_CANDIDATE_IDS[role.id] = []
    return role


@app.get("/roles", response_model=List[Role])
def list_roles():
    return ROLES


@app.get("/roles/{role_id}/candidates", response_model=List[Candidate])
def list_candidates_for_role(role_id: int):
    """
    Return the raw list of candidates attached to a role.
    """
    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    candidate_ids = ROLE_CANDIDATE_IDS.get(role_id, [])
    id_to_candidate = {c.id: c for c in CANDIDATES}
    return [id_to_candidate[cid] for cid in candidate_ids if cid in id_to_candidate]


@app.post("/roles/{role_id}/candidates", response_model=Candidate)
def add_candidate_to_role(role_id: int, payload: CandidateBase):
    """
    Create a single candidate and attach to the given role.
    """
    global CANDIDATE_COUNTER

    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    candidate = Candidate(
        id=CANDIDATE_COUNTER,
        resume_filename=None,
        resume_text=None,
        applied_on=datetime.utcnow(),
        **payload.dict(),
    )
    CANDIDATE_COUNTER += 1
    CANDIDATES.append(candidate)
    ROLE_CANDIDATE_IDS[role_id].append(candidate.id)
    return candidate


@app.post("/roles/{role_id}/candidates/upload", response_model=Candidate)
async def add_candidate_with_resume_to_role(
    role_id: int,
    name: str = Form(...),
    email: Optional[str] = Form(None),
    phone: Optional[str] = Form(None),
    current_title: Optional[str] = Form(None),
    current_company: Optional[str] = Form(None),
    years_experience: Optional[float] = Form(None),
    location: Optional[str] = Form(None),
    source: Optional[str] = Form(None),
    resume: UploadFile = File(...),
):
    """
    Create a single candidate with an uploaded resume and attach to the role.

    NOTE: For now we only store the resume file name and do not persist the file
    contents or parse text. That will be added when we wire real storage & parsing.
    """
    global CANDIDATE_COUNTER

    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    resume_bytes = await resume.read()
    resume_text = _extract_pdf_text_from_bytes(resume_bytes, resume.filename)

    candidate = Candidate(
        id=CANDIDATE_COUNTER,
        name=name,
        email=email,
        phone=phone,
        current_title=current_title,
        current_company=current_company,
        years_experience=years_experience,
        location=location,
        source=source,
        resume_filename=resume.filename,
        resume_text=resume_text,
        applied_on=datetime.utcnow(),
    )
    CANDIDATE_COUNTER += 1
    CANDIDATES.append(candidate)
    ROLE_CANDIDATE_IDS[role_id].append(candidate.id)
    return candidate


@app.post("/roles/{role_id}/candidates/bulk", response_model=BulkCandidateResponse)
async def bulk_add_candidates_to_role(
    role_id: int,
    csv_file: Optional[UploadFile] = File(
        None, description="Optional CSV with columns like name,email,source,years_experience,resume_filename"
    ),
    resumes: List[UploadFile] = File(
        default_factory=list,
        description="Optional list of resume files; matched by filename to CSV column resume_filename",
    ),
):
    """
    Bulk create candidates for a role using either:
    1) CSV + optional resume files, or
    2) resume files only (candidate names inferred from filenames).

    CSV expectations (header names are case-insensitive):
    - name (required)
    - email (optional)
    - source (optional)
    - years_experience (optional, numeric)
    - resume_filename (optional: used to match an uploaded resume by filename)

    NOTE: This MVP stores resume file *names* and parsed text in memory only.
    """
    global CANDIDATE_COUNTER

    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    if not csv_file and not resumes:
        raise HTTPException(
            status_code=400,
            detail="Upload either a CSV file, resume files, or both.",
        )

    # Map resume filenames to uploaded files for quick lookup.
    resume_map = {f.filename: f for f in resumes}
    parsed_resume_texts: Dict[str, Optional[str]] = {}
    created: List[Candidate] = []
    errors: List[BulkCandidateRowError] = []

    if not csv_file:
        for idx, resume_file in enumerate(resumes, start=1):
            resume_name = resume_file.filename or f"resume_{idx}"
            data = await resume_file.read()
            resume_text = _extract_pdf_text_from_bytes(data, resume_name)
            candidate = Candidate(
                id=CANDIDATE_COUNTER,
                name=_candidate_name_from_filename(resume_name),
                email=None,
                phone=None,
                current_title=None,
                current_company=None,
                years_experience=None,
                location=None,
                source="Resume Upload",
                resume_filename=resume_name,
                resume_text=resume_text,
                applied_on=datetime.utcnow(),
            )
            CANDIDATE_COUNTER += 1
            CANDIDATES.append(candidate)
            ROLE_CANDIDATE_IDS[role_id].append(candidate.id)
            created.append(candidate)

        return BulkCandidateResponse(created=created, errors=errors)

    try:
        raw = await csv_file.read()
        text = raw.decode("utf-8")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to read CSV: {exc}") from exc

    reader = csv.DictReader(text.splitlines())

    # Start row_number at 2 (1 is header)
    for idx, row in enumerate(reader, start=2):
        # Normalise keys to lower-case
        lowered = {k.lower(): v for k, v in row.items()}
        raw_name = (lowered.get("name") or "").strip()
        if not raw_name:
            errors.append(
                BulkCandidateRowError(
                    row_number=idx,
                    name=None,
                    error="Missing required 'name' field; row skipped.",
                )
            )
            continue

        email = (lowered.get("email") or "").strip() or None
        source = (lowered.get("source") or "").strip() or None
        years_raw = (lowered.get("years_experience") or "").strip()
        years_experience: Optional[float] = None
        if years_raw:
            try:
                years_experience = float(years_raw)
            except ValueError:
                errors.append(
                    BulkCandidateRowError(
                        row_number=idx,
                        name=raw_name,
                        error=f"Invalid years_experience '{years_raw}', treated as empty.",
                    )
                )
                years_experience = None

        resume_name = (lowered.get("resume_filename") or "").strip() or None
        resume_file = resume_map.get(resume_name) if resume_name else None
        if resume_name and not resume_file:
            errors.append(
                BulkCandidateRowError(
                    row_number=idx,
                    name=raw_name,
                    error=f"Resume file '{resume_name}' not found in uploaded files; storing filename only.",
                )
            )

        resume_text = None
        if resume_file and resume_name:
            if resume_name in parsed_resume_texts:
                resume_text = parsed_resume_texts[resume_name]
            else:
                data = await resume_file.read()
                resume_text = _extract_pdf_text_from_bytes(data, resume_name)
                parsed_resume_texts[resume_name] = resume_text

        candidate = Candidate(
            id=CANDIDATE_COUNTER,
            name=raw_name,
            email=email,
            phone=None,
            current_title=None,
            current_company=None,
            years_experience=years_experience,
            location=None,
            source=source,
            resume_filename=resume_file.filename if resume_file else resume_name,
            resume_text=resume_text,
            applied_on=datetime.utcnow(),
        )
        CANDIDATE_COUNTER += 1
        CANDIDATES.append(candidate)
        ROLE_CANDIDATE_IDS[role_id].append(candidate.id)
        created.append(candidate)

    return BulkCandidateResponse(created=created, errors=errors)


@app.delete("/roles/{role_id}/candidates/{candidate_id}")
def remove_candidate_from_role(role_id: int, candidate_id: int):
    """
    Remove a candidate from a role (and delete globally for this MVP).
    """
    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    if candidate_id not in ROLE_CANDIDATE_IDS[role_id]:
        raise HTTPException(status_code=404, detail="Candidate not attached to role")

    # Detach from role
    ROLE_CANDIDATE_IDS[role_id] = [
        cid for cid in ROLE_CANDIDATE_IDS[role_id] if cid != candidate_id
    ]

    # Delete candidate globally in this simple in-memory model
    global CANDIDATES
    CANDIDATES = [c for c in CANDIDATES if c.id != candidate_id]

    return {"detail": "Candidate removed"}


class CandidateStatusUpdate(BaseModel):
    status: CandidateStatus


@app.patch("/roles/{role_id}/candidates/{candidate_id}/status", response_model=Candidate)
def update_candidate_status(
    role_id: int,
    candidate_id: int,
    payload: CandidateStatusUpdate,
):
    """
    Update the review status for a candidate on a given role.
    """
    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    if candidate_id not in ROLE_CANDIDATE_IDS[role_id]:
        raise HTTPException(status_code=404, detail="Candidate not attached to role")

    candidate = next((c for c in CANDIDATES if c.id == candidate_id), None)
    if not candidate:
        raise HTTPException(status_code=404, detail="Candidate not found")

    candidate.status = payload.status
    return candidate


@app.get("/roles/{role_id}/ranked-candidates", response_model=List[CandidateScore])
def list_ranked_candidates_for_role(role_id: int):
    """
    Placeholder scoring endpoint.

    Uses OpenAI (if configured) to score each candidate for this role.
    If no OpenAI API key is configured, falls back to deterministic dummy scores.
    """
    if role_id not in ROLE_CANDIDATE_IDS:
        raise HTTPException(status_code=404, detail="Role not found")

    scores: List[CandidateScore] = []

    # Find role
    role = next((r for r in ROLES if r.id == role_id), None)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")

    id_to_candidate = {c.id: c for c in CANDIDATES}
    candidate_ids = ROLE_CANDIDATE_IDS.get(role_id, [])

    for cid in candidate_ids:
        candidate = id_to_candidate.get(cid)
        if not candidate:
            continue
        if openai_client:
            score = _score_candidate_with_openai(role, candidate)
        else:
            score = _score_candidate_dummy(role, candidate)
        scores.append(score)

    return scores


def _score_candidate_dummy(role: Role, candidate: Candidate) -> CandidateScore:
    """
    Deterministic fallback scoring used when OpenAI is not configured.
    """
    return _score_candidate_heuristic(
        role,
        candidate,
        fallback_reason="OPENAI_API_KEY is missing; using local heuristic scorer.",
    )


def _score_candidate_with_openai(role: Role, candidate: Candidate) -> CandidateScore:
    """
    Call OpenAI to evaluate a candidate for a specific role.

    NOTE: For now this uses only structured metadata (name, years_exp, source, etc.)
    and the role JD / context. Resume text integration will come once parsing is wired.
    """
    assert openai_client is not None

    system_prompt = (
        "You are an expert technical recruiter. "
        "Evaluate the candidate against the provided job description and return ONLY valid JSON.\n\n"
        "Scoring rules:\n"
        "- skills_score, experience_score, domain_score, soft_skills_score are each 0-100.\n"
        "- overall_score is a weighted summary (0-100).\n"
        "- rating_5 must be overall_score converted to 1-5 scale.\n"
        '- ai_tag must be one of ["no", "okay okay", "hire", "must hire"].\n'
        "- summary_points should be concise and factual (3-5 bullets).\n"
        "- risks should list concrete hiring concerns (0-3 bullets).\n\n"
        "Output schema:\n"
        "{\n"
        '  "rating_5": number,\n'
        '  "overall_score": number,\n'
        '  "ai_tag": "no" | "okay okay" | "hire" | "must hire",\n'
        '  "skills_score": number,\n'
        '  "experience_score": number,\n'
        '  "domain_score": number,\n'
        '  "soft_skills_score": number,\n'
        '  "summary_points": string[],\n'
        '  "risks": string[]\n'
        "}\n"
    )

    role_text = f"Title: {role.title}\n\nJD:\n{role.jd_text}\n\nTeam context: {role.team_context or ''}".strip()
    resume_excerpt = (candidate.resume_text or "").strip()
    # Basic truncation to keep prompt size manageable
    max_chars = 4000
    if len(resume_excerpt) > max_chars:
        resume_excerpt = resume_excerpt[:max_chars] + "\n...[truncated]..."

    candidate_text = (
        f"Name: {candidate.name}\n"
        f"Email: {candidate.email or ''}\n"
        f"Current title: {candidate.current_title or ''}\n"
        f"Current company: {candidate.current_company or ''}\n"
        f"Years of experience: {candidate.years_experience or ''}\n"
        f"Location: {candidate.location or ''}\n"
        f"Source: {candidate.source or ''}\n"
        f"Resume filename: {candidate.resume_filename or ''}\n"
        f"\nResume text:\n{resume_excerpt}\n"
    )

    try:
        response = openai_client.chat.completions.create(
            model=OPENAI_MODEL,
            messages=[
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": (
                        "Job description:\n"
                        f"{role_text}\n\n"
                        "Candidate profile:\n"
                        f"{candidate_text}\n"
                    ),
                },
            ],
            temperature=0.2,
            response_format={"type": "json_object"},
        )
        content = response.choices[0].message.content or "{}"
        data = json.loads(content)
        def _as_float(value: object, default: float) -> float:
            try:
                return float(value)
            except Exception:
                return default

        overall = max(0.0, min(100.0, _as_float(data.get("overall_score"), 60.0)))
        rating_5 = _as_float(data.get("rating_5"), round(overall / 20.0, 1))
        rating_5 = max(1.0, min(5.0, rating_5))
        tag = str(data.get("ai_tag", "okay okay")).lower()
        if tag not in {"no", "hire", "must hire", "okay okay"}:
            tag = "okay okay"
        skills_score = max(0.0, min(100.0, _as_float(data.get("skills_score"), overall)))
        experience_score = max(0.0, min(100.0, _as_float(data.get("experience_score"), overall)))
        domain_score = max(0.0, min(100.0, _as_float(data.get("domain_score"), overall)))
        soft_skills_score = max(0.0, min(100.0, _as_float(data.get("soft_skills_score"), overall)))
        summary_points = data.get("summary_points") or []
        if not isinstance(summary_points, list):
            summary_points = [str(summary_points)]
        risks = data.get("risks") or []
        if not isinstance(risks, list):
            risks = [str(risks)]
    except Exception as exc:
        # Fallback on API/parsing error with resume/JD-aware heuristic score.
        error_text = str(exc)
        if "invalid_api_key" in error_text or "Incorrect API key" in error_text:
            safe_reason = "OpenAI authentication failed (invalid API key)."
        elif "Connection error" in error_text:
            safe_reason = "OpenAI connection failed (network issue)."
        else:
            safe_reason = "OpenAI scoring failed; using heuristic fallback."
        return _score_candidate_heuristic(
            role,
            candidate,
            fallback_reason=safe_reason,
        )

    return CandidateScore(
        candidate_id=candidate.id,
        role_id=role.id,
        overall_score=overall,
        rating_5=rating_5,
        ai_tag=tag,
        skills_score=skills_score,
        experience_score=experience_score,
        domain_score=domain_score,
        soft_skills_score=soft_skills_score,
        summary_points=[str(p) for p in summary_points],
        risks=[str(r) for r in risks],
    )


@app.get("/")
def root():
    return {"message": "Screening Assistance API is running"}

