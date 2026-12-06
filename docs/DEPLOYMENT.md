# Docker, CI/CD and deployment

## 1. Run everything on one computer

```bash
docker compose up --build
```

Then open http://localhost:8080 (dashboard) and http://localhost:8080/api/v1/docs/ (API documentation).
Demo accounts: `docker compose --profile seed run --rm seed`, then see [TEST-ACCOUNTS.md](TEST-ACCOUNTS.md).

| Container | What it is |
|---|---|
| `web` | nginx: the dashboard's files, and the **single entry point** that sends `/api` to the servers |
| `server` | the API (Express). `--scale server=2` starts two copies, nginx shares the requests |
| `db` | PostgreSQL 17, with its own volume |
| `monitoring` (profile) | Uptime Kuma on http://localhost:3001 |

Each server copy applies the database migrations when it starts. They run as a normal user, not root.

## 2. The pipeline (`.github/workflows/ci.yml`)

Every push and pull request:

| Job | Checks |
|---|---|
| Server | ESLint (no warning), types, unit + API + tenant isolation tests on a real PostgreSQL, coverage at least 70 %, vulnerable packages |
| Web | ESLint, types, build, vulnerable packages |
| Docker | builds the images, starts the whole system with **two copies** of the API, seeds it and logs in through the gateway |
| Deploy | only on `main`, only when the three others passed |

Protect `main` on GitHub: Settings > Branches > require the three checks and one review.

## 3. First deployment on Render (once)

Write every value in `deploy/production.env` first (Notepad). Git never sends that file. Render takes it all at once: transitpro-api > Environment > **Secret Files**, file name `production.env`, paste the whole file. The server reads it at start (environment variables set in Render win over it).

1. **Database:** create a **new** PostgreSQL database for the live site. Do not reuse the development one: its demo passwords are written in this public repository.
2. **Email:** Render (free) blocks SMTP. Create a Brevo account, verify the project's Gmail address as a sender, create an API key.
3. **Render:** sign in with GitHub, New > Blueprint, choose this repository. Render reads `render.yaml` and asks for the values: database, email, Cloudinary, Notch Pay **test** keys, Google.
   - `WEB_URL` = the dashboard's address, for example `https://transitpro-web.onrender.com`
   - `CORS_ORIGINS` = the same address
   - If Render gave the API another name than `transitpro-api`, change the address in `render.yaml` (routes).
4. **GitHub:** Settings > Secrets and variables > Actions:
   - secrets `DEPLOY_HOOK_API` and `DEPLOY_HOOK_WEB` = the deploy hooks (Render > service > Settings > Deploy Hook)
   - variable `API_URL` = the API address Render shows (ours: `https://transitpro-api-yrvl.onrender.com`)
5. Run the pipeline again (Actions > CI/CD > Run workflow). From now on every merge into `main` deploys by itself.
6. **Demo accounts**, from your computer, with a password that is not in the repository:
   `SEED_PASSWORD="..." DATABASE_URL="..." npm run db:seed` (in `server/`). Give it to the lecturer with the report.
7. **Google sign-in:** add the dashboard's address to the authorised origins in Google Cloud Console.
8. **Notch Pay:** webhook address = `API_URL` + `/api/v1/payments/webhooks/notchpay`.
9. **Check the visitor's address:** log in, open Activity log. The address must be yours (whatismyip). If it is Render's, raise `TRUST_PROXY` by one; if it can be forged with an `X-Forwarded-For` header, lower it.
10. **Check live updates:** two browsers, register a parcel in one, the other must change by itself. If the static site holds the messages back, deploy the web container (`web/Dockerfile`) instead.

Secrets are typed in Render and GitHub only: never in a file, a chat or a screenshot.

**Railway instead of Render:** the same Dockerfiles work. Set "Wait for CI" in the service settings.

## 4. Service and deployment models

| Part | Service | Model | Why |
|---|---|---|---|
| API | Render web service (container) | PaaS | we give a container, the host runs, restarts and scales it |
| Dashboard | Render static site (CDN) | PaaS | files only, nothing to administer |
| Database | Managed PostgreSQL | DBaaS (PaaS) | backups and updates by the provider |
| Photos and documents | Cloudinary | SaaS | object storage with private files |
| Email | Brevo | SaaS | |
| Payments | Notch Pay | SaaS | |
| Code, CI/CD | GitHub | SaaS | |

**Deployment model: public cloud.** The agencies are small and spread over the country, they have no server room and no system administrator; the load changes a lot (holidays, start of school). A private cloud would cost more than they pay. A hybrid model becomes useful only if a law or a big client requires the data to stay in Cameroon.

## 5. Scalability and availability

- The API keeps no session in memory (signed cookie + database), so copies can be added behind the load balancer. Payments and payouts are settled exactly once even when two copies check them together.
- **Known limit:** live updates are kept in the memory of one copy. With several copies, a dashboard connected to another copy refreshes at its next request, not at once. The fix is a shared channel (Redis pub/sub or PostgreSQL LISTEN/NOTIFY).
- New versions start before the old one stops. The readiness check (`/api/health/ready`) includes the database, and a failed migration keeps the old version online.
- **Free plan:** one copy only, asleep after 15 minutes without a visit, about one minute to wake up. While asleep, waiting payments are not checked; they are when it wakes up.

### Disaster recovery

**RPO 24 hours** (at most one day of data lost), **RTO 4 hours** (back online).

| Event | What we do | Expected time |
|---|---|---|
| Bad version | Render > Rollback, or revert the merge | 10 min |
| API host down | Deploy the same image on Railway, change the address | 2 h |
| Database lost | Restore the last backup into a new database, change `DATABASE_URL` | 2 to 4 h |
| Secret leaked | Rotate it at the provider; a new `JWT_SECRET` logs everyone out | 30 min |

Files on Cloudinary are not in the database backup. Restore test: to be done once before the defence, with its date written here.

## 6. Monitoring

- **Logs:** one line per request (never cookies or bodies), errors, payments that fail. Render > Logs.
- **Metrics:** Render shows CPU, memory and response times; `/api/v1/health/ready` gives the database time and the running version.
- **Alerts:** Uptime Kuma checks the readiness address every minute and emails after 2 failures. Security: Activity log, filter Sign-in (failed log-ins are red).

## 7. Monthly cost (draft, 1 USD taken as 600 FCFA)

Hypothesis: 20 agencies, 60 branches, 300 staff, 10 000 customers. Prices to check on the providers' pages on the day of the report.

| Item | School demo | 20 agencies |
|---|---|---|
| API | 0 (free) | 2 copies x 7 USD = 8 400 FCFA |
| Dashboard | 0 | 0 |
| Database with backups | 0 | 20 USD = 12 000 FCFA (estimate) |
| Photos | 0 (free plan) | 0 to 53 400 FCFA (free plan, then about 89 USD; estimate) |
| Email | 0 (300 a day) | 5 400 FCFA (estimate) |
| Domain, monitoring | 0 | 1 000 FCFA (estimate) |
| **Total** | **0 FCFA** | **about 27 000 FCFA** (80 000 with paid photo storage) |

**Break-even:** 27 000 / 20 = **1 350 FCFA per agency per month** (4 000 FCFA with paid photo storage). Salaries are not included. The 10 % commission covers it alone from about 270 000 FCFA of sales a month on the whole platform (800 000 with paid photo storage).
