# AetherLearn — Vercel, Neon PostgreSQL, Google Drive & Gemini Setup Guide

This repository runs out-of-the-box in AI Studio (Express + React/Vite) and ships with the complete production **Vercel + Python Flask (`/api/index.py`) + Neon PostgreSQL** deployment bundle.

## 1. Neon PostgreSQL Database
1. Create a free PostgreSQL database at [neon.tech](https://neon.tech).
2. Copy the pooled connection string (`postgresql://user:pass@ep-xxxx.neon.tech/neondb?sslmode=require`).
3. Set `DATABASE_URL` in Vercel **Project Settings → Environment Variables**.
4. Tables (`users`, `subjects`, `enrollments`, `chapters`, `homework`, `submissions`, `exam_attempts`, `study_sessions`) are created automatically on first request via SQLAlchemy.

## 2. Google Drive OAuth 2.0 Refresh Token (Headless)
1. In Google Cloud Console, enable **Google Drive API** and create an OAuth 2.0 Client ID (Web Application, redirect URI `https://developers.google.com/oauthplayground`).
2. Open [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), click the gear icon → check **Use your own OAuth credentials**, and enter your Client ID & Secret.
3. Authorize scope `https://www.googleapis.com/auth/drive.file` and exchange the authorization code for a **Refresh Token**.
4. Create a root folder in Google Drive (e.g., `AetherLearn Studio`) and copy its folder ID from the URL.
5. Add these environment variables in Vercel:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REFRESH_TOKEN`
   - `GOOGLE_DRIVE_FOLDER_ID`

## 3. Gemini API & Tutor Admin Credentials
Set the remaining environment variables in Vercel:
- `GEMINI_API_KEY` — from Google AI Studio
- `ADMIN_USERNAME` — your private tutor username
- `ADMIN_PASSWORD` — your strong private tutor password
- `JWT_SECRET` — generate with `openssl rand -hex 32`

## 4. Deploy to Vercel
```bash
vercel --prod
```
`vercel.json` builds the frontend (`npm run build` → `dist/`) and routes all `/api/*` requests directly to `/api/index.py` with Python dependencies installed from `requirements.txt`.
