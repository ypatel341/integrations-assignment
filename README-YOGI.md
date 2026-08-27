# Part A: Bug Investigation

## Problem 1:
> "Patient Martinez's allergy list shows 'No known allergies' but she definitely has a penicillin allergy — I documented it myself. Can you check why it's not showing up?"
>
> — Sarah, RN

Problem: The problem is in `serializers.py`. In that file, we loop over the allergies list, and any allergy without an explicit `criticality` value hit a `continue` and was silently skipped. 

Debugging Steps: I first made a GET request to the patient via `localhost:8000/api/teams/lakewood-memorial/patients/3/` and noticed penicillin was not coming up in the allergies array — that ruled out a front-end issue. I traced the backend code to the serializer and printed the allergies inside the loop to see which records were being skipped.

Solution: I removed the `continue` check so allergies without a criticality value are no longer suppressed. The frontend presents a `—` when criticality is unavailable. In a working setting, I would follow up with the clinical or product team to confirm how missing criticality should be displayed.

## Problem 2:
> "I'm seeing patients from Riverside Community mixed into our Lakewood Memorial patient list. That shouldn't happen — we should only see our own patients."
>
> — Dr. Chen

Problem: The routes capture the team slug, but the views were using `Patient.objects.all()`, so the query returned every patient regardless of team.

Debugging: I accidentally typed an incorrect slug in the URL and still got all of the results back. That was the tell — the slug clearly wasn't being used — so I looked at the views behind the routes and found the unfiltered `Patient.objects.all()`.

Solution: I added a team-slug filter to `PatientListView`, `PatientDetailView`, and `LabResultListView` so each endpoint only returns data belonging to the team in the URL. This also prevents a patient from another team from being accessed by placing their ID inside a Lakewood URL.

## Problem 3:
> "Some lab result dates show as 'Invalid Date' on the dashboard. It seems random — not all of them, just some. Makes it hard to review trends."
>
> — James, Lab Technician

Problem: The `formatDate` util only handled `effectiveDateTime`. FHIR allows an Observation's effective time to use different representations — most of our results use `effectiveDateTime`, but some were coming through as `effectivePeriod.start`, which formatted as `Invalid Date`.

Debugging Steps: Debugging Steps: I followed the `PatientDetail.tsx` and noticed it took in `result.observation_data`, a console.log inside the PatientDetails for the object revealed the incorrect mapping.

Solution: Updated to handle both formats and added an additional way to handle the edge case of not having/malformed effect date. *alternative: render the serializer's effective_date; chose the local fix to display FE capability*

> **Testing note:** Given the one-hour timebox, I manually verified each fix against the reported patient data. With additional time, I would add automated regression coverage for allergies without a criticality value, cross-team patient access, and Observations using `effectivePeriod.start`.

# Part B: System Design
## Overview

Riverside will send FHIR R4 Bundles containing 1–50 finalized or corrected lab results. The endpoint must respond within three seconds, and accepted results must appear in the dashboard within five minutes. The design will durably accept each delivery, acknowledge it quickly, and process it asynchronously using idempotent workers. The design breaks down into four areas: 

1) Webhook response handling
2) Queuing messages for processing
3) Data reconciliation
4) Logging/Observability

## Webhook response
This is the entry point Riverside will send data to:
`POST /api/integrations/riverside-community/fhir/`

```
Headers:
X-Webhook-Timestamp: 1787864400
X-Webhook-Signature: sha256=<signature>

Body:
FHIR R4 Bundle containing 1–50 Observation resources
```

The request is authenticated by verifying `X-Webhook-Signature` — an HMAC over the raw body with a shared secret — and rejecting requests whose `X-Webhook-Timestamp` falls outside a short window (replay protection). Once authenticated, we validate the JSON syntax and basic FHIR Bundle fields, calculate a payload hash, and insert the raw Bundle into a `WebhookDelivery` table:

- id: UUID
- integration_id: FK -> HospitalIntegration
- payload: JSONB
- payload_hash: string
- status: RECEIVED | PROCESSING | COMPLETED | PARTIAL | FAILED
- entry_count: integer
- processed_count: integer
- failed_count: integer
- attempt_count: integer
- received_at: timestamp
- started_at: timestamp, nullable
- processed_at: timestamp, nullable
- last_error: text, nullable

`UNIQUE(integration_id, payload_hash)`

After the Bundle has been committed to PostgreSQL, the endpoint enqueues its `delivery_id` and returns `202 Accepted`. If publishing to Celery fails, the delivery remains in `RECEIVED` and a scheduled recovery task will enqueue it. The two failure paths at the storage step are deliberately different: if the Bundle genuinely cannot be stored, the endpoint returns a non-2xx response so Riverside retries; on a payload-hash conflict — a retry of a payload we already have — the endpoint instead returns `202` with the existing delivery id, so duplicate deliveries are acknowledged rather than retried forever.

## Queuing messages for processing
Once the `WebhookDelivery` has been committed and the endpoint has enqueued the `delivery_id`, a Celery worker loads the stored Bundle and passes it to the reconciliation process. Each delivery ends in one of `COMPLETED`, `PARTIAL`, or `FAILED`. 

```
{
  "delivery_id": "<uuid>"
}
```

Transient failures are retried with exponential backoff; permanent validation failures are not retried. By setting `acks_late=True`, we delay acknowledgement so Celery can redeliver a task if the worker crashes mid-processing. This gives us:

1) Only the `delivery_id` goes into Redis
2) PostgreSQL stores the durable payload
3) Workers safely tolerate redelivery
4) Stuck deliveries will be recoverable


## Data reconciliation
This stage handles deduplication, corrections, and safely inserting new Observation records. 

Each Observation will be first validated for the fields required by the application, including its identifier, patient reference, status, observation code, effective date and a supporting FHIR value. Each Observation will be processed in its own database transaction so that any one invalid entry does not prevent the remaining Bundle entries from being processed. If the patient cannot be resolved, the entry is marked as failed for manual review so we do not create cross-hospital results and stay within the scope of the Riverside integration. 

The existing ingestion code (`fhir.py:83` — `accession_number=accession`) uses the accession number alone to look up and update results. That key must be scoped per hospital integration — otherwise two hospitals using the same accession format could silently overwrite each other's results:

Constraint: `UNIQUE(integration_id, accession_number)`

The FHIR resource ID should not be used as the logical result identifier. In sample_webhook_payload.json, the original result uses obs-101, while its correction uses obs-101-corrected. Both contain the same Riverside accession number, RC-2026-044871.

Important callout for reconciliation: `corrected` supersedes `final`, and versions are ordered by `issued` when it is available. A delayed `final` that arrives after a correction must not downgrade the existing corrected result — unless the hospital advises otherwise.

If no `LabResult` exists for the integration and accession number, the worker will create one. Each accepted update also creates an immutable `LabResultVersion`. If the Observation hash has already been recorded, it will be treated as a duplicate. A corrected result will create a new version and update the current `LabResult`. A delayed final result will not overwrite an existing corrected result.

```
Sample:

LabResult
- id: UUID
- integration_id: FK -> HospitalIntegration
- patient_id: FK -> Patient
- accession_number: string
- test_code: string
- status: string
- value: normalized result value
- unit: nullable string
- effective_at: timestamp
- issued_at: nullable timestamp
- observation_data: JSONB

UNIQUE(
  integration_id,
  accession_number
)

LabResultVersion
- id: UUID
- lab_result_id: FK -> LabResult
- delivery_id: FK -> WebhookDelivery
- source_resource_id: string
- observation_hash: string
- status: string
- value: normalized result value
- unit: nullable string
- effective_at: timestamp
- issued_at: nullable timestamp
- raw_observation: JSONB
- received_at: timestamp

UNIQUE(
  lab_result_id,
  observation_hash
)
```

> **Assumption:** this design assumes Riverside’s accession number uniquely identifies a result within an integration. This should be confirmed during onboarding; if one accession can represent multiple tests, `test_code` should also be included in the logical key.

## Logging and observability
Structured logs should include the delivery ID, hospital ID, processing status, and entry count — without logging patient names or other unnecessary PHI.

Metrics should include:

- Webhook response time and HTTP failures
- Age and depth of the Celery queue
- End-to-end time from receipt to dashboard availability
- Processed, duplicate, corrected, retried, and quarantined results
- Unknown-patient and validation failures

Ops should be alerted before the five-minute requirement is breached, based on the oldest unprocessed delivery. Operators should also be able to inspect and replay quarantined deliveries after resolving the underlying problem.

## Footnotes
**Future integrations** — `HospitalIntegration` will store each hospital’s credentials, team association, accession identifier system, and mapping configuration. The ingestion pipeline remains shared, while hospital-specific configuration controls authentication and identifier resolution.

**Volume** — at approximately 5,000 results per day, Django, Celery, Redis, and PostgreSQL should comfortably handle the expected volume while allowing the queue to absorb short bursts.