"""
AetherLearn — Production Python Flask Backend for Vercel + Neon PostgreSQL + Google Drive + Gemini.
Routes /api/* when deployed on Vercel via vercel.json.
"""

from __future__ import annotations

import datetime as dt
import functools
import hashlib
import io
import json
import os
import re
import secrets
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

import bcrypt
import jwt
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, send_file
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import inspect as sa_inspect, text as sa_text
from google import genai
from google.genai import types as genai_types
from werkzeug.exceptions import HTTPException
from werkzeug.utils import secure_filename

load_dotenv()

app = Flask(__name__)

# Normalize Neon PostgreSQL connection string for SQLAlchemy + psycopg2
raw_db_url = os.getenv("DATABASE_URL", "").strip()
if not raw_db_url:
    raw_db_url = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'aetherlearn_local.db')}"
elif raw_db_url.startswith("postgres://"):
    raw_db_url = raw_db_url.replace("postgres://", "postgresql://", 1)

app.config["SQLALCHEMY_DATABASE_URI"] = raw_db_url
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {"pool_pre_ping": True}
MAX_UPLOAD_BYTES = 500 * 1024 * 1024  # 500 MB single-file upload limit
UPLOAD_CHUNK_BYTES = 3 * 1024 * 1024  # 3 MB chunks (below Vercel 4.5 MB limit & multiple of Drive 256 KB)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES


def _resolve_jwt_secret() -> str:
    explicit = os.getenv("JWT_SECRET", "").strip()
    if explicit:
        return explicit
    # Deterministic fallback across Vercel serverless cold starts if JWT_SECRET is omitted
    seed = "|".join(
        [
            "aetherlearn-vercel-jwt-v1",
            os.getenv("DATABASE_URL", ""),
            os.getenv("ADMIN_USERNAME", ""),
            os.getenv("ADMIN_PASSWORD", ""),
            os.getenv("GOOGLE_CLIENT_SECRET", ""),
        ]
    )
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


JWT_SECRET = _resolve_jwt_secret()
AUTH_COOKIE = "aetherlearn_session"
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"

db = SQLAlchemy(app)
_bootstrapped = False


@app.errorhandler(413)
def handle_file_too_large(_err):
    return jsonify({"error": "File exceeds the 500 MB single-file upload limit."}), 413


@app.errorhandler(404)
def handle_not_found(_err):
    return jsonify({"error": "API endpoint not found."}), 404


@app.errorhandler(500)
def handle_server_error(err):
    orig = getattr(err, "original_exception", None)
    msg = str(orig) if orig else (str(err) if str(err) else "Internal server error.")
    return jsonify({"error": msg}), 500


@app.errorhandler(Exception)
def handle_unexpected_exception(err):
    if isinstance(err, HTTPException):
        orig = getattr(err, "original_exception", None)
        msg = str(orig) if orig else err.description
        return jsonify({"error": msg}), err.code or 500
    return jsonify({"error": str(err) or "Unexpected server error."}), 500


# =============================================================================
# SQLALCHEMY POSTGRESQL MODELS
# =============================================================================

enrollments = db.Table(
    "enrollments",
    db.Column("student_id", db.Integer, db.ForeignKey("users.id"), primary_key=True),
    db.Column("subject_id", db.Integer, db.ForeignKey("subjects.id"), primary_key=True),
)


class User(db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    full_name = db.Column(db.String(120), nullable=False)
    username = db.Column(db.String(80), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(20), nullable=False, default="student")  # tutor | student
    grade_level = db.Column(db.String(40), nullable=False, default="Grade 10")
    xp_points = db.Column(db.Integer, nullable=False, default=0)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    login_count = db.Column(db.Integer, nullable=False, default=0)
    total_study_seconds = db.Column(db.Integer, nullable=False, default=0)
    last_login_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )

    enrolled_subjects = db.relationship("Subject", secondary=enrollments, lazy="select")

    def to_public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "full_name": self.full_name,
            "username": self.username,
            "role": self.role,
            "grade_level": self.grade_level,
            "xp_points": self.xp_points,
            "is_active": self.is_active,
            "login_count": self.login_count,
            "total_study_seconds": self.total_study_seconds,
            "last_login_at": self.last_login_at.isoformat() if self.last_login_at else None,
            "created_at": self.created_at.isoformat(),
            "enrolled_subject_ids": [s.id for s in self.enrolled_subjects],
        }


class Subject(db.Model):
    __tablename__ = "subjects"
    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(120), nullable=False)
    icon_theme = db.Column(db.String(40), nullable=False, default="physics")
    video_theme = db.Column(db.String(40), nullable=False, default="physics")
    color_accent = db.Column(db.String(20), nullable=False, default="#006673")
    description = db.Column(db.Text, nullable=False, default="")
    syllabus_text = db.Column(db.Text, nullable=False, default="")
    teaching_days_json = db.Column(db.JSON, nullable=False, default=list)
    teaching_time = db.Column(db.String(80), nullable=False, default="")


class Chapter(db.Model):
    __tablename__ = "chapters"
    id = db.Column(db.Integer, primary_key=True)
    subject_id = db.Column(db.Integer, db.ForeignKey("subjects.id"), nullable=False)
    chapter_number = db.Column(db.Integer, nullable=False, default=1)
    title = db.Column(db.String(180), nullable=False)
    study_notes_markdown = db.Column(db.Text, nullable=False, default="")
    notes_source_file_json = db.Column(db.JSON, nullable=True, default=None)
    gemini_interactive_html = db.Column(db.Text, nullable=False, default="")
    lab_source_name = db.Column(db.String(255), nullable=True, default=None)
    exam_html = db.Column(db.Text, nullable=False, default="")
    exam_html_title = db.Column(db.String(180), nullable=True, default=None)
    exam_source_name = db.Column(db.String(255), nullable=True, default=None)
    exam_max_marks = db.Column(db.Integer, nullable=False, default=100)
    drive_files_json = db.Column(db.JSON, nullable=False, default=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "subject_id": self.subject_id,
            "chapter_number": self.chapter_number,
            "title": self.title,
            "study_notes_markdown": self.study_notes_markdown,
            "notes_source_file": self.notes_source_file_json,
            "gemini_interactive_html": self.gemini_interactive_html,
            "lab_source_name": self.lab_source_name,
            "exam_html": self.exam_html,
            "exam_html_title": self.exam_html_title,
            "exam_source_name": self.exam_source_name,
            "exam_max_marks": self.exam_max_marks,
            "drive_files_json": self.drive_files_json or [],
        }


class Homework(db.Model):
    __tablename__ = "homework"
    id = db.Column(db.Integer, primary_key=True)
    chapter_id = db.Column(db.Integer, db.ForeignKey("chapters.id"), nullable=False)
    title = db.Column(db.String(180), nullable=False)
    instructions = db.Column(db.Text, nullable=False)
    due_date = db.Column(db.String(30), nullable=False)
    max_marks = db.Column(db.Integer, nullable=False, default=20)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "chapter_id": self.chapter_id,
            "title": self.title,
            "instructions": self.instructions,
            "due_date": self.due_date,
            "max_marks": self.max_marks,
        }


class Submission(db.Model):
    __tablename__ = "submissions"
    id = db.Column(db.Integer, primary_key=True)
    homework_id = db.Column(db.Integer, db.ForeignKey("homework.id"), nullable=False)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    drive_file_id = db.Column(db.String(255), nullable=False)
    file_name = db.Column(db.String(255), nullable=False)
    submitted_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )
    marks_awarded = db.Column(db.Integer, nullable=True)
    tutor_feedback = db.Column(db.Text, nullable=True)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "homework_id": self.homework_id,
            "student_id": self.student_id,
            "drive_file_id": self.drive_file_id,
            "file_name": self.file_name,
            "submitted_at": self.submitted_at.isoformat(),
            "marks_awarded": self.marks_awarded,
            "tutor_feedback": self.tutor_feedback,
        }


class ExamAttempt(db.Model):
    __tablename__ = "exam_attempts"
    id = db.Column(db.Integer, primary_key=True)
    chapter_id = db.Column(db.Integer, db.ForeignKey("chapters.id"), nullable=False)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    score = db.Column(db.Integer, nullable=False)
    total_marks = db.Column(db.Integer, nullable=False)
    difficulty = db.Column(db.String(30), nullable=False, default="Standard")
    source = db.Column(db.String(20), nullable=False, default="ai")
    attempt_key = db.Column(db.String(120), nullable=True, index=True)
    exam_title = db.Column(db.String(180), nullable=True)
    accuracy_pct = db.Column(db.Integer, nullable=True)
    questions_attempted = db.Column(db.Integer, nullable=True)
    xp_awarded = db.Column(db.Integer, nullable=False, default=0)
    conversation_transcript_json = db.Column(db.JSON, nullable=False, default=list)
    completed_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )


class StudySession(db.Model):
    __tablename__ = "study_sessions"
    id = db.Column(db.Integer, primary_key=True)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    login_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )
    last_active_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )
    duration_seconds = db.Column(db.Integer, nullable=False, default=0)
    current_subject_id = db.Column(db.Integer, db.ForeignKey("subjects.id"), nullable=True)


class UploadSession(db.Model):
    """Stateless chunked-upload tracker stored in Postgres so 500 MB uploads work across Vercel instances."""

    __tablename__ = "upload_sessions"
    id = db.Column(db.String(64), primary_key=True)
    tutor_id = db.Column(db.Integer, nullable=False)
    chapter_id = db.Column(db.Integer, nullable=False)
    purpose = db.Column(db.String(20), nullable=False, default="note")  # note | file
    file_name = db.Column(db.String(255), nullable=False)
    mime_type = db.Column(db.String(120), nullable=False, default="application/octet-stream")
    total_size = db.Column(db.BigInteger, nullable=False)
    received_bytes = db.Column(db.BigInteger, nullable=False, default=0)
    drive_upload_uri = db.Column(db.Text, nullable=True)
    drive_file_id = db.Column(db.String(255), nullable=True)
    local_temp_path = db.Column(db.Text, nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: dt.datetime.now(dt.timezone.utc),
    )


# =============================================================================
# GOOGLE DRIVE STREAMING, RESUMABLE 500 MB UPLOAD & RANGE HELPERS
# =============================================================================

LOCAL_TMP_DIR = os.path.join(tempfile.gettempdir(), "aetherlearn_files")


def _ensure_tmp_dir() -> str:
    os.makedirs(LOCAL_TMP_DIR, exist_ok=True)
    return LOCAL_TMP_DIR


def _drive_is_configured() -> bool:
    return all(
        os.getenv(k, "").strip()
        for k in (
            "GOOGLE_CLIENT_ID",
            "GOOGLE_CLIENT_SECRET",
            "GOOGLE_REFRESH_TOKEN",
            "GOOGLE_DRIVE_FOLDER_ID",
        )
    )


_DRIVE_CREDS_CACHE: dict[str, Any] = {"creds": None, "expires_at": 0.0}
_DRIVE_META_CACHE: dict[str, tuple[float, str, str, int | None]] = {}
_FILE_ACCESS_CACHE: dict[tuple[int, str], float] = {}
_DRIVE_HTTP_SESSION: Any = None


def _get_drive_http_session():
    """Reusable keep-alive HTTP session for Google Drive range streaming (avoids per-chunk TLS handshakes)."""
    global _DRIVE_HTTP_SESSION
    if _DRIVE_HTTP_SESSION is not None:
        return _DRIVE_HTTP_SESSION
    try:
        import requests
        from requests.adapters import HTTPAdapter

        sess = requests.Session()
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _DRIVE_HTTP_SESSION = sess
        return sess
    except Exception:
        return None


def _get_drive_access_token(force_refresh: bool = False) -> str:
    """Exchange Google OAuth refresh token for a cached Drive access token via direct HTTPS."""
    now = time.time()
    cached_token = _DRIVE_CREDS_CACHE.get("token")
    if not force_refresh and cached_token and now < float(_DRIVE_CREDS_CACHE.get("expires_at", 0.0)):
        return str(cached_token)

    form = {
        "grant_type": "refresh_token",
        "refresh_token": os.environ["GOOGLE_REFRESH_TOKEN"].strip(),
        "client_id": os.environ["GOOGLE_CLIENT_ID"].strip(),
        "client_secret": os.environ["GOOGLE_CLIENT_SECRET"].strip(),
    }
    sess = _get_drive_http_session()
    if sess is not None:
        resp = sess.post("https://oauth2.googleapis.com/token", data=form, timeout=20)
        if resp.status_code >= 400:
            raise RuntimeError(f"Google OAuth token refresh failed ({resp.status_code}): {resp.text[:200]}")
        payload = resp.json()
    else:
        encoded = urllib.parse.urlencode(form).encode("utf-8")
        req = urllib.request.Request(
            "https://oauth2.googleapis.com/token",
            data=encoded,
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        with urllib.request.urlopen(req, timeout=20) as r:
            payload = json.loads(r.read().decode("utf-8"))

    token = str(payload.get("access_token") or "").strip()
    if not token:
        raise RuntimeError("Google OAuth did not return an access_token.")
    expires_in = float(payload.get("expires_in", 3600))
    ttl = max(60.0, min(expires_in - 300.0, 3000.0))
    _DRIVE_CREDS_CACHE["token"] = token
    _DRIVE_CREDS_CACHE["expires_at"] = now + ttl
    return token


def _drive_json_request(
    method: str,
    url: str,
    token: str,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {token}"}
    body_bytes: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json; charset=UTF-8"
        body_bytes = json.dumps(payload).encode("utf-8")

    sess = _get_drive_http_session()
    if sess is not None:
        resp = sess.request(method, url, headers=headers, data=body_bytes, timeout=30)
        if resp.status_code == 401:
            fresh = _get_drive_access_token(force_refresh=True)
            headers["Authorization"] = f"Bearer {fresh}"
            resp = sess.request(method, url, headers=headers, data=body_bytes, timeout=30)
        if resp.status_code >= 400:
            raise RuntimeError(f"Google Drive API error ({resp.status_code}): {resp.text[:240]}")
        return resp.json() if resp.content else {}

    req = urllib.request.Request(url, data=body_bytes, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read().decode("utf-8", errors="replace").strip()
        return json.loads(raw) if raw else {}


def _find_or_create_folder(token: str, name: str, parent_id: str) -> str:
    safe_name = name.replace("\\", "\\\\").replace("'", "\\'")
    query = (
        f"mimeType='application/vnd.google-apps.folder' and name='{safe_name}' "
        f"and '{parent_id}' in parents and trashed=false"
    )
    list_url = (
        "https://www.googleapis.com/drive/v3/files?"
        + urllib.parse.urlencode({"q": query, "fields": "files(id, name)"})
    )
    resp = _drive_json_request("GET", list_url, token)
    files = resp.get("files", [])
    if files:
        return str(files[0]["id"])
    created = _drive_json_request(
        "POST",
        "https://www.googleapis.com/drive/v3/files?fields=id",
        token,
        payload={
            "name": name,
            "mimeType": "application/vnd.google-apps.folder",
            "parents": [parent_id],
        },
    )
    return str(created["id"])


def _init_drive_resumable_session(
    filename: str,
    mime_type: str,
    total_size: int,
    subject_folder: str,
    chapter_folder: str,
) -> str:
    token = _get_drive_access_token()
    root_id = os.environ["GOOGLE_DRIVE_FOLDER_ID"].strip()
    subj_id = _find_or_create_folder(token, subject_folder, root_id)
    chap_id = _find_or_create_folder(token, chapter_folder, subj_id)

    metadata = json.dumps({"name": secure_filename(filename), "parents": [chap_id]}).encode("utf-8")
    init_req = urllib.request.Request(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType",
        data=metadata,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": mime_type or "application/octet-stream",
            "X-Upload-Content-Length": str(total_size),
        },
    )
    with urllib.request.urlopen(init_req, timeout=30) as resp:
        location = resp.headers.get("Location")
        if not location:
            raise RuntimeError("Google Drive did not return a resumable upload URI.")
        return location


def _put_drive_resumable_chunk(
    upload_uri: str,
    chunk_bytes: bytes,
    start: int,
    total_size: int,
    mime_type: str,
) -> dict[str, Any] | None:
    end = start + len(chunk_bytes) - 1
    req = urllib.request.Request(
        upload_uri,
        data=chunk_bytes,
        method="PUT",
        headers={
            "Content-Type": mime_type or "application/octet-stream",
            "Content-Length": str(len(chunk_bytes)),
            "Content-Range": f"bytes {start}-{end}/{total_size}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read().decode("utf-8", errors="replace").strip()
            return json.loads(body) if body else None
    except urllib.error.HTTPError as err:
        # 308 Resume Incomplete is the normal Google Drive response for intermediate chunks
        if err.code == 308:
            return None
        detail = err.read().decode("utf-8", errors="replace")[:200]
        raise RuntimeError(f"Google Drive chunk upload failed ({err.code}): {detail}") from err


def upload_bytes_to_drive(
    data: bytes,
    filename: str,
    mime_type: str,
    subject_folder: str,
    chapter_folder: str,
) -> dict[str, Any]:
    if not _drive_is_configured():
        _ensure_tmp_dir()
        file_id = f"local_{secrets.token_hex(10)}"
        safe_name = secure_filename(filename) or "file.bin"
        with open(os.path.join(LOCAL_TMP_DIR, f"{file_id}.bin"), "wb") as f:
            f.write(data)
        with open(os.path.join(LOCAL_TMP_DIR, f"{file_id}.meta.json"), "w", encoding="utf-8") as f:
            json.dump({"file_name": safe_name, "mime_type": mime_type}, f)
        return {
            "file_id": file_id,
            "file_name": safe_name,
            "mime_type": mime_type,
            "size_bytes": len(data),
            "uploaded_at": dt.datetime.now(dt.timezone.utc).isoformat(),
            "storage_backend": "local",
        }

    safe_name = secure_filename(filename) or "file.bin"
    resolved_mime = mime_type or "application/octet-stream"

    if len(data) > 4 * 1024 * 1024:
        upload_uri = _init_drive_resumable_session(
            safe_name, resolved_mime, len(data), subject_folder, chapter_folder
        )
        created = _put_drive_resumable_chunk(upload_uri, data, 0, len(data), resolved_mime) or {}
    else:
        token = _get_drive_access_token()
        root_id = os.environ["GOOGLE_DRIVE_FOLDER_ID"].strip()
        subj_id = _find_or_create_folder(token, subject_folder, root_id)
        chap_id = _find_or_create_folder(token, chapter_folder, subj_id)

        boundary = f"aetherlearn_{secrets.token_hex(12)}"
        meta_json = json.dumps({"name": safe_name, "parents": [chap_id]}).encode("utf-8")
        body = (
            f"--{boundary}\r\n"
            f"Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + meta_json + (
            f"\r\n--{boundary}\r\n"
            f"Content-Type: {resolved_mime}\r\n\r\n"
        ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")

        upload_url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType"
        upload_headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/related; boundary={boundary}",
            "Content-Length": str(len(body)),
        }
        sess = _get_drive_http_session()
        if sess is not None:
            resp = sess.post(upload_url, headers=upload_headers, data=body, timeout=55)
            if resp.status_code == 401:
                token = _get_drive_access_token(force_refresh=True)
                upload_headers["Authorization"] = f"Bearer {token}"
                resp = sess.post(upload_url, headers=upload_headers, data=body, timeout=55)
            if resp.status_code >= 400:
                raise RuntimeError(f"Google Drive upload failed ({resp.status_code}): {resp.text[:240]}")
            created = resp.json()
        else:
            req = urllib.request.Request(upload_url, data=body, method="POST", headers=upload_headers)
            with urllib.request.urlopen(req, timeout=55) as r:
                created = json.loads(r.read().decode("utf-8"))

    return {
        "file_id": created["id"],
        "file_name": created.get("name", safe_name),
        "mime_type": created.get("mimeType", resolved_mime),
        "size_bytes": len(data),
        "uploaded_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "storage_backend": "google_drive",
    }


def get_drive_file_meta(file_id: str) -> tuple[str, str, int | None]:
    """Cached Google Drive metadata lookup (avoids extra round-trip on every PDF byte-range chunk)."""
    now = time.time()
    cached = _DRIVE_META_CACHE.get(file_id)
    if cached and now < cached[0]:
        return cached[1], cached[2], cached[3]

    token = _get_drive_access_token()
    meta_url = f"https://www.googleapis.com/drive/v3/files/{urllib.parse.quote(file_id)}?fields=name,mimeType,size"
    meta = _drive_json_request("GET", meta_url, token)

    fname = meta.get("name", file_id)
    mime = meta.get("mimeType", "application/octet-stream")
    total_size = int(meta["size"]) if str(meta.get("size", "")).isdigit() else None
    _DRIVE_META_CACHE[file_id] = (now + 600.0, fname, mime, total_size)
    return fname, mime, total_size


def fetch_drive_file_range(
    file_id: str,
    range_header: str | None,
    require_filename: bool = False,
) -> tuple[bytes, str, str, int, str | None, int | None]:
    """Fetch a byte-ranged slice from Google Drive in ONE HTTP call using keep-alive pooling."""
    now = time.time()
    cached = _DRIVE_META_CACHE.get(file_id)
    fname: str | None = None
    mime: str | None = None
    total_size: int | None = None
    if cached and now < cached[0]:
        fname, mime, total_size = cached[1], cached[2], cached[3]
    elif require_filename:
        fname, mime, total_size = get_drive_file_meta(file_id)

    token = _get_drive_access_token()
    dl_headers = {"Authorization": f"Bearer {token}"}
    if range_header:
        dl_headers["Range"] = range_header

    media_url = f"https://www.googleapis.com/drive/v3/files/{urllib.parse.quote(file_id)}?alt=media"
    sess = _get_drive_http_session()
    if sess is not None:
        resp = sess.get(media_url, headers=dl_headers, timeout=55)
        if resp.status_code == 401:
            token = _get_drive_access_token(force_refresh=True)
            dl_headers["Authorization"] = f"Bearer {token}"
            resp = sess.get(media_url, headers=dl_headers, timeout=55)
        resp.raise_for_status()
        status = resp.status_code
        content_range = resp.headers.get("Content-Range")
        resp_mime = resp.headers.get("Content-Type")
        data = resp.content
    else:
        media_req = urllib.request.Request(media_url, headers=dl_headers)
        with urllib.request.urlopen(media_req, timeout=55) as dresp:
            status = getattr(dresp, "status", 200)
            content_range = dresp.headers.get("Content-Range")
            resp_mime = dresp.headers.get("Content-Type")
            data = dresp.read()

    if content_range and total_size is None:
        m_total = re.search(r"/(\d+)$", content_range)
        if m_total:
            total_size = int(m_total.group(1))
    resolved_mime = (mime or (resp_mime.split(";")[0].strip() if resp_mime else "") or "application/pdf")
    resolved_name = fname or f"{file_id}.pdf"
    if not (cached and now < cached[0]):
        _DRIVE_META_CACHE[file_id] = (now + 600.0, resolved_name, resolved_mime, total_size)
    return data, resolved_name, resolved_mime, status, content_range, total_size


def _parse_byte_range(range_header: str | None, total_size: int) -> tuple[int, int] | None:
    if not range_header or total_size <= 0:
        return None
    m = re.match(r"^bytes=(\d*)-(\d*)$", range_header.strip(), re.I)
    if not m:
        return None
    raw_start, raw_end = m.group(1), m.group(2)
    if raw_start == "" and raw_end == "":
        return None
    if raw_start == "":
        suffix = int(raw_end)
        if suffix <= 0:
            return None
        start = max(0, total_size - suffix)
        end = total_size - 1
    else:
        start = int(raw_start)
        end = total_size - 1 if raw_end == "" else min(total_size - 1, int(raw_end))
    if start < 0 or start > end or start >= total_size:
        return None
    return start, end


# =============================================================================
# AUTH & RBAC HELPERS (PyJWT 2.10+ string-sub compliant & serverless-safe)
# =============================================================================

def _sign_token(user: User, session_id: int | None) -> str:
    payload = {
        "sub": str(user.id),  # Must be a string for PyJWT >= 2.10 RFC 7519 validation
        "uid": user.id,
        "username": user.username,
        "role": user.role,
        "session_id": session_id,
        "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=12),
    }
    encoded = jwt.encode(payload, JWT_SECRET, algorithm="HS256")
    return encoded.decode("utf-8") if isinstance(encoded, bytes) else encoded


def _set_auth_cookie(resp: Response, token: str) -> None:
    is_https = bool(
        request.is_secure
        or request.headers.get("X-Forwarded-Proto", "").lower() == "https"
        or os.getenv("VERCEL")
        or os.getenv("APP_URL", "").startswith("https://")
    )
    resp.set_cookie(
        AUTH_COOKIE,
        token,
        httponly=True,
        secure=is_https,
        samesite="Lax",
        path="/",
        max_age=43200,
    )


def _extract_auth() -> tuple[User | None, dict[str, Any] | None]:
    token = None
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
    elif AUTH_COOKIE in request.cookies:
        token = request.cookies.get(AUTH_COOKIE)
    elif request.path == "/api/track/heartbeat":
        body = request.get_json(force=True, silent=True) or {}
        token = body.get("token")

    if not token:
        return None, None
    try:
        # verify_sub=False also gracefully decodes any older tokens if present
        payload = jwt.decode(
            token,
            JWT_SECRET,
            algorithms=["HS256"],
            options={"verify_sub": False},
        )
        raw_sub = payload.get("sub") if payload.get("sub") is not None else payload.get("uid")
        if raw_sub is None:
            return None, None
        user = db.session.get(User, int(raw_sub))
        if not user or not user.is_active:
            return None, None
        return user, payload
    except Exception:
        return None, None


def require_auth(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        user, payload = _extract_auth()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        return fn(user, payload, *args, **kwargs)

    return wrapper


def require_tutor(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        user, payload = _extract_auth()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if user.role != "tutor":
            return jsonify({"error": "Tutor privileges required"}), 403
        return fn(user, payload, *args, **kwargs)

    return wrapper


def _bootstrap_seed():
    global _bootstrapped
    if _bootstrapped:
        return
    db.create_all()
    # Idempotent column migration for existing PostgreSQL / SQLite deployments
    try:
        existing_cols = {c["name"] for c in sa_inspect(db.engine).get_columns("subjects")}
        dialect = db.engine.dialect.name
        json_type = "JSONB" if dialect == "postgresql" else "TEXT"
        migrations = [
            ("video_theme", "VARCHAR(40) NOT NULL DEFAULT 'physics'"),
            ("syllabus_text", "TEXT NOT NULL DEFAULT ''"),
            ("teaching_days_json", f"{json_type} NOT NULL DEFAULT '[]'"),
            ("teaching_time", "VARCHAR(80) NOT NULL DEFAULT ''"),
        ]
        altered = False
        for col_name, col_def in migrations:
            if col_name not in existing_cols:
                db.session.execute(sa_text(f"ALTER TABLE subjects ADD COLUMN {col_name} {col_def}"))
                altered = True
        if altered:
            db.session.commit()
    except Exception:
        db.session.rollback()
    admin_user = os.getenv("ADMIN_USERNAME", "").strip().lower()
    admin_pass = os.getenv("ADMIN_PASSWORD", "").strip()
    if admin_user and admin_pass:
        existing = User.query.filter_by(role="tutor").first()
        if not existing:
            hashed = bcrypt.hashpw(admin_pass.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
            db.session.add(
                User(
                    full_name="Lead Tutor",
                    username=admin_user,
                    password_hash=hashed,
                    role="tutor",
                    grade_level="Faculty",
                )
            )
            db.session.commit()
        else:
            changed = False
            if existing.username != admin_user:
                existing.username = admin_user
                changed = True
            if not bcrypt.checkpw(admin_pass.encode("utf-8"), existing.password_hash.encode("utf-8")):
                existing.password_hash = bcrypt.hashpw(
                    admin_pass.encode("utf-8"), bcrypt.gensalt()
                ).decode("utf-8")
                changed = True
            if changed:
                db.session.commit()
    _bootstrapped = True


@app.before_request
def _ensure_bootstrapped():
    if request.path.startswith("/api/"):
        _bootstrap_seed()


# =============================================================================
# AUTH ROUTES
# =============================================================================

@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"ok": True, "runtime": "vercel-flask", "drive_configured": _drive_is_configured()})


@app.route("/api/auth/status", methods=["GET"])
def auth_status():
    has_tutor = User.query.filter_by(role="tutor").first() is not None
    return jsonify(
        {
            "needs_admin_setup": not has_tutor,
            "drive_configured": _drive_is_configured(),
        }
    )


@app.route("/api/auth/setup-admin", methods=["POST"])
def setup_admin():
    if User.query.filter_by(role="tutor").first() is not None:
        return jsonify({"error": "Tutor account already initialized."}), 409
    data = request.get_json(silent=True) or {}
    username = str(data.get("username", "")).strip().lower()
    password = str(data.get("password", ""))
    full_name = str(data.get("full_name", "Lead Tutor")).strip() or "Lead Tutor"
    if len(username) < 3 or len(password) < 6:
        return jsonify({"error": "Username (3+ chars) and password (6+ chars) required."}), 400

    hashed = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    tutor = User(
        full_name=full_name,
        username=username,
        password_hash=hashed,
        role="tutor",
        grade_level="Faculty",
        login_count=1,
        last_login_at=dt.datetime.now(dt.timezone.utc),
    )
    db.session.add(tutor)
    db.session.commit()
    token = _sign_token(tutor, None)
    resp = jsonify({"user": tutor.to_public(), "token": token, "session_id": None})
    _set_auth_cookie(resp, token)
    return resp, 201


@app.route("/api/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    username = str(data.get("username", "")).strip().lower()
    password = str(data.get("password", ""))
    user = User.query.filter_by(username=username).first()
    if not user or not bcrypt.checkpw(password.encode("utf-8"), user.password_hash.encode("utf-8")):
        return jsonify({"error": "Invalid username or password."}), 401
    if not user.is_active:
        return jsonify({"error": "Account deactivated by your tutor."}), 403

    now = dt.datetime.now(dt.timezone.utc)
    user.login_count = (user.login_count or 0) + 1
    user.last_login_at = now

    session_id = None
    if user.role == "student":
        first_subj_id = user.enrolled_subjects[0].id if user.enrolled_subjects else None
        study_session = StudySession(
            student_id=user.id,
            login_at=now,
            last_active_at=now,
            duration_seconds=0,
            current_subject_id=first_subj_id,
        )
        db.session.add(study_session)
        db.session.flush()
        session_id = study_session.id

    db.session.commit()
    token = _sign_token(user, session_id)
    resp = jsonify({"user": user.to_public(), "token": token, "session_id": session_id})
    _set_auth_cookie(resp, token)
    return resp


@app.route("/api/logout", methods=["POST"])
def logout():
    resp = jsonify({"ok": True})
    resp.delete_cookie(AUTH_COOKIE, path="/")
    return resp


@app.route("/api/session", methods=["GET"])
def get_session():
    user, payload = _extract_auth()
    if not user or not payload:
        return jsonify({"authenticated": False, "user": None, "session_id": None, "token": None})
    fresh_token = _sign_token(user, payload.get("session_id"))
    resp = jsonify(
        {
            "authenticated": True,
            "user": user.to_public(),
            "session_id": payload.get("session_id"),
            "token": fresh_token,
        }
    )
    _set_auth_cookie(resp, fresh_token)
    return resp


@app.route("/api/me", methods=["GET"])
@require_auth
def me(user: User, payload: dict[str, Any]):
    return jsonify({"user": user.to_public(), "session_id": payload.get("session_id")})


# =============================================================================
# TUTOR ROSTER & SUBJECT / CHAPTER / DRIVE ROUTES
# =============================================================================

@app.route("/api/tutor/students", methods=["GET", "POST"])
@require_tutor
def tutor_students(_tutor: User, _payload: dict[str, Any]):
    if request.method == "GET":
        students = User.query.filter_by(role="student").all()
        out = []
        for s in students:
            attempts = ExamAttempt.query.filter_by(student_id=s.id).all()
            avg_pct = (
                round(
                    sum((a.score / max(1, a.total_marks)) * 100 for a in attempts) / len(attempts)
                )
                if attempts
                else None
            )
            sub_count = Submission.query.filter_by(student_id=s.id).count()
            row = s.to_public()
            row["avg_exam_pct"] = avg_pct
            row["submission_count"] = sub_count
            out.append(row)
        return jsonify({"students": out})

    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    username = str(data.get("username", "")).strip().lower()
    password = str(data.get("password", ""))
    grade_level = str(data.get("grade_level", "Grade 10")).strip()
    subject_ids = data.get("subject_ids", [])

    if not full_name or not username or len(password) < 4:
        return jsonify({"error": "Name, username, and 4+ char password required."}), 400
    if User.query.filter_by(username=username).first():
        return jsonify({"error": f"Username '{username}' already exists."}), 409

    hashed = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    stu = User(
        full_name=full_name,
        username=username,
        password_hash=hashed,
        role="student",
        grade_level=grade_level,
    )
    if isinstance(subject_ids, list) and subject_ids:
        stu.enrolled_subjects = Subject.query.filter(Subject.id.in_(subject_ids)).all()
    db.session.add(stu)
    db.session.commit()
    return jsonify({"student": stu.to_public()}), 201


@app.route("/api/tutor/students/<int:student_id>", methods=["PATCH"])
@require_tutor
def update_student(_tutor: User, _payload: dict[str, Any], student_id: int):
    stu = User.query.filter_by(id=student_id, role="student").first()
    if not stu:
        return jsonify({"error": "Student not found."}), 404
    data = request.get_json(silent=True) or {}
    if isinstance(data.get("is_active"), bool):
        stu.is_active = data["is_active"]
    if isinstance(data.get("grade_level"), str) and data["grade_level"].strip():
        stu.grade_level = data["grade_level"].strip()
    if isinstance(data.get("subject_ids"), list):
        stu.enrolled_subjects = Subject.query.filter(Subject.id.in_(data["subject_ids"])).all()
    db.session.commit()
    return jsonify({"student": stu.to_public()})


@app.route("/api/tutor/students/<int:student_id>/reset-password", methods=["POST"])
@require_tutor
def reset_student_password(_tutor: User, _payload: dict[str, Any], student_id: int):
    stu = User.query.filter_by(id=student_id, role="student").first()
    if not stu:
        return jsonify({"error": "Student not found."}), 404
    new_pw = str((request.get_json(silent=True) or {}).get("new_password", ""))
    if len(new_pw) < 4:
        return jsonify({"error": "Password must be at least 4 characters."}), 400
    stu.password_hash = bcrypt.hashpw(new_pw.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    db.session.commit()
    return jsonify({"ok": True, "message": f"Password updated for {stu.full_name}."})


_WEEKDAY_ORDER = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]
_WEEKDAY_MAP = {
    "sat": "Sat",
    "saturday": "Sat",
    "sun": "Sun",
    "sunday": "Sun",
    "mon": "Mon",
    "monday": "Mon",
    "tue": "Tue",
    "tues": "Tue",
    "tuesday": "Tue",
    "wed": "Wed",
    "wednesday": "Wed",
    "thu": "Thu",
    "thur": "Thu",
    "thurs": "Thu",
    "thursday": "Thu",
    "fri": "Fri",
    "friday": "Fri",
}


def _normalize_video_theme(raw_video: Any, raw_icon: Any = None) -> str:
    for cand in (raw_video, raw_icon):
        val = str(cand or "").strip().lower()
        if val in ("physics", "math", "biology", "bangla"):
            return val
        if val in ("literature", "bangladesh", "heritage"):
            return "bangla"
        if val == "chemistry":
            return "biology"
        if val == "cs":
            return "math"
    return "physics"


def _normalize_teaching_days(raw_days: Any) -> list[str]:
    if not isinstance(raw_days, list):
        return []
    found: set[str] = set()
    for item in raw_days:
        key = _WEEKDAY_MAP.get(str(item or "").strip().lower())
        if key:
            found.add(key)
    return [d for d in _WEEKDAY_ORDER if d in found]


def _serialize_subject(s: Subject, chapter_count: int) -> dict[str, Any]:
    vtheme = _normalize_video_theme(getattr(s, "video_theme", None), s.icon_theme)
    raw_days = getattr(s, "teaching_days_json", None)
    if isinstance(raw_days, str):
        try:
            raw_days = json.loads(raw_days)
        except Exception:
            raw_days = []
    return {
        "id": s.id,
        "title": s.title,
        "icon_theme": s.icon_theme,
        "video_theme": vtheme,
        "color_accent": s.color_accent,
        "description": s.description,
        "syllabus_text": getattr(s, "syllabus_text", "") or "",
        "teaching_days": _normalize_teaching_days(raw_days or []),
        "teaching_time": getattr(s, "teaching_time", "") or "",
        "chapter_count": chapter_count,
    }


@app.route("/api/subjects", methods=["GET"])
@require_auth
def list_subjects(user: User, _payload: dict[str, Any]):
    subjects = Subject.query.all() if user.role == "tutor" else user.enrolled_subjects
    return jsonify(
        {
            "subjects": [
                _serialize_subject(s, Chapter.query.filter_by(subject_id=s.id).count())
                for s in subjects
            ]
        }
    )


@app.route("/api/tutor/subjects", methods=["POST"])
@require_tutor
def create_subject(_tutor: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    title = str(data.get("title", "")).strip()
    if len(title) < 2:
        return jsonify({"error": "Subject title must be at least 2 characters."}), 400
    video_theme = _normalize_video_theme(data.get("video_theme"), data.get("icon_theme"))
    icon_theme = str(data.get("icon_theme", video_theme)).strip()
    if icon_theme not in ("physics", "math", "biology", "bangla", "cs", "chemistry", "literature"):
        icon_theme = video_theme
    color_accent = str(data.get("color_accent", "#006673")).strip()
    if not re.match(r"^#[0-9a-fA-F]{6}$", color_accent):
        color_accent = "#006673"
    description = str(data.get("description", "")).strip()
    syllabus_text = str(data.get("syllabus_text", "")).strip()[:6000]
    teaching_days = _normalize_teaching_days(data.get("teaching_days", []))
    teaching_time = str(data.get("teaching_time", "")).strip()[:80]
    subj = Subject(
        title=title[:120],
        icon_theme=icon_theme,
        video_theme=video_theme,
        color_accent=color_accent,
        description=description[:500] or "Custom tutoring subject curriculum.",
        syllabus_text=syllabus_text,
        teaching_days_json=teaching_days,
        teaching_time=teaching_time,
    )
    db.session.add(subj)
    db.session.commit()
    return jsonify({"subject": _serialize_subject(subj, 0)}), 201


@app.route("/api/tutor/subjects/<int:subject_id>", methods=["PATCH"])
@require_tutor
def update_subject(_tutor: User, _payload: dict[str, Any], subject_id: int):
    subj = db.session.get(Subject, subject_id)
    if not subj:
        return jsonify({"error": "Subject not found."}), 404
    data = request.get_json(silent=True) or {}
    if "title" in data:
        title = str(data.get("title", "")).strip()
        if len(title) < 2:
            return jsonify({"error": "Subject title must be at least 2 characters."}), 400
        subj.title = title[:120]
    if "description" in data:
        subj.description = str(data.get("description", "")).strip()[:500]
    if "video_theme" in data:
        vtheme = _normalize_video_theme(data.get("video_theme"), subj.icon_theme)
        subj.video_theme = vtheme
        subj.icon_theme = vtheme
    elif "icon_theme" in data:
        vtheme = _normalize_video_theme(data.get("icon_theme"))
        subj.video_theme = vtheme
        subj.icon_theme = vtheme
    if "color_accent" in data:
        accent = str(data.get("color_accent", "")).strip()
        if re.match(r"^#[0-9a-fA-F]{6}$", accent):
            subj.color_accent = accent
    if "syllabus_text" in data:
        subj.syllabus_text = str(data.get("syllabus_text", "")).strip()[:6000]
    if "teaching_days" in data:
        subj.teaching_days_json = _normalize_teaching_days(data.get("teaching_days", []))
    if "teaching_time" in data:
        subj.teaching_time = str(data.get("teaching_time", "")).strip()[:80]
    db.session.commit()
    ch_count = Chapter.query.filter_by(subject_id=subj.id).count()
    return jsonify({"subject": _serialize_subject(subj, ch_count)})


@app.route("/api/tutor/subjects/<int:subject_id>", methods=["DELETE"])
@require_tutor
def delete_subject(_tutor: User, _payload: dict[str, Any], subject_id: int):
    subj = db.session.get(Subject, subject_id)
    if not subj:
        return jsonify({"error": "Subject not found."}), 404
    chapter_ids = [c.id for c in Chapter.query.filter_by(subject_id=subject_id).all()]
    if chapter_ids:
        hw_ids = [h.id for h in Homework.query.filter(Homework.chapter_id.in_(chapter_ids)).all()]
        if hw_ids:
            Submission.query.filter(Submission.homework_id.in_(hw_ids)).delete(synchronize_session=False)
            Homework.query.filter(Homework.id.in_(hw_ids)).delete(synchronize_session=False)
        ExamAttempt.query.filter(ExamAttempt.chapter_id.in_(chapter_ids)).delete(synchronize_session=False)
        Chapter.query.filter(Chapter.id.in_(chapter_ids)).delete(synchronize_session=False)
    StudySession.query.filter_by(current_subject_id=subject_id).update({"current_subject_id": None})
    db.session.execute(enrollments.delete().where(enrollments.c.subject_id == subject_id))
    db.session.delete(subj)
    db.session.commit()
    return jsonify({"ok": True})


@app.route("/api/subjects/<int:subject_id>/chapters", methods=["GET"])
@require_auth
def list_chapters(user: User, _payload: dict[str, Any], subject_id: int):
    if user.role == "student" and not any(s.id == subject_id for s in user.enrolled_subjects):
        return jsonify({"error": "Not enrolled in this subject."}), 403
    chapters = (
        Chapter.query.filter_by(subject_id=subject_id).order_by(Chapter.chapter_number.asc()).all()
    )
    return jsonify({"chapters": [c.to_dict() for c in chapters]})


@app.route("/api/tutor/chapters", methods=["POST"])
@require_tutor
def create_chapter(_tutor: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    subject_id = int(data.get("subject_id", 0))
    title = str(data.get("title", "")).strip()
    if not db.session.get(Subject, subject_id) or not title:
        return jsonify({"error": "Valid subject_id and chapter title required."}), 400
    next_num = Chapter.query.filter_by(subject_id=subject_id).count() + 1
    ch = Chapter(
        subject_id=subject_id,
        chapter_number=next_num,
        title=title[:180],
        study_notes_markdown=str(data.get("study_notes_markdown") or ""),
        gemini_interactive_html="",
        exam_html="",
        exam_max_marks=100,
        drive_files_json=[],
    )
    db.session.add(ch)
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>", methods=["PATCH", "DELETE"])
@require_tutor
def update_or_delete_chapter(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    if request.method == "DELETE":
        hw_ids = [h.id for h in Homework.query.filter_by(chapter_id=chapter_id).all()]
        if hw_ids:
            Submission.query.filter(Submission.homework_id.in_(hw_ids)).delete(synchronize_session=False)
            Homework.query.filter(Homework.id.in_(hw_ids)).delete(synchronize_session=False)
        ExamAttempt.query.filter_by(chapter_id=chapter_id).delete(synchronize_session=False)
        db.session.delete(ch)
        db.session.commit()
        return jsonify({"ok": True})

    data = request.get_json(silent=True) or {}
    if isinstance(data.get("title"), str) and data["title"].strip():
        ch.title = data["title"].strip()[:180]
    if isinstance(data.get("study_notes_markdown"), str):
        ch.study_notes_markdown = data["study_notes_markdown"]
    if isinstance(data.get("gemini_interactive_html"), str):
        ch.gemini_interactive_html = data["gemini_interactive_html"]
    if isinstance(data.get("lab_source_name"), str):
        ch.lab_source_name = data["lab_source_name"].strip() or None
    if isinstance(data.get("exam_html"), str):
        ch.exam_html = data["exam_html"]
    if isinstance(data.get("exam_html_title"), str):
        ch.exam_html_title = data["exam_html_title"].strip() or None
    if isinstance(data.get("exam_max_marks"), (int, float)):
        ch.exam_max_marks = max(0, min(1000, int(round(data["exam_max_marks"]))))
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


def _extract_docx_markdown(raw_bytes: bytes) -> str:
    """Extract headings, lists, and paragraphs from a .docx ZIP archive using Python stdlib (no lxml)."""
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines: list[str] = []
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            if "word/document.xml" not in zf.namelist():
                return ""
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
    except Exception:
        return ""

    for para in root.iter(f"{w_ns}p"):
        parts: list[str] = []
        for elem in para.iter():
            if elem.tag == f"{w_ns}t" and elem.text:
                parts.append(elem.text)
            elif elem.tag == f"{w_ns}tab":
                parts.append(" ")
            elif elem.tag in (f"{w_ns}br", f"{w_ns}cr"):
                parts.append("\n")
        text_line = "".join(parts).strip()
        if not text_line:
            continue

        p_pr = para.find(f"{w_ns}pPr")
        style_val = ""
        is_list = False
        if p_pr is not None:
            p_style = p_pr.find(f"{w_ns}pStyle")
            if p_style is not None:
                style_val = (p_style.attrib.get(f"{w_ns}val") or "").lower()
            if p_pr.find(f"{w_ns}numPr") is not None:
                is_list = True

        if "heading1" in style_val or "heading 1" in style_val or style_val == "title":
            lines.append(f"# {text_line}")
        elif "heading2" in style_val or "heading 2" in style_val:
            lines.append(f"## {text_line}")
        elif "heading3" in style_val or "heading 3" in style_val:
            lines.append(f"### {text_line}")
        elif is_list or "list" in style_val:
            lines.append(f"- {text_line}")
        else:
            lines.append(text_line)

    return "\n\n".join(lines)


def _extract_note_markdown(raw_bytes: bytes, filename: str, fallback_title: str) -> str:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        if len(raw_bytes) > 12 * 1024 * 1024:
            return f"# {fallback_title}\n\nPDF uploaded and displayed page-for-page in the view-only reader."
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(p.strip() for p in pages if p.strip())
    elif lower.endswith(".docx"):
        text = _extract_docx_markdown(raw_bytes)
    else:
        text = raw_bytes.decode("utf-8", errors="replace").strip()

    if not text.strip():
        return f"# {fallback_title}\n\nUploaded document attached."
    if not text.lstrip().startswith("#"):
        return f"# {fallback_title}\n\n{text.strip()}"
    return text.strip()


# =============================================================================
# 500 MB STATELESS CHUNKED UPLOAD ROUTES (Vercel + Google Drive Resumable)
# =============================================================================

@app.route("/api/tutor/uploads/init", methods=["POST"])
@require_tutor
def init_chunked_upload(tutor: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    chapter_id = int(data.get("chapter_id") or 0)
    purpose = "file" if data.get("purpose") == "file" else "note"
    file_name = str(data.get("file_name") or "").strip()
    mime_type = str(data.get("mime_type") or "application/octet-stream").strip()
    total_size = int(data.get("total_size") or 0)

    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    if not file_name or total_size <= 0:
        return jsonify({"error": "Valid file_name and total_size are required."}), 400
    if total_size > MAX_UPLOAD_BYTES:
        return jsonify({"error": "File exceeds the 500 MB single-file upload limit."}), 413

    lower = file_name.lower()
    allowed_note = (".pdf", ".docx", ".doc", ".txt", ".md")
    allowed_file = (".pdf", ".docx", ".doc", ".txt", ".md", ".png", ".jpg", ".jpeg", ".webp", ".pptx")
    if not lower.endswith(allowed_note if purpose == "note" else allowed_file):
        return jsonify({"error": "Unsupported file format."}), 400

    upload_id = f"chk_{secrets.token_hex(12)}"
    drive_uri = None
    local_temp_path = None

    if _drive_is_configured():
        subj = db.session.get(Subject, ch.subject_id)
        drive_uri = _init_drive_resumable_session(
            filename=file_name,
            mime_type=mime_type,
            total_size=total_size,
            subject_folder=subj.title if subj else f"Subject_{ch.subject_id}",
            chapter_folder=f"Chapter_{ch.chapter_number}_{ch.title[:30]}",
        )
    else:
        _ensure_tmp_dir()
        local_temp_path = os.path.join(LOCAL_TMP_DIR, f"{upload_id}.part")
        with open(local_temp_path, "wb"):
            pass

    sess = UploadSession(
        id=upload_id,
        tutor_id=tutor.id,
        chapter_id=chapter_id,
        purpose=purpose,
        file_name=secure_filename(file_name) or "document.pdf",
        mime_type=mime_type,
        total_size=total_size,
        received_bytes=0,
        drive_upload_uri=drive_uri,
        local_temp_path=local_temp_path,
    )
    db.session.add(sess)
    db.session.commit()

    return jsonify(
        {
            "upload_id": upload_id,
            "chunk_size": UPLOAD_CHUNK_BYTES,
            "max_bytes": MAX_UPLOAD_BYTES,
        }
    ), 201


@app.route("/api/tutor/uploads/<upload_id>/chunk", methods=["POST"])
@require_tutor
def upload_chunk(tutor: User, _payload: dict[str, Any], upload_id: str):
    sess = db.session.get(UploadSession, upload_id)
    if not sess or sess.tutor_id != tutor.id:
        return jsonify({"error": "Upload session expired or not found."}), 404

    chunk = request.get_data(cache=False)
    if not chunk:
        return jsonify({"error": "Empty upload chunk."}), 400
    if sess.received_bytes + len(chunk) > MAX_UPLOAD_BYTES:
        db.session.delete(sess)
        db.session.commit()
        return jsonify({"error": "File exceeds the 500 MB single-file upload limit."}), 413

    if sess.drive_upload_uri:
        created = _put_drive_resumable_chunk(
            upload_uri=sess.drive_upload_uri,
            chunk_bytes=chunk,
            start=int(sess.received_bytes),
            total_size=int(sess.total_size),
            mime_type=sess.mime_type,
        )
        if created and created.get("id"):
            sess.drive_file_id = created["id"]
    elif sess.local_temp_path:
        _ensure_tmp_dir()
        with open(sess.local_temp_path, "ab") as f:
            f.write(chunk)

    sess.received_bytes += len(chunk)
    db.session.commit()
    return jsonify(
        {
            "ok": True,
            "received_bytes": sess.received_bytes,
            "total_size": sess.total_size,
        }
    )


@app.route("/api/tutor/uploads/<upload_id>/complete", methods=["POST"])
@require_tutor
def complete_chunked_upload(tutor: User, _payload: dict[str, Any], upload_id: str):
    sess = db.session.get(UploadSession, upload_id)
    if not sess or sess.tutor_id != tutor.id:
        return jsonify({"error": "Upload session expired or not found."}), 404

    ch = db.session.get(Chapter, sess.chapter_id)
    if not ch:
        db.session.delete(sess)
        db.session.commit()
        return jsonify({"error": "Chapter not found."}), 404

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    is_pdf = sess.mime_type == "application/pdf" or sess.file_name.lower().endswith(".pdf")

    if sess.drive_upload_uri:
        if not sess.drive_file_id:
            db.session.delete(sess)
            db.session.commit()
            return jsonify({"error": "Google Drive upload did not finish cleanly."}), 500
        meta = {
            "file_id": sess.drive_file_id,
            "file_name": sess.file_name,
            "mime_type": sess.mime_type,
            "size_bytes": int(sess.received_bytes),
            "uploaded_at": now_iso,
            "storage_backend": "google_drive",
        }
        if sess.purpose == "note":
            if is_pdf:
                if not ch.study_notes_markdown.strip():
                    ch.study_notes_markdown = (
                        f"# {ch.title}\n\nPDF document uploaded and displayed page-for-page."
                    )
            else:
                try:
                    raw, _, _, _, _, _ = fetch_drive_file_range(sess.drive_file_id, None)
                    ch.study_notes_markdown = _extract_note_markdown(raw, sess.file_name, ch.title)
                except Exception:
                    ch.study_notes_markdown = f"# {ch.title}\n\nUploaded document attached."
            ch.notes_source_file_json = meta
        else:
            files = list(ch.drive_files_json or [])
            files.append(meta)
            ch.drive_files_json = files
    else:
        file_id = f"local_{secrets.token_hex(10)}"
        _ensure_tmp_dir()
        final_bin = os.path.join(LOCAL_TMP_DIR, f"{file_id}.bin")
        final_meta = os.path.join(LOCAL_TMP_DIR, f"{file_id}.meta.json")
        if sess.local_temp_path and os.path.exists(sess.local_temp_path):
            os.replace(sess.local_temp_path, final_bin)
        with open(final_meta, "w", encoding="utf-8") as mf:
            json.dump({"file_name": sess.file_name, "mime_type": sess.mime_type}, mf)

        meta = {
            "file_id": file_id,
            "file_name": sess.file_name,
            "mime_type": sess.mime_type,
            "size_bytes": int(sess.received_bytes),
            "uploaded_at": now_iso,
            "storage_backend": "local",
        }
        if sess.purpose == "note":
            if not is_pdf and os.path.exists(final_bin):
                with open(final_bin, "rb") as rf:
                    ch.study_notes_markdown = _extract_note_markdown(
                        rf.read(), sess.file_name, ch.title
                    )
            elif not ch.study_notes_markdown.strip():
                ch.study_notes_markdown = (
                    f"# {ch.title}\n\nPDF document uploaded and displayed page-for-page."
                )
            ch.notes_source_file_json = meta
        else:
            files = list(ch.drive_files_json or [])
            files.append(meta)
            ch.drive_files_json = files

    db.session.delete(sess)
    db.session.commit()
    return jsonify({"chapter": ch.to_dict(), "file": meta}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>/upload-note", methods=["POST"])
@require_tutor
def upload_chapter_note(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    uploaded = request.files.get("file")
    if not uploaded:
        return jsonify({"error": "No note document uploaded."}), 400
    raw = uploaded.read()
    fname = secure_filename(uploaded.filename or "study_notes.pdf")
    mime = uploaded.mimetype or "application/octet-stream"
    subj = db.session.get(Subject, ch.subject_id)
    meta = upload_bytes_to_drive(
        raw,
        fname,
        mime,
        subj.title if subj else f"Subject_{ch.subject_id}",
        f"Chapter_{ch.chapter_number}_{ch.title[:30]}",
    )
    ch.study_notes_markdown = _extract_note_markdown(raw, fname, ch.title)
    ch.notes_source_file_json = meta
    db.session.commit()
    return jsonify({"chapter": ch.to_dict(), "file": meta}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>/upload-html", methods=["POST"])
@require_tutor
def upload_chapter_html(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    uploaded = request.files.get("file")
    if not uploaded:
        return jsonify({"error": "No HTML file uploaded."}), 400
    fname = secure_filename(uploaded.filename or "interactive.html")
    if not (fname.lower().endswith(".html") or fname.lower().endswith(".htm")):
        return jsonify({"error": "Please upload a valid .html or .htm file."}), 400
    html_content = uploaded.read().decode("utf-8", errors="replace").strip()
    if len(html_content) < 20:
        return jsonify({"error": "Uploaded HTML file appears to be empty."}), 400

    kind = "exam" if request.form.get("kind") == "exam" else "lab"
    if kind == "exam":
        ch.exam_html = html_content
        ch.exam_source_name = fname
        custom_title = str(
            request.form.get("exam_title") or request.form.get("title") or ""
        ).strip()
        ch.exam_html_title = custom_title or re.sub(r"\.html?$", "", fname, flags=re.I).replace("_", " ")
        raw_max = request.form.get("exam_max_marks") or request.form.get("max_marks")
        if raw_max is not None and str(raw_max).isdigit():
            ch.exam_max_marks = max(0, min(1000, int(raw_max)))
    else:
        ch.gemini_interactive_html = html_content
        ch.lab_source_name = fname

    db.session.commit()
    return jsonify({"chapter": ch.to_dict(), "kind": kind}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>/html/<kind>", methods=["DELETE"])
@require_tutor
def remove_chapter_html(_tutor: User, _payload: dict[str, Any], chapter_id: int, kind: str):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    if kind == "exam":
        ch.exam_html = ""
        ch.exam_html_title = None
        ch.exam_source_name = None
    elif kind == "lab":
        ch.gemini_interactive_html = ""
        ch.lab_source_name = None
    else:
        return jsonify({"error": "Invalid HTML asset kind."}), 400
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


@app.route("/api/tutor/chapters/<int:chapter_id>/files", methods=["POST"])
@require_tutor
def upload_chapter_file(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    uploaded = request.files.get("file")
    if not uploaded:
        return jsonify({"error": "No file attached."}), 400
    subj = db.session.get(Subject, ch.subject_id)
    meta = upload_bytes_to_drive(
        uploaded.read(),
        uploaded.filename or "study_material.pdf",
        uploaded.mimetype or "application/octet-stream",
        subj.title if subj else f"Subject_{ch.subject_id}",
        f"Chapter_{ch.chapter_number}_{ch.title[:30]}",
    )
    files = list(ch.drive_files_json or [])
    files.append(meta)
    ch.drive_files_json = files
    db.session.commit()
    return jsonify({"chapter": ch.to_dict(), "file": meta}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>/files/<file_id>", methods=["DELETE"])
@require_tutor
def delete_chapter_file(_tutor: User, _payload: dict[str, Any], chapter_id: int, file_id: str):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    ch.drive_files_json = [f for f in (ch.drive_files_json or []) if f.get("file_id") != file_id]
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


@app.route("/api/tutor/chapters/<int:chapter_id>/note-file", methods=["DELETE"])
@require_tutor
def remove_chapter_note_file(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    ch.notes_source_file_json = None
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


@app.route("/api/files/<file_id>", methods=["GET", "HEAD"])
@require_auth
def proxy_drive_file(user: User, _payload: dict[str, Any], file_id: str):
    if not re.match(r"^[a-zA-Z0-9_-]{4,128}$", file_id):
        return jsonify({"error": "Invalid file_id"}), 400
    if user.role == "student":
        now = time.time()
        cache_key = (user.id, file_id)
        if now >= _FILE_ACCESS_CACHE.get(cache_key, 0.0):
            enrolled_rows = (
                db.session.query(enrollments.c.subject_id)
                .filter(enrollments.c.student_id == user.id)
                .all()
            )
            enrolled_ids = [row[0] for row in enrolled_rows]
            in_chapter = False
            if enrolled_ids:
                # Lightweight column-only query: avoids loading huge interactive HTML/notes blobs on every PDF range chunk
                chapter_files = (
                    db.session.query(Chapter.notes_source_file_json, Chapter.drive_files_json)
                    .filter(Chapter.subject_id.in_(enrolled_ids))
                    .all()
                )
                in_chapter = any(
                    (notes_file or {}).get("file_id") == file_id
                    or any(f.get("file_id") == file_id for f in (drive_files or []))
                    for notes_file, drive_files in chapter_files
                )
            in_sub = False
            if not in_chapter:
                in_sub = (
                    db.session.query(Submission.id)
                    .filter_by(student_id=user.id, drive_file_id=file_id)
                    .first()
                    is not None
                )
            if not in_chapter and not in_sub:
                return jsonify({"error": "You do not have access to this file."}), 403
            _FILE_ACCESS_CACHE[cache_key] = now + 300.0

    allow_download = user.role == "tutor" and request.args.get("download") == "1"
    disposition = "attachment" if allow_download else "inline"
    range_header = request.headers.get("Range")
    cache_header = "private, max-age=300" if not allow_download else "no-store, private"

    # Local fallback file check
    local_bin = os.path.join(LOCAL_TMP_DIR, f"{file_id}.bin")
    local_meta = os.path.join(LOCAL_TMP_DIR, f"{file_id}.meta.json")
    if os.path.exists(local_bin):
        meta = {"file_name": file_id, "mime_type": "application/octet-stream"}
        if os.path.exists(local_meta):
            with open(local_meta, "r", encoding="utf-8") as mf:
                meta = json.load(mf)
        fname = meta.get("file_name", file_id).replace('"', "")
        mime = meta.get("mime_type", "application/octet-stream")
        total = os.path.getsize(local_bin)

        if request.method == "HEAD":
            resp = Response(b"", status=200, mimetype=mime)
            resp.headers["Content-Length"] = str(total)
        elif range_header:
            parsed = _parse_byte_range(range_header, total)
            if not parsed:
                return Response(status=416, headers={"Content-Range": f"bytes */{total}"})
            start, end = parsed
            with open(local_bin, "rb") as bf:
                bf.seek(start)
                chunk = bf.read(end - start + 1)
            resp = Response(chunk, status=206, mimetype=mime)
            resp.headers["Content-Range"] = f"bytes {start}-{end}/{total}"
            resp.headers["Content-Length"] = str(len(chunk))
        else:
            resp = send_file(local_bin, mimetype=mime, as_attachment=allow_download, download_name=fname)
        resp.headers["Content-Disposition"] = f'{disposition}; filename="{fname}"'
        resp.headers["Accept-Ranges"] = "bytes"
        resp.headers["Cache-Control"] = cache_header
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        return resp

    if not _drive_is_configured():
        return jsonify({"error": "File not found."}), 404

    if request.method == "HEAD":
        fname, mime, total_size = get_drive_file_meta(file_id)
        clean_name = fname.replace('"', "")
        resp = Response(b"", status=200, mimetype=mime)
        if total_size is not None:
            resp.headers["Content-Length"] = str(total_size)
        resp.headers["Content-Disposition"] = f'{disposition}; filename="{clean_name}"'
        resp.headers["Accept-Ranges"] = "bytes"
        resp.headers["Cache-Control"] = cache_header
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        return resp

    data, fname, mime, status, content_range, _total = fetch_drive_file_range(
        file_id,
        range_header,
        require_filename=allow_download,
    )
    clean_name = fname.replace('"', "")
    resp = Response(data, status=206 if status == 206 else 200, mimetype=mime)
    if status == 206 and content_range:
        resp.headers["Content-Range"] = content_range
    resp.headers["Content-Length"] = str(len(data))
    resp.headers["Content-Disposition"] = f'{disposition}; filename="{clean_name}"'
    resp.headers["Accept-Ranges"] = "bytes"
    resp.headers["Cache-Control"] = cache_header
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Robots-Tag"] = "noindex, nofollow"
    return resp


# =============================================================================
# HOMEWORK & GRADEBOOK ROUTES
# =============================================================================

@app.route("/api/homework", methods=["GET"])
@require_auth
def list_homework(user: User, _payload: dict[str, Any]):
    chapter_id = request.args.get("chapter_id", type=int)
    q = Homework.query
    if chapter_id:
        q = q.filter_by(chapter_id=chapter_id)
    tasks = q.all()

    if user.role == "student":
        enrolled_ids = {s.id for s in user.enrolled_subjects}
        allowed_ch_ids = {
            c.id for c in Chapter.query.filter(Chapter.subject_id.in_(enrolled_ids)).all()
        } if enrolled_ids else set()
        tasks = [h for h in tasks if h.chapter_id in allowed_ch_ids]
        out = []
        for h in tasks:
            sub = Submission.query.filter_by(homework_id=h.id, student_id=user.id).first()
            row = h.to_dict()
            row["my_submission"] = sub.to_dict() if sub else None
            out.append(row)
        return jsonify({"homework": out})

    out = []
    for h in tasks:
        ch = db.session.get(Chapter, h.chapter_id)
        subj = db.session.get(Subject, ch.subject_id) if ch else None
        row = h.to_dict()
        row["chapter_title"] = ch.title if ch else ""
        row["subject_title"] = subj.title if subj else ""
        out.append(row)
    return jsonify({"homework": out})


@app.route("/api/tutor/homework", methods=["POST"])
@require_tutor
def create_homework(_tutor: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    chapter_id = int(data.get("chapter_id") or 0)
    title = str(data.get("title") or "").strip()
    instructions = str(data.get("instructions") or "").strip()
    due_date = str(data.get("due_date") or "").strip()
    max_marks = max(1, min(200, int(data.get("max_marks") or 20)))

    if not db.session.get(Chapter, chapter_id):
        return jsonify({"error": "Chapter not found."}), 404
    if not title or not instructions or not due_date:
        return jsonify({"error": "Title, instructions, and due date are required."}), 400

    hw = Homework(
        chapter_id=chapter_id,
        title=title[:180],
        instructions=instructions,
        due_date=due_date[:30],
        max_marks=max_marks,
    )
    db.session.add(hw)
    db.session.commit()
    return jsonify({"homework": hw.to_dict()}), 201


@app.route("/api/student/homework/<int:homework_id>/submit", methods=["POST"])
@require_auth
def submit_homework(user: User, _payload: dict[str, Any], homework_id: int):
    if user.role != "student":
        return jsonify({"error": "Only students can submit homework."}), 403
    hw = db.session.get(Homework, homework_id)
    if not hw:
        return jsonify({"error": "Homework task not found."}), 404
    ch = db.session.get(Chapter, hw.chapter_id)
    if not ch or not any(s.id == ch.subject_id for s in user.enrolled_subjects):
        return jsonify({"error": "Not enrolled in this subject."}), 403
    uploaded = request.files.get("file")
    if not uploaded:
        return jsonify({"error": "Please select a homework file to upload."}), 400

    subj = db.session.get(Subject, ch.subject_id)
    stored = upload_bytes_to_drive(
        uploaded.read(),
        uploaded.filename or "homework.pdf",
        uploaded.mimetype or "application/octet-stream",
        subj.title if subj else "Homework",
        f"Submissions_HW_{hw.id}",
    )

    now = dt.datetime.now(dt.timezone.utc)
    existing = Submission.query.filter_by(homework_id=hw.id, student_id=user.id).first()
    if existing:
        existing.drive_file_id = stored["file_id"]
        existing.file_name = stored["file_name"]
        existing.submitted_at = now
        db.session.commit()
        return jsonify({"submission": existing.to_dict()})

    sub = Submission(
        homework_id=hw.id,
        student_id=user.id,
        drive_file_id=stored["file_id"],
        file_name=stored["file_name"],
        submitted_at=now,
    )
    user.xp_points = (user.xp_points or 0) + 40
    db.session.add(sub)
    db.session.commit()
    return jsonify({"submission": sub.to_dict(), "xp_awarded": 40}), 201


@app.route("/api/tutor/gradebook", methods=["GET"])
@require_tutor
def tutor_gradebook(_tutor: User, _payload: dict[str, Any]):
    subs = Submission.query.order_by(Submission.submitted_at.desc()).all()
    sub_rows = []
    for sub in subs:
        stu = db.session.get(User, sub.student_id)
        hw = db.session.get(Homework, sub.homework_id)
        ch = db.session.get(Chapter, hw.chapter_id) if hw else None
        subj = db.session.get(Subject, ch.subject_id) if ch else None
        row = sub.to_dict()
        row["student_name"] = stu.full_name if stu else "Unknown Student"
        row["homework_title"] = hw.title if hw else "Homework"
        row["max_marks"] = hw.max_marks if hw else 20
        row["chapter_title"] = ch.title if ch else ""
        row["subject_title"] = subj.title if subj else ""
        sub_rows.append(row)

    atts = ExamAttempt.query.order_by(ExamAttempt.completed_at.desc()).all()
    att_rows = []
    for att in atts:
        stu = db.session.get(User, att.student_id)
        ch = db.session.get(Chapter, att.chapter_id)
        subj = db.session.get(Subject, ch.subject_id) if ch else None
        att_rows.append(
            {
                "id": att.id,
                "chapter_id": att.chapter_id,
                "student_id": att.student_id,
                "score": att.score,
                "total_marks": att.total_marks,
                "difficulty": att.difficulty,
                "source": att.source,
                "attempt_key": att.attempt_key,
                "exam_title": att.exam_title,
                "accuracy_pct": att.accuracy_pct,
                "questions_attempted": att.questions_attempted,
                "conversation_transcript_json": att.conversation_transcript_json or [],
                "completed_at": att.completed_at.isoformat(),
                "student_name": stu.full_name if stu else "Unknown Student",
                "chapter_title": ch.title if ch else "",
                "subject_id": subj.id if subj else None,
                "subject_title": subj.title if subj else "",
            }
        )
    return jsonify({"submissions": sub_rows, "exam_attempts": att_rows})


@app.route("/api/tutor/submissions/<int:submission_id>/grade", methods=["PATCH"])
@require_tutor
def grade_submission(_tutor: User, _payload: dict[str, Any], submission_id: int):
    sub = db.session.get(Submission, submission_id)
    if not sub:
        return jsonify({"error": "Submission not found."}), 404
    hw = db.session.get(Homework, sub.homework_id)
    max_marks = hw.max_marks if hw else 100
    data = request.get_json(silent=True) or {}
    try:
        marks = int(data.get("marks_awarded"))
    except (TypeError, ValueError):
        return jsonify({"error": f"Marks must be between 0 and {max_marks}."}), 400
    if marks < 0 or marks > max_marks:
        return jsonify({"error": f"Marks must be between 0 and {max_marks}."}), 400
    sub.marks_awarded = marks
    sub.tutor_feedback = str(data.get("tutor_feedback") or "").strip()
    db.session.commit()
    return jsonify({"submission": sub.to_dict()})


# =============================================================================
# HTML EXAM AUTO-SYNC & GEMINI AI LAB / EXAM ROUTES
# =============================================================================

@app.route("/api/student/chapters/<int:chapter_id>/html-exam-sync", methods=["POST"])
@require_auth
def sync_student_html_exam(user: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    if user.role == "student" and not any(s.id == ch.subject_id for s in user.enrolled_subjects):
        return jsonify({"error": "Not enrolled in this subject."}), 403

    data = request.get_json(silent=True) or {}
    total_marks = max(1, min(10000, int(round(float(data.get("total_marks") or ch.exam_max_marks or 20)))))
    score = max(0, min(total_marks, int(round(float(data.get("score") or 0)))))
    accuracy_pct = (
        max(0, min(100, int(round(float(data["accuracy_pct"])))))
        if data.get("accuracy_pct") is not None
        else round((score / total_marks) * 100)
    )
    questions_attempted = max(
        0,
        min(1000, int(round(float(data.get("questions_attempted") or data.get("attempted_count") or 0)))),
    )
    attempt_key = str(data.get("attempt_key") or f"html-{chapter_id}-{user.id}")[:120]
    exam_title = str(data.get("exam_title") or ch.exam_html_title or ch.title)[:180]
    target_xp = max(10, round((score / total_marks) * 100))

    existing = ExamAttempt.query.filter_by(
        student_id=user.id, chapter_id=chapter_id, attempt_key=attempt_key
    ).first()
    now = dt.datetime.now(dt.timezone.utc)

    if existing:
        prev_xp = existing.xp_awarded or 0
        xp_delta = max(0, target_xp - prev_xp)
        existing.score = score
        existing.total_marks = total_marks
        existing.accuracy_pct = accuracy_pct
        existing.questions_attempted = questions_attempted
        existing.exam_title = exam_title
        existing.xp_awarded = max(prev_xp, target_xp)
        existing.completed_at = now
        user.xp_points = (user.xp_points or 0) + xp_delta
        attempt = existing
    else:
        xp_delta = target_xp
        attempt = ExamAttempt(
            chapter_id=chapter_id,
            student_id=user.id,
            score=score,
            total_marks=total_marks,
            difficulty="Standard",
            source="html_exam",
            attempt_key=attempt_key,
            exam_title=exam_title,
            accuracy_pct=accuracy_pct,
            questions_attempted=questions_attempted,
            xp_awarded=target_xp,
            conversation_transcript_json=[],
            completed_at=now,
        )
        user.xp_points = (user.xp_points or 0) + xp_delta
        db.session.add(attempt)

    db.session.commit()
    return jsonify(
        {
            "attempt": {
                "id": attempt.id,
                "chapter_id": attempt.chapter_id,
                "student_id": attempt.student_id,
                "score": attempt.score,
                "total_marks": attempt.total_marks,
                "difficulty": attempt.difficulty,
                "source": attempt.source,
                "attempt_key": attempt.attempt_key,
                "exam_title": attempt.exam_title,
                "accuracy_pct": attempt.accuracy_pct,
                "questions_attempted": attempt.questions_attempted,
                "completed_at": attempt.completed_at.isoformat(),
            },
            "xp_delta": xp_delta,
            "new_xp": user.xp_points,
            "new_xp_total": user.xp_points,
        }
    )


def _get_genai_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is missing in this deployment. Add it in Vercel Project Settings -> Environment Variables and click Redeploy."
        )
    return genai.Client(api_key=api_key)


GEMINI_BACKUP_MODELS = ("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite")


def _generate_with_gemini(prompt: str, json_mode: bool = False) -> str:
    client = _get_genai_client()
    config = (
        genai_types.GenerateContentConfig(response_mime_type="application/json")
        if json_mode
        else None
    )
    models_to_try = [GEMINI_MODEL]
    for backup in GEMINI_BACKUP_MODELS:
        if backup not in models_to_try:
            models_to_try.append(backup)

    last_err: Exception | None = None
    for model_name in models_to_try:
        # Up to 3 attempts per model with short exponential backoff on transient 503/high-demand spikes
        for attempt in range(3):
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                return (resp.text or "").strip()
            except Exception as err:
                last_err = err
                msg_upper = str(err).upper()
                is_not_found = (
                    "404" in msg_upper or "NOT_FOUND" in msg_upper or "NOT FOUND" in msg_upper
                )
                is_transient = (
                    "503" in msg_upper
                    or "UNAVAILABLE" in msg_upper
                    or "OVERLOADED" in msg_upper
                    or "HIGH DEMAND" in msg_upper
                    or "DEADLINE_EXCEEDED" in msg_upper
                    or "500" in msg_upper
                )
                if is_not_found:
                    # Try next compatible model immediately
                    break
                if is_transient:
                    if attempt < 2:
                        time.sleep(1.2 * (attempt + 1))
                        continue
                    # Exhausted retries on this overloaded model; fail over to next backup model
                    break
                # Non-retryable error (e.g. invalid API key, bad request)
                raise
    if last_err:
        raise last_err
    return ""


def _format_gemini_error(err: Exception) -> tuple[dict[str, str], int]:
    raw = str(err) or "Gemini request failed."
    upper = raw.upper()
    if "GEMINI_API_KEY IS MISSING" in upper:
        return {"error": raw}, 400
    if "API_KEY_INVALID" in upper or "API KEY NOT VALID" in upper or "PERMISSION_DENIED" in upper:
        return {
            "error": "Your GEMINI_API_KEY was rejected by Google AI. Verify the key in Vercel Environment Variables and click Redeploy."
        }, 400
    if "RESOURCE_EXHAUSTED" in upper or "429" in upper or "QUOTA" in upper:
        return {
            "error": "Gemini API quota limit reached for this key. Wait a moment or check your billing/quota in Google AI Studio."
        }, 429
    if "503" in upper or "UNAVAILABLE" in upper or "HIGH DEMAND" in upper or "OVERLOADED" in upper:
        return {
            "error": "Google's Gemini servers are experiencing a brief high-demand spike right now. Please wait a few seconds and click again."
        }, 503
    return {"error": f"Gemini AI error: {raw[:260]}"}, 502


@app.route("/api/tutor/gemini/generate-lab", methods=["POST"])
@require_tutor
def generate_lab(_tutor: User, _payload: dict[str, Any]):
    try:
        data = request.get_json(silent=True) or {}
        ch = db.session.get(Chapter, int(data.get("chapter_id") or 0))
        if not ch:
            return jsonify({"error": "Chapter not found."}), 404
        subj = db.session.get(Subject, ch.subject_id)

        existing = data.get("existing_html")
        refine = str(data.get("refinement_prompt", "")).strip()
        concept = str(data.get("concept_prompt", "")).strip() or ch.title

        prompt = (
            f"Refine this HTML5 simulation for {subj.title if subj else ''} - {ch.title}.\n"
            f"Changes requested: {refine}\n\nExisting HTML:\n{existing}\nReturn ONLY raw valid HTML."
            if existing and refine
            else f"Create a single-file dark neo-glass (#090D16, #00F5D4, #9D4EDD, #FFBE0B) "
            f"interactive HTML5/CSS/JS learning simulation for {ch.title}. Focus: {concept}.\n"
            f"Must work offline inside a sandboxed iframe with zero external CDN links.\n"
            f"Notes:\n{ch.study_notes_markdown[:3000]}\nReturn ONLY raw valid HTML starting with <!doctype html>."
        )
        raw_text = _generate_with_gemini(prompt, json_mode=False)
        html = re.sub(r"^```(?:html)?\s*|\s*```$", "", raw_text, flags=re.I).strip()
        if not html:
            return jsonify({"error": "Gemini returned an empty simulation. Please try again."}), 502
        return jsonify({"html": html})
    except Exception as err:
        body, status = _format_gemini_error(err)
        return jsonify(body), status


@app.route("/api/student/exams/start", methods=["POST"])
@require_auth
def start_ai_exam(_user: User, _payload: dict[str, Any]):
    try:
        data = request.get_json(silent=True) or {}
        ch = db.session.get(Chapter, int(data.get("chapter_id") or 0))
        if not ch:
            return jsonify({"error": "Chapter not found."}), 404
        difficulty = str(data.get("difficulty") or "Standard")
        if difficulty not in ("Starter", "Standard", "Boss Level"):
            difficulty = "Standard"
        subj = db.session.get(Subject, ch.subject_id)
        prompt = (
            f"Generate an engaging 4-question {difficulty}-level exam for {subj.title if subj else 'Study'} — {ch.title}.\n"
            f"Notes:\n{ch.study_notes_markdown[:3500]}\n"
            "Return ONLY a valid JSON array of 4 objects. Mix types: 'mcq' (with 4 options), 'fill_blank', and 'short_answer'.\n"
            "Each object MUST have keys: id (string), type ('mcq' | 'fill_blank' | 'short_answer'), "
            "prompt (string), options (array of 4 strings for mcq, omit or empty array otherwise), "
            "correct_answer (string), max_marks (integer totaling 10 across all 4 questions), topic_tag (string)."
        )
        raw_text = _generate_with_gemini(prompt, json_mode=True)
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text or "[]", flags=re.I)
        questions = json.loads(raw)
        if not isinstance(questions, list) or not questions:
            return jsonify({"error": "Could not generate exam questions. Please try again."}), 502
        normalized = []
        for idx, q in enumerate(questions):
            if not isinstance(q, dict):
                continue
            qtype = q.get("type") if q.get("type") in ("mcq", "fill_blank", "short_answer") else "short_answer"
            item: dict[str, Any] = {
                "id": str(q.get("id") or f"q{idx + 1}"),
                "type": qtype,
                "prompt": str(q.get("prompt") or ""),
                "correct_answer": str(q.get("correct_answer") or ""),
                "max_marks": max(1, int(q.get("max_marks") or 2)),
                "topic_tag": str(q.get("topic_tag") or ch.title),
            }
            if qtype == "mcq":
                item["options"] = q.get("options") if isinstance(q.get("options"), list) else []
            normalized.append(item)
        return jsonify({"questions": normalized, "difficulty": difficulty, "chapter_id": ch.id})
    except Exception as err:
        body, status = _format_gemini_error(err)
        return jsonify(body), status


@app.route("/api/student/exams/grade-answer", methods=["POST"])
@require_auth
def grade_ai_answer(_user: User, _payload: dict[str, Any]):
    try:
        data = request.get_json(silent=True) or {}
        question = data.get("question")
        student_answer = str(data.get("student_answer") or "").strip()
        is_retry = bool(data.get("is_retry_after_hint"))
        if not isinstance(question, dict) or not student_answer:
            return jsonify({"error": "Question and student answer are required."}), 400
        max_marks = max(1, int(question.get("max_marks") or 2))
        qtype = str(question.get("type") or "short_answer")
        prompt = (
            f"Grade this student answer.\nQuestion: {json.dumps(question)}\n"
            f"Student Answer: {student_answer}\nAlready Received Hint Previously: {'YES' if is_retry else 'NO'}\n"
            "Return ONLY a valid JSON object with keys: is_correct (boolean), "
            f"marks_awarded (integer from 0 to {max_marks}), feedback (string), "
            "needs_hint_followup (boolean; true ONLY for short_answer if partially right/stuck and retry is NO), "
            "hint (optional 1-sentence coaching hint string)."
        )
        raw_text = _generate_with_gemini(prompt, json_mode=True)
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text or "{}", flags=re.I)
        graded = json.loads(raw)
        allow_followup = qtype == "short_answer" and (not is_retry) and bool(graded.get("needs_hint_followup"))
        return jsonify(
            {
                "is_correct": bool(graded.get("is_correct")),
                "marks_awarded": max(0, min(max_marks, int(graded.get("marks_awarded") or 0))),
                "feedback": str(graded.get("feedback") or "Answer recorded."),
                "needs_hint_followup": allow_followup,
                "hint": str(graded.get("hint") or "Review the core concept and try once more.") if allow_followup else None,
            }
        )
    except Exception as err:
        body, status = _format_gemini_error(err)
        return jsonify(body), status


@app.route("/api/student/exams/complete", methods=["POST"])
@require_auth
def complete_ai_exam(user: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    chapter_id = int(data.get("chapter_id") or 0)
    if not db.session.get(Chapter, chapter_id):
        return jsonify({"error": "Chapter not found."}), 404
    difficulty = str(data.get("difficulty") or "Standard")
    if difficulty not in ("Starter", "Standard", "Boss Level"):
        difficulty = "Standard"
    transcript = data.get("transcript") if isinstance(data.get("transcript"), list) else []
    score = sum(max(0, int(e.get("marks_awarded") or 0)) for e in transcript if isinstance(e, dict))
    total_marks = max(
        1, sum(max(1, int(e.get("max_marks") or 1)) for e in transcript if isinstance(e, dict))
    )
    mult = {"Starter": 0.9, "Standard": 1.0, "Boss Level": 1.35}.get(difficulty, 1.0)
    xp_earned = max(15, round(((score / total_marks) * 120) * mult))
    now = dt.datetime.now(dt.timezone.utc)
    att = ExamAttempt(
        chapter_id=chapter_id,
        student_id=user.id,
        score=score,
        total_marks=total_marks,
        difficulty=difficulty,
        source="ai",
        xp_awarded=xp_earned,
        conversation_transcript_json=transcript,
        completed_at=now,
    )
    user.xp_points = (user.xp_points or 0) + xp_earned
    db.session.add(att)
    db.session.commit()
    return jsonify(
        {
            "attempt": {
                "id": att.id,
                "chapter_id": att.chapter_id,
                "student_id": att.student_id,
                "score": att.score,
                "total_marks": att.total_marks,
                "difficulty": att.difficulty,
                "conversation_transcript_json": att.conversation_transcript_json,
                "completed_at": att.completed_at.isoformat(),
            },
            "xp_earned": xp_earned,
            "new_xp_total": user.xp_points,
        }
    ), 201


# =============================================================================
# ATTENDANCE, ACTIVE STUDY-TIME & STUDENT PROGRESS ROUTES
# =============================================================================

@app.route("/api/track/heartbeat", methods=["POST"])
@require_auth
def track_heartbeat(user: User, payload: dict[str, Any]):
    if user.role != "student":
        return jsonify({"ok": True, "ignored": True})
    data = request.get_json(force=True, silent=True) or {}
    session_id = data.get("session_id") or payload.get("session_id")
    delta = max(0, min(300, int(data.get("delta_seconds", 0))))
    subject_id = data.get("subject_id")
    now = dt.datetime.now(dt.timezone.utc)

    session = (
        StudySession.query.filter_by(id=int(session_id), student_id=user.id).first()
        if session_id
        else None
    )
    if not session:
        session = StudySession(
            student_id=user.id,
            login_at=now,
            last_active_at=now,
            duration_seconds=0,
            current_subject_id=int(subject_id) if subject_id else None,
        )
        db.session.add(session)

    session.last_active_at = now
    if subject_id is not None:
        session.current_subject_id = int(subject_id)
    if delta > 0:
        session.duration_seconds += delta
        user.total_study_seconds = (user.total_study_seconds or 0) + delta
    user.last_login_at = now
    db.session.commit()
    return jsonify(
        {
            "ok": True,
            "session_id": session.id,
            "session_duration_seconds": session.duration_seconds,
            "total_study_seconds": user.total_study_seconds,
        }
    )


@app.route("/api/student/progress", methods=["GET"])
@require_auth
def student_progress(user: User, _payload: dict[str, Any]):
    now = dt.datetime.now(dt.timezone.utc)
    week_cutoff = now - dt.timedelta(days=7)
    sessions = StudySession.query.filter_by(student_id=user.id).all()
    weekly_sec = sum(
        s.duration_seconds for s in sessions if s.last_active_at and s.last_active_at >= week_cutoff
    )
    active_days = {(s.last_active_at or s.login_at).date().isoformat() for s in sessions}

    attempts = (
        ExamAttempt.query.filter_by(student_id=user.id)
        .order_by(ExamAttempt.completed_at.asc())
        .all()
    )
    subject_mastery = []
    for subj in user.enrolled_subjects:
        ch_ids = {c.id for c in Chapter.query.filter_by(subject_id=subj.id).all()}
        subj_atts = [a for a in attempts if a.chapter_id in ch_ids]
        avg_pct = (
            round(
                sum((a.score / max(1, a.total_marks)) * 100 for a in subj_atts) / len(subj_atts)
            )
            if subj_atts
            else 0
        )
        subj_sec = sum(s.duration_seconds for s in sessions if s.current_subject_id == subj.id)
        subject_mastery.append(
            {
                "subject_id": subj.id,
                "subject_title": subj.title,
                "color_accent": subj.color_accent,
                "avg_score_pct": avg_pct,
                "study_minutes": round(subj_sec / 60),
                "exams_completed": len(subj_atts),
            }
        )

    exam_trend = []
    for idx, att in enumerate(attempts[-8:], start=1):
        ch = db.session.get(Chapter, att.chapter_id)
        exam_trend.append(
            {
                "label": f"Exam {idx}",
                "score_pct": round((att.score / max(1, att.total_marks)) * 100),
                "difficulty": att.difficulty,
                "chapter_title": ch.title if ch else f"Chapter {att.chapter_id}",
            }
        )

    return jsonify(
        {
            "total_study_seconds": user.total_study_seconds or 0,
            "weekly_study_seconds": weekly_sec,
            "xp_points": user.xp_points or 0,
            "streak_days": max(1, len(active_days)),
            "login_count": user.login_count or 0,
            "subject_mastery": subject_mastery,
            "exam_trend": exam_trend,
        }
    )


@app.route("/api/tutor/analytics", methods=["GET"])
@require_tutor
def tutor_analytics(_tutor: User, _payload: dict[str, Any]):
    now = dt.datetime.now(dt.timezone.utc)
    week_cutoff = now - dt.timedelta(days=7)
    students = User.query.filter_by(role="student").all()
    subjects = Subject.query.all()
    all_sessions = StudySession.query.all()

    student_rows = []
    for stu in students:
        sess = [s for s in all_sessions if s.student_id == stu.id]
        sess_sorted = sorted(sess, key=lambda s: s.last_active_at, reverse=True)
        last_active = sess_sorted[0].last_active_at if sess_sorted else stu.last_login_at
        is_online = bool(last_active and (now - last_active).total_seconds() <= 120)
        avg_sec = round(sum(s.duration_seconds for s in sess) / len(sess)) if sess else 0
        weekly_sec = sum(s.duration_seconds for s in sess if s.last_active_at >= week_cutoff)

        by_subj: dict[int, int] = {}
        for s in sess:
            if s.current_subject_id:
                by_subj[s.current_subject_id] = by_subj.get(s.current_subject_id, 0) + s.duration_seconds
        total_subj_sec = sum(by_subj.values()) or 1
        breakdown = [
            {
                "subject_id": subj.id,
                "subject_title": subj.title,
                "color_accent": subj.color_accent,
                "seconds": by_subj[subj.id],
                "percentage": round((by_subj[subj.id] / total_subj_sec) * 100),
            }
            for subj in subjects
            if by_subj.get(subj.id, 0) > 0
        ]
        student_rows.append(
            {
                "student_id": stu.id,
                "full_name": stu.full_name,
                "username": stu.username,
                "grade_level": stu.grade_level,
                "login_count": stu.login_count,
                "total_study_seconds": stu.total_study_seconds,
                "weekly_study_seconds": weekly_sec,
                "avg_session_seconds": avg_sec,
                "last_active_at": last_active.isoformat() if last_active else None,
                "is_online_now": is_online,
                "subject_breakdown": breakdown,
            }
        )

    name_map = {s.id: s.full_name for s in students}
    daily = []
    for offset in range(6, -1, -1):
        day = (now - dt.timedelta(days=offset)).date()
        day_str = day.isoformat()
        bucket = {
            "date": day_str,
            "label": day.strftime("%a %d"),
            "total_minutes": 0,
            "login_events": 0,
            "by_student": {},
        }
        for s in all_sessions:
            if s.login_at.date() == day:
                mins = round(s.duration_seconds / 60)
                bucket["total_minutes"] += mins
                bucket["login_events"] += 1
                sname = name_map.get(s.student_id, f"Student {s.student_id}")
                bucket["by_student"][sname] = bucket["by_student"].get(sname, 0) + mins
        daily.append(bucket)

    return jsonify(
        {
            "students": student_rows,
            "daily_activity": daily,
            "summary": {
                "online_count": sum(1 for r in student_rows if r["is_online_now"]),
                "total_students": len(student_rows),
                "total_study_hours_all": round(
                    sum(r["total_study_seconds"] for r in student_rows) / 3600, 1
                ),
                "total_logins_all": sum(r["login_count"] for r in student_rows),
            },
        }
    )


if __name__ == "__main__":
    with app.app_context():
        _bootstrap_seed()
    app.run(host="0.0.0.0", port=5328, debug=False)
