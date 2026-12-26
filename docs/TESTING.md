# Tests

## Run them

The API tests use a real PostgreSQL of their own. They **empty** it, so they refuse any database that is not on your machine.

```bash
docker compose --profile test up -d test-db
cd server && npm ci && npx prisma generate
npm run lint
npm run test:coverage
```

Another local PostgreSQL: set `TEST_DATABASE_URL` (its name must contain "test").
Nothing leaves your computer: emails are not sent and Notch Pay is played by `test/fake-notchpay.ts`.

## What exists

| File | Level | What it proves | Requirements |
|---|---|---|---|
| `test/unit/rules.test.ts` | Unit | prices, codes, operators, webhook signature, input rules, email escaping | FR-PAR-02, FR-PAR-03, FR-FIN-02, NFR-SEC-01 |
| `test/api/platform.test.ts` | API | accounts, sessions, agencies, documents, audit log, versions, errors, OpenAPI | FR-AUT-*, FR-AGY-01 to 08, NFR-SEC-*, NFR-API-01 |
| `test/api/parcels.test.ts` | API, integration | the whole parcel journey, wrong orders and persons, weight, codes, escrow, claims | FR-PAR-01 to 14, FR-FIN-01 to 06 |
| `test/api/money.test.ts` | API, integration | balance, withdrawals (three at the same second), transfers, badge, platform money, Notch Pay callback | FR-FIN-02, 04, 05, 07 to 10, FR-AGY-09 |
| `test/api/isolation.test.ts` | API | agency B never reads or changes anything of agency A | NFR-ISO-01 |

Result on 30 November 2026: **97 tests pass**, lines 96 %, branches 85 % of the business logic (the pipeline refuses below 70 %). Coverage report: `server/coverage/index.html`, or the artifact of the pipeline run.
Not counted: Booking, Fleet and HR, whose services are not written yet. Their owners add tests with their code.

Load test: `load/k6.js`, or GitHub > Actions > Load test. The 200-user Docker run is not available in this environment because Docker and k6 are not installed. Do not report a pass or a performance bottleneck until it is run against the Docker stack.

## Still to do for the exam

- Test plan (IEEE 829) and the full traceability matrix
- The load test report with 200 users (after running the Docker stack)
- One reviewed pull request per member, with the checklist of `.github/pull_request_template.md`
- UAT with three real users of an agency and the validation report
