# Backend: Database, Security, and the Job-Matching Pipeline

This picks up where the Phase 1 web app scaffold left off. Everything in
`job-platform-web/` today runs on mock fixtures — this document, plus
four new files added to that same project (`prisma/schema.prisma`,
`src/lib/encryption.ts`, `src/lib/scoring.ts`, `src/lib/job-filters.ts`),
is the real backend those fixtures stand in for. None of it is wired
into the running app yet — there's no Postgres instance to wire it
into — but it's real, correct, usable code, not just description.

---

## 1. Database Schema

One relational database (Postgres), with `pgvector` enabled for
embeddings rather than a separate vector database — at this scale
(thousands to low millions of postings, not hundreds of millions),
running vector search inside Postgres avoids operating a second
database system for no real performance benefit. That's a call worth
revisiting later (see the original architecture doc's §3.4), not one
worth making now.

The full schema is in `prisma/schema.prisma`. The shape of it:

```
User ──1:1── Profile          (name, location, job preferences)
  │
  ├──1:1── EeoResponse        (separate model — see §2)
  │
  ├──1:N── Resume             (file ref + parsed skills + embedding)
  │
  ├──1:N── Application        (links User + JobPosting)
  │
  └──1:N── CvDraft            (the before/after diff for one job)

JobPosting                    (title, requirements, embedding)
  └──1:N── Application
```

**Why `Resume` and `JobPosting` both carry an `embedding` column.**
Matching a CV against a job is fundamentally "how close are these two
pieces of text in meaning" — that's what the embedding vector encodes.
Both sides get embedded once (on resume upload, and on job ingestion)
and stored, so a search doesn't have to re-embed anything at query
time — it just compares vectors that already exist.

**Why `requiresCitizenship` and `employmentType` live directly on
`JobPosting`.** These are the two onboarding-collected preferences that
need to become *hard* SQL filters (§3) rather than soft ranking signals
— a contractor role shouldn't show up at all for someone who only wants
full-time, regardless of how well it scores. Modeling them as real
columns (not something inferred from `rawText` at query time) is what
makes that filter fast and reliable.

**`Unsupported("vector(1536)")`.** Prisma doesn't have a first-class
vector type in its stable API yet, so the schema declares the column
via `Unsupported(...)` and reads/writes to it happen through raw SQL
(`$queryRaw`) rather than the normal Prisma client methods — shown in
§3. 1536 dimensions matches OpenAI's `text-embedding-3-small` and
similar-sized models; adjust to whatever embeddings provider you
actually pick (see the `.env.example` note on Voyage AI vs. OpenAI).

---

## 2. Security & Encryption

### 2.1 What needs protecting, and how

| Data | Protection | Where |
|---|---|---|
| Passwords | Hashed (argon2id), never encrypted — hashing is one-way on purpose | `User.passwordHash` |
| Address, phone | Field-level envelope encryption | `Profile.addressEncrypted` / `.phoneEncrypted` |
| EEO self-ID (race, gender, veteran/disability status) | Field-level envelope encryption, **and** its own table | `EeoResponse.*Encrypted` |
| Resume files | SSE-KMS at the S3 bucket level, never a public object, short-TTL signed URLs for access | `Resume.fileUrl` (object key only, not a public path) |
| Session tokens | Signed, `httpOnly` + `secure` + `sameSite`, short expiry | `Session` table + cookie |
| Third-party credentials (Phase 3, Mode B) | Vault-managed, per-job dynamic secrets — see the original architecture doc §2.1-2.2 | Not in this schema; lives in Vault, not Postgres |

**Passwords are hashed, everything else sensitive is encrypted — those
are different tools for different problems.** A password only ever
needs to be *checked*, never read back out, so a one-way hash
(argon2id, not bcrypt if you have the choice — better resistance to
GPU-cracking) is strictly better: even a full database leak reveals
nothing usable. Address, phone, and EEO data need to be *read back* by
the application (to display, to fill in a form, to populate a cover
letter), so they have to be reversible — that's encryption, not
hashing.

### 2.2 Envelope encryption, concretely

`src/lib/encryption.ts` implements this for real, in Node's built-in
`crypto` module (AES-256-GCM) — not pseudocode:

```ts
export function encryptField(plaintext: string): EncryptedField {
  const dataKey = randomBytes(32);          // fresh key, this field only
  // ... encrypt plaintext with dataKey ...
  const { wrapped, iv } = wrapDataKey(dataKey); // wrap dataKey with the master key
  return { ciphertext, iv, wrappedKey: wrapped, wrappedKeyIv: iv };
}
```

The point of wrapping a *per-field, single-use* data key with a master
key (rather than encrypting every field directly with one shared key)
is blast radius: if one wrapped key ever leaks decrypted, it exposes
exactly one field's value — not every encrypted row in the database.
The master key itself never touches application memory in production;
`wrapDataKey`/`unwrapDataKey` are explicitly marked as a **local-dev
stand-in** in the file — swap their bodies for real AWS KMS (or GCP/
Azure equivalent) `Encrypt`/`Decrypt` calls, and nothing else in the
file, or any of its callers, needs to change.

### 2.3 Why EEO data gets its own table, not just its own columns

`EeoResponse` is a separate Prisma model from `Profile`, with every
field encrypted, for one reason: **an ordinary "load this user's
profile" query should be structurally incapable of returning race,
gender, or disability data**, not just conventionally choose not to
select those columns. Putting it in a different table means a
`Profile.findUnique()` call never touches it at all — there's a real
join required to reach it, which is also where you'd put a stricter
row-level security policy or a separate audit-logged access path in
production. This is a modeling decision, not just a security policy
written in a document somewhere.

### 2.4 Transport and session security

- TLS everywhere (this is table stakes, not a differentiator).
- Session cookie: `httpOnly`, `secure`, `sameSite=lax`, short expiry,
  backed by a real `Session` row (so a session can be revoked
  server-side — a JWT alone can't be un-issued before it expires).
- Rate limiting on `/api/*` per user/IP, and separately on any endpoint
  that touches the encryption layer (repeated failed
  decrypt attempts are themselves a signal worth alerting on).

---

## 3. The Filtering & Scoring Pipeline

This is the concrete answer to "how does a job get shown, with which
filters, and what score against the uploaded CV" — the same question,
worked all the way through.

### 3.1 Two passes: hard filters, then ranking

```
                    ┌─────────────────────────┐
Onboarding prefs ──▶│  buildJobPostingWhere()  │──▶ Prisma WHERE clause
+ search bar terms  │  (job-filters.ts)        │
                    └─────────────────────────┘
                                │
                                ▼
              SELECT * FROM job_postings
              WHERE <that clause>
              ORDER BY embedding <=> $cvEmbedding   -- pgvector cosine distance
              LIMIT 50
                                │
                                ▼
                    ┌─────────────────────────┐
                    │  computeMatchScore()     │──▶ 0-100 per posting
                    │  (scoring.ts), cheap pass│    (embedding + skills only)
                    └─────────────────────────┘
                                │
                     take top 10-20 by score
                                │
                                ▼
                    ┌─────────────────────────┐
                    │  computeMatchScore()     │──▶ refined 0-100
                    │  refined pass, +1 LLM    │    (this is what's shown)
                    │  call per shortlisted job│
                    └─────────────────────────┘
```

**Filters are hard, not scored.** `hideRestrictedCitizenshipJobs`,
`employmentTypes`, and `applyScope`/`applyCountries` all become `WHERE`
conditions in `buildJobPostingWhere()` (`src/lib/job-filters.ts`) —
a contract role for someone who only wants full-time doesn't show up
*at all*, it isn't just ranked lower. That distinction matters: a
citizenship restriction the user can't meet isn't a "weaker match," a
job search built for people, not portals, shouldn't waste anyone's time
recommending a role they're legally unable to take.

**pgvector does the filter and the similarity search in one query.**
Because `requiresCitizenship`/`employmentType`/`country` are real
columns, Postgres can apply the `WHERE` clause and the `ORDER BY
embedding <=> $vector` nearest-neighbor search together, using an index
on the embedding column (`ivfflat` or `hnsw`) — there's no separate
"filter in the app, then search a vector index" round trip.

### 3.2 The score itself: three signals, two tiers

`src/lib/scoring.ts` implements this exactly:

1. **Embedding similarity** — `1 - cosineDistance`, scaled to 0-100.
   Captures overall semantic closeness between the CV and the JD.
2. **Skill overlap** — literal, case-insensitive matching between the
   CV's parsed skill list and the posting's `requiredSkills`. Catches
   the specific, concrete gaps (this is also what feeds the
   matched/missing tags already shown in `JobCard`).
3. **LLM adjustment** (optional, only computed for the shortlist) — one
   model call comparing CV and JD in more depth than embeddings or
   keyword matching can manage alone (e.g. recognizing "led a
   cross-functional team" as relevant to a JD asking for "stakeholder
   management," which neither of the first two signals would catch).

```ts
// cheap pass — every filtered candidate
score = round(embeddingScore * 0.6 + skillScore * 0.4)

// refined pass — top 10-20 only
score = round(embeddingScore * 0.45 + skillScore * 0.35 + llmAdjustment * 0.2)
```

**Why two tiers, not one LLM-scored pass over everything.** An LLM call
per posting, per search, across an entire filtered result set, is slow
and expensive at any real volume — this is the same cost lever called
out in the original architecture doc's §3.2 (reserve the expensive
model for the shortlist a person will actually see, not the whole
candidate pool). The cheap pass is pure math (a vector distance
comparison plus a set intersection) and can run over thousands of
postings in milliseconds; the refined pass runs the expensive step
exactly 10-20 times per search, not once per posting in the database.

### 3.3 Where the CV's skill list and embedding actually come from

Both get produced once, at resume-upload time, not recomputed per
search:

1. User uploads a resume (`/onboarding/resume` today, mocked; a real
   upload endpoint storing to S3 in production).
2. The LLM orchestration service (architecture doc §1.5) extracts a
   structured skill list from the resume text — this is what
   `/api/cv/parse` is a placeholder for.
3. The resume's full text gets embedded via the embeddings provider
   (Voyage AI or OpenAI — see `.env.example`) and stored on
   `Resume.embedding`.
4. Both the skill list and the embedding get reused for every search
   that user runs afterward, until they upload a new resume.

---

## 4. Migrating `/api/jobs` from mock to real

The current route (`src/app/api/jobs/route.ts`) filters a 4-item
in-memory array. The real version, once `DATABASE_URL` points at a
provisioned Postgres+pgvector instance:

```ts
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const role = searchParams.get("role") ?? undefined;
  const location = searchParams.get("location") ?? undefined;

  const profile = await getSignedInUserProfile(request); // or null if signed out
  const resume = profile && (await getActiveResume(profile.userId));

  const where = buildJobPostingWhere(
    profile ?? DEFAULT_PREFERENCES,
    { role, location }
  );

  if (!resume) {
    // Signed-out or no resume yet — filters still apply, just no score.
    const jobs = await prisma.jobPosting.findMany({ where, take: 50 });
    return NextResponse.json({ jobs });
  }

  // pgvector distance + WHERE in one query — see §3.1.
  const candidates = await prisma.$queryRaw`
    SELECT *, (embedding <=> ${resume.embedding}::vector) AS distance
    FROM "JobPosting"
    WHERE ${Prisma.raw(compileWhereToSql(where))}
    ORDER BY distance ASC
    LIMIT 50
  `;

  const scored = candidates
    .map((job) => ({
      ...job,
      matchScore: computeMatchScore({
        embeddingDistance: job.distance,
        cvSkills: resume.parsedSkills,
        requiredSkills: job.requiredSkills,
      }),
    }))
    .sort((a, b) => b.matchScore - a.matchScore);

  const shortlist = scored.slice(0, 20);
  const refined = await Promise.all(
    shortlist.map(async (job) => ({
      ...job,
      matchScore: computeMatchScore({
        embeddingDistance: job.distance,
        cvSkills: resume.parsedSkills,
        requiredSkills: job.requiredSkills,
        llmAdjustment: await getLlmAdjustment(resume, job), // 1 call each
      }),
    }))
  );

  return NextResponse.json({ jobs: refined });
}
```

`compileWhereToSql` (translating a `Prisma.JobPostingWhereInput` into
raw SQL for the `$queryRaw` call) isn't written here — it's genuinely
fiddly plumbing specific to whichever query-building approach you end
up with, and not worth guessing at without the real Postgres instance
in front of it to test against. Everything upstream and downstream of
that one function is real, tested-by-reading-the-code logic.

---

## 5. What's real now vs. what still needs infrastructure

| Piece | Status |
|---|---|
| `prisma/schema.prisma` | Real, complete schema — needs a provisioned Postgres with `pgvector` enabled to actually run against |
| `src/lib/encryption.ts` | Real, working AES-256-GCM envelope encryption — needs a real KMS swapped in before production use (marked in the file) |
| `src/lib/scoring.ts` | Real, complete scoring logic — needs real embeddings/skill data to score anything meaningful |
| `src/lib/job-filters.ts` | Real, complete filter-building logic — needs the Prisma client generated against the schema above to type-check (`npx prisma generate`) |
| `/api/jobs`, `/api/cv/parse`, onboarding actions | Still mocked fixtures — §4 is the concrete migration target, not yet wired in |

Nothing here breaks the app you can currently run with `npm run dev` —
these are additive files sitting alongside the working mock version,
ready for the point where Postgres actually exists to point them at.
