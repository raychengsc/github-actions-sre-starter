# GitHub Actions SRE Learning Starter

A minimal, production-style starter repository built to master **GitHub Actions**—designed for engineers coming from **GitLab CI/CD**, Kubernetes, Terraform, and Docker.

The application itself is intentionally tiny (Express + PostgreSQL + Jest) so you can spend 90% of your time experimenting with workflows, caching, security scanning, GHCR, reusable workflows, and environment gates.

---

## Pipeline Architecture

```mermaid
flowchart LR
    A["Trigger: push (main) / pull_request / workflow_dispatch"] --> B["Job 1: test\n(PostgreSQL service + npm cache + Jest + coverage artifact)"]
    B --> C["Job 2: build-and-scan\n(Docker Buildx + GHA cache + /live smoke test + Trivy scan)"]
    C -->|"only on push to main"| D["Job 3: push-image\n(GHCR login via GITHUB_TOKEN + push sha & latest tags)"]
    D -->|"workflow_call"| E["Job 4: deploy-production\n(reusable-deploy.yml + Environment gate)"]
```

### Quick GitLab CI → GitHub Actions Mapping

| GitLab CI/CD | GitHub Actions |
| --- | --- |
| `stages:` | `jobs:` + `needs:` DAG |
| `services: [postgres]` | `services: postgres:` |
| `cache:` | `actions/setup-node` (`cache: 'npm'`) & `type=gha` Docker cache |
| `artifacts:` | `actions/upload-artifact` / `actions/download-artifact` |
| `extends` / `!reference` / `include:` | `workflow_call` (reusable workflows) & composite actions |
| `CI_JOB_TOKEN` | `GITHUB_TOKEN` (scoped via `permissions:`) |

---

## Project Structure

```text
.
├── .github/workflows/
│   ├── ci.yml                  # Main CI/CD pipeline (test -> build/scan -> push -> deploy)
│   └── reusable-deploy.yml     # Reusable workflow with Environment gate & OIDC notes
├── src/
│   ├── app.js                  # Express API (/live, GET/POST /items)
│   ├── db.js                   # PostgreSQL pool & schema init
│   └── server.js               # HTTP entrypoint
├── tests/
│   ├── app.test.js             # Unit tests (no DB required)
│   └── integration.test.js     # Integration tests (PostgreSQL)
├── Dockerfile                  # Multi-stage Alpine image running as non-root `node`
├── .dockerignore
├── .gitignore
├── package.json
└── README.md
```

---

## Step-by-Step Setup & Verification

### 1. Run unit tests locally (optional)
```bash
npm install
npm run test:unit
```
*(Integration tests require a local PostgreSQL instance, or just let GitHub Actions spin it up for you!)*

### 2. Initialize Git and push to a new GitHub repository
Create an empty repository on GitHub (e.g., `github-actions-sre-starter`), then run:

```bash
git init -b main
git add .
git commit -m "chore: initial GitHub Actions starter"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

### 3. Configure the Production Environment gate (recommended)
In your GitHub repo:
1. Go to **Settings → Environments → New environment**.
2. Name it `production`.
3. Enable **Required reviewers** and add yourself.
4. Save. Now every `deploy-production` job pauses until you click **Review deployments → Approve**.

### 4. Verify each workflow run
1. Open the **Actions** tab in your repo.
2. Watch your first run on `main`:
   - `Test (Unit + Integration)` starts Postgres, waits for `pg_isready`, runs Jest, and uploads `coverage-report`.
   - `Build, Smoke Test & Trivy Scan` builds the image, curls `/live`, and scans for `CRITICAL`/`HIGH` CVEs.
   - `Push Image to GHCR` pushes `ghcr.io/<owner>/<repo>:sha-<commit>` and `:latest`.
   - `Deploy to Production` triggers `reusable-deploy.yml` and waits at the `production` environment gate (if configured).
3. Open a test branch & Pull Request to confirm `push-image` and `deploy-production` are **skipped** on PRs.
4. Test manual execution via **Actions → CI/CD Pipeline → Run workflow**.

---

## Troubleshooting Checklist

- **PostgreSQL port / readiness timing failures**
  - Ensure `services.postgres.ports` maps `5432:5432` and `DATABASE_URL` matches `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`.
  - Keep the `pg_isready` loop in place—containers can pass Docker startup before Postgres accepts TCP connections.
- **`GITHUB_TOKEN` fails pushing to GHCR (`403 Forbidden` / `permission_denied`)**
  - Verify `push-image` has `permissions: packages: write`.
  - Check **Repo Settings → Actions → General → Workflow permissions** is not blocking package writes.
  - Note: GHCR image names must be lowercase (`${{ github.repository }}` works if your username/repo are lowercase).
- **Trivy fails the build**
  - That is intentional for `CRITICAL` and `HIGH` fixable vulnerabilities (`exit-code: '1'`, `ignore-unfixed: true`).
  - Inspect the table output in the job log, update the base image (`node:20-alpine`) or vulnerable npm package, and re-run.
- **No `package-lock.json` error on `npm ci`**
  - `actions/setup-node` with `cache: 'npm'` and `npm ci` both require `package-lock.json` to be committed. Run `npm install` once locally and commit `package-lock.json`.

---

## 3 Progressive Next-Level Challenges

1. **Matrix Build & Test**: Update Job 1 (`test`) to use `strategy.matrix` across Node.js `18` and `20` (and optionally PostgreSQL `15` and `16`) with `fail-fast: false`.
2. **PR-Only Ephemeral Check / Preview**: Add a job gated by `if: github.event_name == 'pull_request'` that posts a sticky PR comment with the build status, coverage summary, or Trivy scan results (using `actions/github-script`).
3. **Automated Dependency Hygiene**: Add `.github/dependabot.yml` to automatically open weekly PRs for `npm`, `docker`, and `github-actions` updates—and watch your CI pipeline validate them automatically.

---

## Architecture Decision Records (ADR) — Interview Trade-offs

| Decision | What We Chose | Alternative | Why (Interview Talking Point) |
| --- | --- | --- | --- |
| **Cloud Authentication** | **AWS OIDC** (`id-token: write` + `aws-actions/configure-aws-credentials`) | Static `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` stored in GitHub Secrets | Short-lived, automatically rotated STS credentials scoped to a specific repo/branch/environment via IAM trust policy. Eliminates long-lived secret sprawl, rotation toil, and blast radius if a secret leaks. |
| **Workflow Token Scope** | **Explicit `permissions:` block** (`contents: read` at workflow level; `packages: write` only on `push-image`) | Default broad `GITHUB_TOKEN` permissions across all jobs | Enforces least privilege. If a test runner or third-party action in `test` or `build-and-scan` is compromised, the attacker cannot push malicious packages or write to the repo. |
| **Shift-Left Image Gate** | **Container smoke test (`/live`) + Trivy scan BEFORE `push-image`** | Build & push straight to `ghcr.io`, then scan or test in staging | Prevents broken or vulnerable (`CRITICAL`/`HIGH`) artifacts from ever entering the registry, reducing registry pollution, rollback risk, and downstream supply-chain exposure. |
| **Workflow Modularity** | **Reusable workflow (`reusable-deploy.yml` via `workflow_call`)** | Copy-pasting deploy YAML into every service workflow | Single source of truth for deployment logic, environment gates, and auditability (similar to GitLab CI `extends`/`include`). Enables platform teams to enforce guardrails centrally across many repos. |

<!-- PR trigger test -->
