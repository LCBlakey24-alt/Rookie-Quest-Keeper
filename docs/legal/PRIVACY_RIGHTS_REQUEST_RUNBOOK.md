# Privacy rights request handling — engineering runbook

**Engineering review, 20 December 2026.** The operator still needs qualified advice, a verified contact route and a private operating process before expanding the beta.

Use the [processing inventory](PROCESSING_INVENTORY.md) to locate records and the [launch register](INTERNATIONAL_LAUNCH_READINESS.md) for operator actions.

## Purpose
Keeper users need a trustworthy way to request access, rectification, erasure, restriction, objection and portability. A request is **not** itself proof of identity, confirmation that an exemption applies, completed deletion, or fulfilment of any country-specific obligation.

## Intake and access safeguards
- Signed-in account holders can submit typed requests in **Account Settings → Privacy rights requests**.
- A request receives a reference, authenticated username, internal account identifier, category, optional description and submission time. The app avoids asking for IDs, birthdays, addresses or passwords in the request form.
- Users may view **only their own** requests and public status messages through `GET /api/privacy/requests`.
- A server-authorised administrator can access the queue at **Admin → Privacy Requests**, record internal notes and choose a review status. `require_admin` runs on every admin endpoint **before** any database read/write.
- Public responses use an allowlist: internal notes, moderator identity and other requesters' information are excluded. Private GET/POST/PATCH responses set `Cache-Control: private, no-store`.
- Creating a request is rate-limited to five per account per hour by the existing single-process limiter. This needs a shared store before multi-instance scaling.
- No request automatically exports data, contacts third-party processors or deletes an account.

## Account changes and private verification

- Keeper resolves the account identifier from the same server record used to validate the session. The requester and staff API responses omit this identifier. A later account with the same display name cannot claim the earlier account's identified requests.
- For an older request without an identifier, self-service history requires a matching account name, a registration before mandatory identity binding and a trustworthy registration time strictly earlier than submission. The most recent 100 matching names are checked. A missing item in this window never authorises disclosure. Use a verified private channel for any further history.
- Preserve older or ambiguous items in the restricted queue. Verify the person independently of their current handle before any disclosure. If access may have crossed accounts, record the facts and start the incident workflow below. Never reassign records by name alone.
- The admin API accepts the last reviewed `expected_updated_at` value, rejects stale changes with HTTP 409, retains omitted notes and preserves the first response timestamp. A stale client must refresh and review. Clients omitting the field cannot detect all outdated edits.
- Run `python -m pytest -q tests/test_privacy_rights_requests.py` from `backend/`. These in-memory cases run in the default suite. Keep external service and real-user data out of fixtures.

## Incident assessment

The operator should keep a private chronology including the awareness time, affected systems, categories and approximate numbers of people and records, containment, likely consequences and mitigations. Preserve necessary evidence securely. Exclude personal content, credentials and working links from GitHub. Distinguish a reproducible software fault from evidence of actual access.

For any applicable UK or EU GDPR processing, assess risk immediately. Where notification is required, notify the competent authority without undue delay and where feasible within 72 hours of awareness. Document any delay and supplement incomplete reports. If risk to people is high, consider applicable exceptions and communicate without undue delay in clear language. Keep the assessment and reasons even where notification is unnecessary. Check other applicable regulators and contractual deadlines with qualified support. Tracking a request or merging a patch does not complete incident handling.

See the [ICO breach guide](https://ico.org.uk/for-organisations/report-a-breach/personal-data-breach/personal-data-breaches-a-guide/) and [EDPB breach guidance](https://www.edpb.europa.eu/sme/assess-the-risks/data-breaches_en).

## Manual operator workflow — REQUIRED
1. Check the protected queue frequently; there is currently **no email notification or scheduled deadline monitor**. The operator must establish a reliable notification/triage workflow before opening worldwide registrations.
2. Identify the jurisdiction and request category. Determine the actual deadline and whether a formal identity check is reasonable and proportionate.
3. Where necessary, contact the requester through a **verified** communication channel. Never send personal exports or request identity documents using plain public status notes.
4. Locate relevant personal data: active DB, shared campaign membership, offline/cache state, uploads, analytics, support messages, backups and subprocessors. Exclude or redact other people's protected data where legally required.
5. Record actions and decisions privately, apply appropriate exceptions and data-retention holds, and respond without undue delay under applicable law. A marked status is not proof that the substantive request was fulfilled.
6. Only after completing the real response, set `responded` with an appropriately limited public status note. Confirm any response separately with identity-verified recipient.
7. Create a data-processing inventory, vendor deletion workflow, appeals mechanism and reviewed retention timetable.

## Remaining launch blockers
- Actual legal-operator identity, public contact and alternative request mechanism for people who cannot sign in.
- Documented identity-verification, jurisdiction-specific deadline and escalation process. E.g. GDPR/UK GDPR timeframes can require a response within a month, but don't hardcode that for every type or region.
- Secure export beyond the partial self-service download in **draft PR #880**. Do not promise that download meets every access or portability request.
- Automatic account deletion does not guarantee immediate removal from backups/third-party records; verified retention and legal audit obligations must be reconciled. This request collection is **not yet covered by an approved retention/purge policy**. Do not mark legal data retention as complete.
- Alerts/monitoring for pending requests, support staffing, private response channel, verifiable action receipts and accessibility review.
- Parent-managed accounts and adequate age assurance, plus global territorial rollout assessment.

## Sources for legal review
- European Commission individual requests: https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/dealing-requests-individuals_en
- UK ICO right of access: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/right-of-access/what-should-we-consider-when-responding-to-a-request/
- California CPPA: https://cppa.ca.gov/

Status: **partial technical implementation; operational launch blockers remain.** Deploying this workflow does not itself fulfil any request. No production account data was changed to build or test this flow.
