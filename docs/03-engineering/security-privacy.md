# Security & Privacy

Small surface by design; keep it that way.

- **No PHI, structurally.** Inputs are drug/indication/context strings; sources are public literature. Guardrail anyway: context field capped at 200 chars with UI copy "do not enter patient information"; runs are about molecules, not people.
- **API keys server-side only** (M1 fixes M0's client-side call). Keys in env/secret store, never in repo; separate keys per environment.
- **Auth:** M1 single-user (one shared password on the app: server-rendered login page, HttpOnly/Secure/SameSite=Lax session cookie whose value is an HMAC derived from the password, per-IP attempt limit on `POST /login`; a Basic header is still accepted for scripted clients). M3 share links are unguessable tokens, read-only, revocable; map owner list requires login (magic link — no passwords stored).
- **Rate limiting:** per-IP on `POST /runs` (runs are expensive); NCBI etiquette per their policy (tool name + contact email in requests).
- **Data retention:** raw source responses 30 days; runs and gold sets indefinitely (they're the asset); feedback submissions tied to run id only.
- **Dependency floor:** lockfiles committed, `npm audit` in CI, no telemetry/analytics beyond server logs in M1–M3.
- **License posture:** PubMed metadata/abstracts usage per NCBI terms; store abstracts for processing, render titles/metadata + link out — do not republish full abstracts on share views.
