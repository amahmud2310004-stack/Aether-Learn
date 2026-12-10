"""
AetherLearn — Production Python Flask Backend for Vercel + Neon PostgreSQL + Google Drive + Gemini.
Routes /api/* when deployed on Vercel via vercel.json.
"""

from __future__ import annotations

import datetime as dt
import functools
import io
import json
import os
import re
import secrets
from typing import Any

import bcrypt
import jwt
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, send_file
from flask_sqlalchemy import SQLAlchemy
from google import genai
from google.genai import types as genai_types
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaIoBaseDownload, MediaIoBaseUpload
from werkzeug.utils import secure_filename

load_dotenv()

app = Flask(__name__)

# Normalize Neon PostgreSQL connection string for SQLAlchemy + psycopg2
raw_db_url = os.getenv("DATABASE_URL", "sqlite:///aetherlearn_local.db")
if raw_db_url.startswith("postgres://"):
    raw_db_url = raw_db_url.replace("postgres://", "postgresql://", 1)

app.config["SQLALCHEMY_DATABASE_URI"] = raw_db_url
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {"pool_pre_ping": True}
app.config["MAX_CONTENT_LENGTH"] = 500 * 1024 * 1024  # 500 MB max single-file upload limit


@app.errorhandler(413)
def handle_file_too_large(_err):
    return jsonify({"error": "File exceeds the 500 MB single-file upload limit."}), 413

JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
AUTH_COOKIE = "aetherlearn_session"
GEMINI_MODEL = "gemini-4-hydrogen"

db = SQLAlchemy(app)


# =============================================================================
# SQLALCHEMY POSTGRESQL MODELS (Sections 3 & 8)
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
    color_accent = db.Column(db.String(20), nullable=False, default="#00F5D4")
    description = db.Column(db.Text, nullable=False, default="")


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
    exam_max_marks = db.Column(db.Integer, nullable=False, default=20)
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


# =============================================================================
# GOOGLE DRIVE IN-MEMORY STREAMING HELPERS (Zero Vercel disk writes)
# =============================================================================

def _drive_is_configured() -> bool:
    return all(
        os.getenv(k)
        for k in (
            "GOOGLE_CLIENT_ID",
            "GOOGLE_CLIENT_SECRET",
            "GOOGLE_REFRESH_TOKEN",
            "GOOGLE_DRIVE_FOLDER_ID",
        )
    )


def _get_drive_service():
    creds = Credentials(
        token=None,
        refresh_token=os.environ["GOOGLE_REFRESH_TOKEN"],
        token_uri="https://oauth2.googleapis.com/token",
        client_id=os.environ["GOOGLE_CLIENT_ID"],
        client_secret=os.environ["GOOGLE_CLIENT_SECRET"],
        scopes=["https://www.googleapis.com/auth/drive.file"],
    )
    return build("drive", "v3", credentials=creds, cache_discovery=False)


def _find_or_create_folder(service, name: str, parent_id: str) -> str:
    safe_name = name.replace("'", "\\'")
    query = (
        f"mimeType='application/vnd.google-apps.folder' and name='{safe_name}' "
        f"and '{parent_id}' in parents and trashed=false"
    )
    resp = service.files().list(q=query, fields="files(id, name)").execute()
    files = resp.get("files", [])
    if files:
        return files[0]["id"]
    created = (
        service.files()
        .create(
            body={
                "name": name,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [parent_id],
            },
            fields="id",
        )
        .execute()
    )
    return created["id"]


def upload_bytes_to_drive(
    data: bytes,
    filename: str,
    mime_type: str,
    subject_folder: str,
    chapter_folder: str,
) -> dict[str, Any]:
    service = _get_drive_service()
    root_id = os.environ["GOOGLE_DRIVE_FOLDER_ID"]
    subj_id = _find_or_create_folder(service, subject_folder, root_id)
    chap_id = _find_or_create_folder(service, chapter_folder, subj_id)

    stream = io.BytesIO(data)
    media = MediaIoBaseUpload(stream, mimetype=mime_type, resumable=False)
    created = (
        service.files()
        .create(
            body={"name": secure_filename(filename), "parents": [chap_id]},
            media_body=media,
            fields="id, name, mimeType",
        )
        .execute()
    )
    return {
        "file_id": created["id"],
        "file_name": created["name"],
        "mime_type": created.get("mimeType", mime_type),
        "size_bytes": len(data),
        "uploaded_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "storage_backend": "google_drive",
    }


def download_bytes_from_drive(file_id: str) -> tuple[io.BytesIO, str, str]:
    service = _get_drive_service()
    meta = service.files().get(fileId=file_id, fields="name, mimeType").execute()
    buffer = io.BytesIO()
    req = service.files().get_media(fileId=file_id)
    downloader = MediaIoBaseDownload(buffer, req)
    done = False
    while not done:
        _, done = downloader.next_chunk()
    buffer.seek(0)
    return buffer, meta.get("name", file_id), meta.get("mimeType", "application/octet-stream")


# =============================================================================
# AUTH & RBAC HELPERS
# =============================================================================

def _sign_token(user: User, session_id: int | None) -> str:
    payload = {
        "sub": user.id,
        "username": user.username,
        "role": user.role,
        "session_id": session_id,
        "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=12),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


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
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user = db.session.get(User, int(payload["sub"]))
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
    db.create_all()
    admin_user = os.getenv("ADMIN_USERNAME", "").strip()
    admin_pass = os.getenv("ADMIN_PASSWORD", "").strip()
    if admin_user and admin_pass:
        existing = User.query.filter_by(role="tutor").first()
        hashed = bcrypt.hashpw(admin_pass.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        if not existing:
            db.session.add(
                User(
                    full_name="Lead Tutor",
                    username=admin_user.lower(),
                    password_hash=hashed,
                    role="tutor",
                    grade_level="Faculty",
                )
            )
            db.session.commit()


# =============================================================================
# AUTH ROUTES
# =============================================================================

@app.route("/api/auth/status", methods=["GET"])
def auth_status():
    _bootstrap_seed()
    has_tutor = User.query.filter_by(role="tutor").first() is not None
    return jsonify(
        {
            "needs_admin_setup": not has_tutor,
            "drive_configured": _drive_is_configured(),
        }
    )


@app.route("/api/auth/setup-admin", methods=["POST"])
def setup_admin():
    _bootstrap_seed()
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
    resp.set_cookie(AUTH_COOKIE, token, httponly=True, secure=True, samesite="None", max_age=43200)
    return resp, 201


@app.route("/api/login", methods=["POST"])
def login():
    _bootstrap_seed()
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
    resp.set_cookie(AUTH_COOKIE, token, httponly=True, secure=True, samesite="None", max_age=43200)
    return resp


@app.route("/api/logout", methods=["POST"])
def logout():
    resp = jsonify({"ok": True})
    resp.delete_cookie(AUTH_COOKIE)
    return resp


@app.route("/api/session", methods=["GET"])
def get_session():
    _bootstrap_seed()
    user, payload = _extract_auth()
    if not user or not payload:
        return jsonify({"authenticated": False, "user": None, "session_id": None})
    return jsonify(
        {
            "authenticated": True,
            "user": user.to_public(),
            "session_id": payload.get("session_id"),
        }
    )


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


@app.route("/api/subjects", methods=["GET"])
@require_auth
def list_subjects(user: User, _payload: dict[str, Any]):
    subjects = Subject.query.all() if user.role == "tutor" else user.enrolled_subjects
    return jsonify(
        {
            "subjects": [
                {
                    "id": s.id,
                    "title": s.title,
                    "icon_theme": s.icon_theme,
                    "color_accent": s.color_accent,
                    "description": s.description,
                    "chapter_count": Chapter.query.filter_by(subject_id=s.id).count(),
                }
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
    icon_theme = str(data.get("icon_theme", "physics")).strip()
    if icon_theme not in ("physics", "math", "biology", "cs"):
        icon_theme = "physics"
    color_accent = str(data.get("color_accent", "#00F5D4")).strip()
    if not re.match(r"^#[0-9a-fA-F]{6}$", color_accent):
        color_accent = "#00F5D4"
    description = str(data.get("description", "")).strip()
    subj = Subject(
        title=title[:120],
        icon_theme=icon_theme,
        color_accent=color_accent,
        description=description[:500],
    )
    db.session.add(subj)
    db.session.commit()
    return jsonify(
        {
            "subject": {
                "id": subj.id,
                "title": subj.title,
                "icon_theme": subj.icon_theme,
                "color_accent": subj.color_accent,
                "description": subj.description,
                "chapter_count": 0,
            }
        }
    ), 201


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
        exam_max_marks=20,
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
        ch.exam_max_marks = max(1, min(1000, int(round(data["exam_max_marks"]))))
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


def _extract_note_markdown(raw_bytes: bytes, filename: str, fallback_title: str) -> str:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(p.strip() for p in pages if p.strip())
    elif lower.endswith(".docx"):
        from docx import Document

        doc = Document(io.BytesIO(raw_bytes))
        lines: list[str] = []
        for para in doc.paragraphs:
            t = para.text.strip()
            if not t:
                continue
            style = (para.style.name or "").lower() if para.style else ""
            if "heading 1" in style:
                lines.append(f"# {t}")
            elif "heading 2" in style:
                lines.append(f"## {t}")
            elif "heading 3" in style:
                lines.append(f"### {t}")
            elif "list" in style:
                lines.append(f"- {t}")
            else:
                lines.append(t)
        text = "\n\n".join(lines)
    else:
        text = raw_bytes.decode("utf-8", errors="replace").strip()

    if not text.strip():
        return f"# {fallback_title}\n\nNo extractable text was found in this document."
    if not text.lstrip().startswith("#"):
        return f"# {fallback_title}\n\n{text.strip()}"
    return text.strip()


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
    markdown = _extract_note_markdown(raw, fname, ch.title)
    ch.study_notes_markdown = markdown

    meta: dict[str, Any] = {
        "file_id": f"note-{ch.id}-{int(dt.datetime.now(dt.timezone.utc).timestamp())}",
        "file_name": fname,
        "mime_type": mime,
        "size_bytes": len(raw),
        "uploaded_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "storage_backend": "local",
    }
    if _drive_is_configured():
        subj = db.session.get(Subject, ch.subject_id)
        meta = upload_bytes_to_drive(
            raw,
            fname,
            mime,
            subj.title if subj else f"Subject_{ch.subject_id}",
            f"Chapter_{ch.chapter_number}_{ch.title[:30]}",
        )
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
        custom_title = str(request.form.get("title", "")).strip()
        ch.exam_html_title = custom_title or re.sub(r"\.html?$", "", fname, flags=re.I).replace("_", " ")
        raw_max = request.form.get("max_marks")
        if raw_max and str(raw_max).isdigit():
            ch.exam_max_marks = max(1, min(1000, int(raw_max)))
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


@app.route("/api/student/chapters/<int:chapter_id>/html-exam-sync", methods=["POST"])
@require_auth
def sync_student_html_exam(user: User, _payload: dict[str, Any], chapter_id: int):
    if user.role != "student":
        return jsonify({"error": "Student account required."}), 403
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    if not any(s.id == ch.subject_id for s in user.enrolled_subjects):
        return jsonify({"error": "Not enrolled in this subject."}), 403

    data = request.get_json(silent=True) or {}
    total_marks = max(1, min(1000, int(round(float(data.get("total_marks") or ch.exam_max_marks or 20)))))
    score = max(0, min(total_marks, int(round(float(data.get("score") or 0)))))
    accuracy_pct = (
        max(0, min(100, int(round(float(data["accuracy_pct"])))))
        if data.get("accuracy_pct") is not None
        else round((score / total_marks) * 100)
    )
    questions_attempted = max(0, min(1000, int(round(float(data.get("questions_attempted") or 0)))))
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
    return jsonify({"file": meta}), 201


@app.route("/api/tutor/chapters/<int:chapter_id>/note-file", methods=["DELETE"])
@require_tutor
def remove_chapter_note_file(_tutor: User, _payload: dict[str, Any], chapter_id: int):
    ch = db.session.get(Chapter, chapter_id)
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    ch.notes_source_file_json = None
    db.session.commit()
    return jsonify({"chapter": ch.to_dict()})


@app.route("/api/files/<file_id>", methods=["GET"])
@require_auth
def proxy_drive_file(user: User, _payload: dict[str, Any], file_id: str):
    if not re.match(r"^[a-zA-Z0-9_-]{4,128}$", file_id):
        return jsonify({"error": "Invalid file_id"}), 400
    if user.role == "student":
        enrolled_ids = {s.id for s in user.enrolled_subjects}
        chapters = Chapter.query.filter(Chapter.subject_id.in_(enrolled_ids)).all() if enrolled_ids else []
        in_chapter = any(
            (c.notes_source_file_json or {}).get("file_id") == file_id
            or any(f.get("file_id") == file_id for f in (c.drive_files_json or []))
            for c in chapters
        )
        in_sub = Submission.query.filter_by(student_id=user.id, drive_file_id=file_id).first() is not None
        if not in_chapter and not in_sub:
            return jsonify({"error": "You do not have access to this file."}), 403
    buf, fname, mime = download_bytes_from_drive(file_id)
    # Students are strictly view-only; never allow attachment downloads for students
    as_attach = user.role == "tutor" and request.args.get("download") == "1"
    resp = send_file(buf, mimetype=mime, as_attachment=as_attach, download_name=fname)
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


# =============================================================================
# GEMINI AI INTERACTIVE LAB & EXAM ROUTES (google-genai Python SDK)
# =============================================================================

def _get_genai_client() -> genai.Client:
    return genai.Client(api_key=os.environ["GEMINI_API_KEY"])


@app.route("/api/tutor/gemini/generate-lab", methods=["POST"])
@require_tutor
def generate_lab(_tutor: User, _payload: dict[str, Any]):
    data = request.get_json(silent=True) or {}
    ch = db.session.get(Chapter, int(data.get("chapter_id", 0)))
    if not ch:
        return jsonify({"error": "Chapter not found."}), 404
    subj = db.session.get(Subject, ch.subject_id)
    client = _get_genai_client()

    existing = data.get("existing_html")
    refine = str(data.get("refinement_prompt", "")).strip()
    concept = str(data.get("concept_prompt", "")).strip() or ch.title

    prompt = (
        f"Refine this HTML5 simulation for {subj.title if subj else ''} - {ch.title}.\n"
        f"Changes requested: {refine}\n\nExisting HTML:\n{existing}"
        if existing and refine
        else f"Create a single-file dark neo-glass (#090D16, #00F5D4, #9D4EDD, #FFBE0B) "
        f"interactive HTML5/CSS/JS learning simulation for {ch.title}. Focus: {concept}.\n"
        f"Notes:\n{ch.study_notes_markdown[:3000]}\nReturn ONLY raw valid HTML."
    )
    resp = client.models.generate_content(model=GEMINI_MODEL, contents=prompt)
    html = re.sub(r"^```(?:html)?\s*|\s*```$", "", (resp.text or "").strip(), flags=re.I)
    return jsonify({"html": html})


# =============================================================================
# ATTENDANCE & ACTIVE STUDY-TIME HEARTBEAT TRACKING (Section 8)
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
        bucket = {"date": day_str, "label": day.strftime("%a %d"), "total_minutes": 0, "login_events": 0, "by_student": {}}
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
