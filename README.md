# Clinical Lab Data Integration

## Overview

You're joining the integrations team. We build and maintain connections between hospital systems and our platform.

A hospital partner integration (Lakewood Memorial) is partially built and in production, but users have reported issues. A second hospital (Riverside Community) is being planned for onboarding.

| Part | What You'll Do                          | Weight | Suggested Time |
| ---- | --------------------------------------- | ------ | -------------- |
| A    | Investigate and fix reported bugs       | 40%    | ~1 hour        |
| B    | Design the next iteration of the system | 60%    | ~1 hour        |

**Total: ~2 hours**

---

## What You Receive

A starter repo with a Django + React application for viewing lab results from hospital partners. The backend ingests FHIR R4 data, stores it locally, and serves it through a REST API. The frontend displays patient information, lab results, and allergy data.

The app runs with Docker Compose (`docker compose up --build`) or locally (see below). Seed data is loaded automatically. All existing tests pass.

Explore the codebase to understand the data model and how data flows through the system before starting.

---

## Quick Start (Docker)

```bash
docker compose up --build
```

- Backend: http://localhost:8000
- Frontend: http://localhost:5173

The database is automatically migrated and seeded on first run.

## Local Setup (no Docker)

### Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate --run-syncdb
python manage.py seed_data
python manage.py runserver
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

## Running Tests

```bash
cd backend
pytest
```

## Project Structure

```
backend/         Django 5 + DRF API
  config/        Django settings, root URL conf
  labs/          Models, serializers, views, FHIR utilities
frontend/        React 18 + TypeScript + Vite + Tailwind
  src/
    api/         API client
    components/  React components
    utils/       Utility functions
data/            Hospital data files
```

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/teams/<slug>/patients/` | List patients for a team |
| `GET /api/teams/<slug>/patients/<id>/` | Patient detail with allergies and lab results |
| `GET /api/teams/<slug>/patients/<id>/lab-results/` | Paginated lab results for a patient |

---

## Part A: Bug Investigation

Clinical users at Lakewood Memorial have filed these bug reports:

**#1**

> "Patient Martinez's allergy list shows 'No known allergies' but she definitely has a penicillin allergy — I documented it myself. Can you check why it's not showing up?"
>
> — Sarah, RN

**#2**

> "I'm seeing patients from Riverside Community mixed into our Lakewood Memorial patient list. That shouldn't happen — we should only see our own patients."
>
> — Dr. Chen

**#3**

> "Some lab result dates show as 'Invalid Date' on the dashboard. It seems random — not all of them, just some. Makes it hard to review trends."
>
> — James, Lab Technician

Fix each bug and document what you found. Show us how you'd communicate this to the team — what broke, why, and how you tracked it down.

---

## Part B: System Design

Riverside wants to move from CSV batch exports to real-time data delivery. They'll send FHIR R4 Bundles via webhook as lab results are finalized — approximately 5,000 results per day, in payloads of 1–50 results each.

A sample payload is in `data/sample_webhook_payload.json`. Note that it includes a correction of a previously sent result — this is a regular occurrence, distinct from a duplicate delivery.

**Constraints:**

- Results must appear in the dashboard within 5 minutes of receipt
- The hospital may retry on timeout — same payload delivered multiple times
- The webhook endpoint must respond within 3 seconds (hospital's HTTP timeout)
- The system must be observable — ops needs to know when things go wrong
- Stack: Django, Celery, Redis, PostgreSQL
- Other hospitals will be onboarded in the future

**No code required.** Write a design document (1–2 pages) that would let another engineer on the team implement this.

We care about your reasoning, not just your conclusions.

---

## Submission

1. Push your solution to a private GitHub repo and share access
2. Make sure the repo includes your code changes and the design doc
3. Note any setup steps or assumptions in this README

We'll follow up with a live session to discuss your approach.

See README-YOGI.md for notes.