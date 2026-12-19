# ParikshaHub Solution Design

## Architecture
Three REST services communicate using RabbitMQ events. PostgreSQL provides persistent storage.

## Services
- Application Service: applications and idempotent payments.
- Examination Service: accessible seat allocation, admit-card jobs and hub uploads.
- Evaluation Service: answer keys, normalization, scoring and revisions.
- Scoring Worker: asynchronous scoring and audit records.

## Reliability
- Database unique constraints prevent duplicate operations.
- Transactions protect related updates.
- Row locks coordinate concurrent allocation and worker processing.
- Stale jobs can be reclaimed after worker crashes.
- Duplicate upload chunks are not counted twice.
- Scoring revisions preserve original results.

## Messaging
RabbitMQ distributes application and scoring events.

## Verification
Automated scenarios 1, 2, 4, 7 and 10 passed: 15 checks, 0 failures.

## Limitations
Actual admit-card PDF generation and binary answer-sheet image storage are not implemented.
