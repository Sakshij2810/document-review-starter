# Document Review Starter

A minimal runnable monorepo for the PDF extraction + human review assignment.

## Included
- Express + TypeScript API (`/health`)
- React + Vite + TypeScript UI
- PostgreSQL + Redis Docker Compose services
- BullMQ queue connection scaffold
- Environment variable template

## Requirements
- Node.js 20+
- Docker Desktop (optional, for PostgreSQL and Redis)

## Run

```bash
npm install
cp .env.example .env
docker compose up -d
npm run dev
```

Open:
- Frontend: http://localhost:5173
- API health: http://localhost:4000/health

The server starts without requiring database or Redis connections. Infrastructure is available for the next implementation step.

## Project structure

```text
backend/
  src/
    config/
    routes/
    app.ts
    server.ts
    queue.ts
frontend/
  src/
    App.tsx
    main.tsx
```

## Next implementation steps
1. Add PostgreSQL schema and migrations for documents, versions, extracted values, reviews, and outbox events.
2. Implement PDF upload and text extraction.
3. Add BullMQ worker + persistent job recovery.
4. Add LLM structured extraction and evidence quote verification.
5. Add review/correction and version carry-over APIs.
6. Connect the UI to the API and add progress polling.
