# Backend

NestJS API server + BullMQ workers for job discovery.

## Setup

```bash
cd backend
npm install

# Copy env file
cp .env.example .env
# Edit .env with your DATABASE_URL

# Run Prisma migrations
npx prisma generate
npx prisma db push

# Start Redis (required for workers)
# redis-server
```

## Run

```bash
# API server (port 3001)
npm run dev

# Worker (separate terminal)
npm run worker
```

## Trigger discovery

```bash
curl -X POST http://localhost:3001/api/jobs/discover
```

## Query jobs

```bash
curl http://localhost:3001/api/jobs?location=mexico&limit=20
```
