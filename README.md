# ParikshaHub

Event-driven examination management platform.

## Architecture
- React frontend (Vite)
- Application Service (port 4001)
- Examination Service (port 4002)
- Evaluation Service (port 4003)
- Asynchronous Scoring Worker
- PostgreSQL, RabbitMQ and Redis

## Prerequisites
- Node.js and npm
- Docker Desktop with Docker Compose
- PowerShell

## Local setup
1. Clone the repository.
2. Start infrastructure: `docker compose up -d`.
3. Run `npm install` in `frontend`, all three service folders, and `workers/scoring-worker`.
4. Create local `.env` files:
   - Each service needs `DATABASE_URL`, `RABBITMQ_URL`, and `PORT`.
   - Scoring worker needs `DATABASE_URL` and `RABBITMQ_URL`.
   - Use the local database and RabbitMQ credentials from `docker-compose.yml`.
5. Start services and frontend using `.\start-local.ps1`.
6. In a separate terminal, start the scoring worker:
   `cd workers/scoring-worker; npm run dev`.
7. Open http://localhost:5173.

## Health endpoints
- Application: http://localhost:4001/health
- Examination: http://localhost:4002/health
- Evaluation: http://localhost:4003/health
- RabbitMQ management: http://localhost:15672

## Automated scenarios
Run `.\tests\scenario-smoke.ps1` from the project root.

Scenarios covered:
- Scenario 1: Payment idempotency
- Scenario 2: Accessible seat allocation
- Scenario 4: Admit-card crash recovery
- Scenario 7: Hub upload resume and duplicate handling
- Scenario 10: Scoring and answer-key revision

Latest successful run: **15 passed, 0 failed**.

## Frontend verification
From `frontend`, run:
- `npm run build`
- `npm run lint`
- `npx playwright test`

Responsive tests cover 1440px, 768px and 375px widths.

## Implementation notes
- Admit-card processing records generated PDF paths; actual PDF file generation is not implemented.
- Hub upload stores chunk data as text placeholders, not actual scanned answer-sheet images.
- This project is intended to run locally; deployment is not required for this assessment.
