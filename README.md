# Secure CI/CD Pipeline (GitHub Actions)

A production-style **GitHub Actions CI/CD & Supply Chain Security** reference repository built with DevSecOps best practices—with direct parallels to **GitLab CI/CD**, Kubernetes, Terraform, and Docker.

The application itself is intentionally tiny (Express + PostgreSQL + Jest) so the spotlight stays on production CI/CD design, least-privilege security, supply-chain hardening, and real-world troubleshooting.

---

## Pipeline Architecture

```mermaid
flowchart LR
    T["Trigger:\npush (main) / pull_request / workflow_dispatch"] --> C["concurrency check\n(cancel stale runs)"]
    C --> S["Job 0: secret-scan\n(Gitleaks + fetch-depth: 0)"]
    C --> M["Job 1: test\n(Matrix: Node 20 & 22\nPostgres healthcheck + Jest)"]
    C --> B["Job 2: build-and-scan\n(Multi-stage Docker + wait-for-url\nComposite Action + Trivy + EOL gate)"]
    S --> P["Job 3: push-image (main only)\n(GHCR push + Cosign keyless OIDC\n+ SPDX SBOM artifact)"]
    M --> P
    B --> P
    P --> D["Job 4: deploy-production (main only)\n(reusable-deploy.yml\n+ Environment approval gate)"]
    S --> PR["Job 5: pr-comment (PR only)\n(Sticky CI summary bot)"]
    M --> PR
    B --> PR
```

### Quick GitLab CI → GitHub Actions Mapping

| GitLab CI/CD | GitHub Actions |
| --- | --- |
| `stages:` | `jobs:` + `needs:` DAG (parallel by default) |
| `services: [postgres]` | `services: postgres:` + `--health-cmd` |
| `cache:` | `actions/setup-node` (`cache: 'npm'`) & `type=gha` Docker cache |
| `artifacts:` | `actions/upload-artifact` / `actions/download-artifact` |
| `include:` job template | `workflow_call` (`reusable-deploy.yml`) |
| `!reference` script function | Composite Action (`.github/actions/wait-for-url/action.yml`) |
| `CI_JOB_TOKEN` | `GITHUB_TOKEN` (scoped via `permissions:`) |

---

## Project Structure

```text
.
├── .github/
│   ├── actions/wait-for-url/
│   │   └── action.yml              # Composite Action (reusable HTTP polling step)
│   ├── workflows/
│   │   ├── ci.yml                  # Main CI/CD + supply-chain security pipeline
│   │   └── reusable-deploy.yml     # Reusable workflow with Environment gate & OIDC notes
│   └── dependabot.yml              # Grouped weekly updates (npm, docker, github-actions)
├── src/
│   ├── app.js                      # Express API (/live, GET/POST /items)
│   ├── db.js                       # PostgreSQL pool & schema init
│   └── server.js                   # HTTP entrypoint
├── tests/
│   ├── app.test.js                 # Unit tests (no DB required)
│   └── integration.test.js         # Integration tests (PostgreSQL)
├── Dockerfile                      # Multi-stage Alpine image (patched, no npm/yarn, non-root)
├── .dockerignore
├── .gitignore
├── package.json
└── README.md
```

---

## Security & Supply-Chain Hardening Implemented

| Control | Implementation | Why It Matters |
| --- | --- | --- |
| **Action SHA Pinning** | All third-party actions pinned to full 40-char commit SHAs (with `# vX` comment) | Prevents mutable-tag supply-chain attacks; Dependabot updates SHAs automatically |
| **Least-Privilege `GITHUB_TOKEN`** | Workflow default `contents: read`; per-job opt-in (`pull-requests: read/write`, `packages: write`, `id-token: write`) | Minimizes blast radius if any runner step or action is compromised |
| **Secret Scanning** | `gitleaks/gitleaks-action` with `fetch-depth: 0` | Catches secrets leaked in current or previous commits |
| **IaC / Config Scanning** | `bridgecrewio/checkov-action` (`dockerfile,github_actions`) | Scans `Dockerfile` and workflow YAML for security misconfigurations |
| **Hardened Container Image** | Multi-stage `node:20-alpine`, `apk upgrade --no-cache`, strips unused `npm`/`npx`/`yarn`/`corepack`, `USER node` | Cuts attack surface and eliminates bundled package-manager CVEs |
| **Trivy + EOL Gate** | `exit-code: '1'`, `severity: 'CRITICAL,HIGH'`, `ignore-unfixed: true`, **`TRIVY_EXIT_ON_EOL: '1'`** | Prevents false negatives where an EOL base image reports 0 fixable CVEs |
| **Keyless Image Signing (Sigstore)** | `cosign sign` via GitHub OIDC (`id-token: write`) on immutable `@sha256:...` digest | Cryptographic provenance with zero static private keys, recorded in Rekor |
| **SBOM Generation** | `anchore/sbom-action` (`spdx-json`) uploaded as `sbom-spdx.json` artifact | Complete software bill of materials for audits and incident response |
| **Safe Composite Action** | Inputs passed via `env:` instead of direct `${{ inputs.* }}` interpolation in `run:` | Prevents shell/script injection attacks |
| **Dependabot Groups** | `.github/dependabot.yml` groups `github-actions` and npm `minor`/`patch` updates | Eliminates PR fatigue while isolating major app bumps for review |

---

## Setup & Verification

### 1. Run unit tests locally
```bash
npm install
npm run test:unit
```

### 2. Enable the Production Environment Approval Gate
1. Go to **Settings → Environments → New environment**.
2. Name it `production`.
3. Enable **Required reviewers** and add yourself.
4. Save—now `deploy-production` pauses until you click **Review deployments → Approve**.

### 3. Verify the Cosign Image Signature Locally
Install Cosign (`brew install cosign`). If your GHCR package is private, log in first using a GitHub Personal Access Token (`read:packages`):
```bash
docker login ghcr.io -u <your-github-username>
```
Verify the keyless signature against the exact workflow identity:
```bash
cosign verify \
  --certificate-identity="https://github.com/<owner>/<repo>/.github/workflows/ci.yml@refs/heads/main" \
  --certificate-oidc-issuer="https://token.actions.githubusercontent.com" \
  ghcr.io/<owner>/<repo>:latest
```

---

## Architecture Decision Records (ADR) — Interview Trade-offs

| Decision | What We Chose | Alternative | Why (Interview Talking Point) |
| --- | --- | --- | --- |
| **Cloud Authentication** | **OIDC** (`id-token: write`) for Sigstore / AWS STS | Static access keys / private signing keys in Secrets | Short-lived, automatically rotated credentials scoped by repository, branch, and workflow identity. Eliminates secret sprawl and rotation toil. |
| **Workflow Token Scope** | **Explicit `permissions:` block** (`contents: read` default; per-job opt-in) | Default broad `GITHUB_TOKEN` permissions | Enforces least privilege so compromised test or build steps cannot push packages or alter PRs. |
| **Action Versioning** | **Full 40-char commit SHA pinning** + Dependabot | Mutable tags (`@v4`, `@master`) | Immutable commit hashes block upstream tag hijacking while Dependabot keeps updates automated. |
| **Shift-Left Image Gate** | **Smoke test + Trivy (`TRIVY_EXIT_ON_EOL=1`) BEFORE push** | Push straight to registry, scan later | Stops broken, vulnerable, or EOL artifacts from entering `ghcr.io`. |
| **Image Signing** | **Cosign Keyless (Fulcio + Rekor)** on `@sha256` digest | Static GPG/Cosign key pair on mutable `:latest` tag | Ephemeral private key lives only in RAM and disappears after signing; Rekor proves the signature happened while the short-lived cert was valid. |
| **Modularity** | **Composite Action** (steps) + **Reusable Workflow** (jobs) | Duplicated YAML across jobs/repos | Composite actions reuse step logic inside a job (DRY, safe `env:` inputs); reusable workflows enforce full job lifecycles and Environment gates centrally. |
| **PR Feedback** | **Sticky PR Comment Bot** (`<!-- ci-sticky-comment -->`) | New comment per push | Keeps PR discussions readable by updating a single summary table in place. |

---

## Troubleshooting Checklist

- **Gitleaks `403 Resource not accessible by integration` on PRs**
  - Add `pull-requests: read` to the `secret-scan` job's `permissions:` block so it can list PR commits via the GitHub API.
- **GHCR `denied: installation not allowed to Read organization package`**
  - Verify `push-image` has `permissions: packages: write` and check **Settings → Actions → General → Workflow permissions**.
- **Trivy passes on an old EOL base image (0 vulnerabilities)**
  - `ignore-unfixed: true` hides vulnerabilities on unsupported OS versions. Keep `TRIVY_EXIT_ON_EOL: '1'` enabled to catch EOL images.
- **PostgreSQL flaky `ECONNREFUSED`**
  - Container `running` ≠ database accepting TCP connections. Keep both `services.postgres.options` (`--health-cmd`) and the `pg_isready` wait loop (analogous to Kubernetes `readinessProbe`).
- **Docker Hub `connection reset by peer` during build**
  - Transient CDN/network flake—use **Re-run failed jobs**. In enterprise environments, mitigate with a pull-through registry cache (e.g., ECR / Harbor).
