# Exception Copilot — Backend Verification

**Verification date:** 2 December 2026

## Backend architecture

- Runtime: Node.js and Express.
- Persistence: Supabase.
- AI providers: Gemini and Ollama.
- Frontend integration: authenticated HTTP requests to the Express API.

## API surface

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/health | Backend health |
| POST | /api/auth/login | User login |
| GET | /api/auth/config | Authentication configuration |
| POST | /api/auth/recover | Account recovery |
| GET | /api/exceptions | Retrieve exceptions |
| GET | /api/exceptions/:code | Retrieve exception details |
| GET | /api/exceptions/:code/analysis/latest | Retrieve latest AI analysis |
| POST | /api/exceptions/:code/analyze | Generate and persist AI analysis |
| POST | /api/exceptions/:code/decision | Submit reviewer decision |

Exception routes require authentication and an authorized role. Decisions require reviewer or admin authorization.

## Atomic analysis persistence

AI analysis persistence uses the Supabase RPC function
`persist_exception_analysis`.

The function locks the associated exception row, validates its
status, and inserts the analysis within the database transaction.

This coordinates analysis persistence with the approval workflow,
which also locks the exception row.

Expected conflict behaviour:
- If approval commits first, a later analysis attempt is rejected.
- If analysis commits first, the approval workflow waits and then
  evaluates the latest persisted analysis.

The backend maps the expected database conflict to HTTP 409.

## AI safety boundary

1. The AI provider generates a recommendation.
2. The backend validates and persists the recommendation.
3. An authorized human reviewer makes the decision.
4. The backend executes the decision through its controlled workflow.

AI providers do not receive direct Supabase write access or direct
partner API access.

## Verification results

- Backend automated tests: 129 passed, 0 failed.
- Database analysis-persistence function and permissions: verified.
- Backend HTTP health endpoint: verified responding successfully.
- Browser exception retrieval: all four existing records retrieved.
- Existing AI analysis rendering: verified.
- Historical rejection workflow: previously exercised.

## Outstanding verification

- A real concurrent database transaction test remains outstanding.
- A fresh end-to-end analysis-to-review decision workflow requires
  a disposable pending exception in a test environment.
- The four currently inspected exceptions are already approved,
  resolved, or rejected. They should not be modified for this test.

## Verification principle

A passing automated test suite does not by itself establish that
every live browser workflow or concurrency scenario has passed.
Outstanding checks must be recorded separately and verified before
declaring backend completion.
