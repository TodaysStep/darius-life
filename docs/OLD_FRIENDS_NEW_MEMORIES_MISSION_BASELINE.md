# Old Friends, New Memories — Trust Mission Baseline

**Recorded:** 2026-12-03  
**Mission route:** `https://darius.life/findthetime`  
**Mission posture:** trust and complete journeys; do not add features merely to show activity.  
**Status:** baseline inspection recorded; implementation and constitutional completion not yet established.

## Authority and source limits

- The founder has commissioned the mission and instructed the implementation foreman to continue until constitutional completion.
- The full current PosterityOS Implementation Contract has **not** been recovered in this inspection. A short implementation directive and this mission instruction are not substitutes for that canonical contract.
- The Heard Steward interface inspected so far supports reading office information but did not expose an authorized commissioning action. No steward has been commissioned, no consensus has been received, and no Constitutional Review has occurred.
- Do not represent these missing sources or actions as completed. Continue independently authorized, reversible engineering and inspection; do not perform reserved governance acts without their actual authority and interface.

## Verified production/repository baseline

- Repository: `TodaysStep/darius-life`; default branch: `main`; repository permissions report admin/maintain/push access.
- Latest commit observed during this inspection: `967b5928b3aa7cd819c1e1fc514dc07ee44d5939` (2026-11-14).
- The site is built by `src/build.mjs` into `dist/`; the generator emits the root page and `/verify/`, then copies `public/` and `assets/`. The root template declares `script-src 'none'`.
- The existing GitHub Actions deployment workflow runs evidence-preservation tests and the site build on pull requests from the same repository. Its deploy jobs run only on pushes to `main`.
- A push to `main` deploys GitHub Pages **and** deploys the existing `private-legal` and `confidential` Cloudflare Workers, then runs live verification. Those Workers are protected baselines and must not be disturbed by unrelated work.
- The scheduled live verification workflow checks the live site and opens/updates a GitHub issue on failure.
- No implementation of the reunion journey, no live `/findthetime` acceptance evidence, and no deployment for this mission were verified in this inspection.

## Adjacent experience and security findings

- The connected Supabase project contains a generic Experience lifecycle: instances, participants, available actions, state edges/vocabulary, stewardship, version history, and journey events/runs.
- `experience_create` requires an authenticated user. If a project is supplied, it checks project grants or super-admin authority. It is not an anonymous invitation endpoint.
- RLS is enabled on the inspected Experience tables. The state-edge and state-vocabulary tables had no policies in the inspected snapshot. Do not weaken or bypass these controls to make participant access appear to work.
- No dedicated reunion availability, invitation-token, inbound-reply processing, or calendar-delivery workflow has been verified.
- Existing records, event provenance, participant identity, corrections, permissions, and recovery behavior must remain attributable and intact.

## Mission intent retained

The experience is a personal invitation to reconnect, not a corporate event-management dashboard. The participant journey includes invitation, date/time availability, place/activity suggestions, transparent response states, organizer approval, and only then calendar invitations. Email and the web route are intended to be two entrances to the same reunion. Invitation, interest, response, and confirmed attendance are distinct states. The AI receptionist may prepare and interpret correspondence, but sending invitations and issuing final calendar invitations remain authorization-gated.

## Release and preservation rules

1. Keep work on a dedicated branch and use pull-request checks before any release decision.
2. Do not push mission changes to `main` merely to obtain a live preview: that also deploys both private Workers.
3. Before any production release, establish a recovery point and verify the current private Worker baselines and all relevant existing journeys.
4. Do not weaken RLS, expose service credentials, infer identity from email text alone, overwrite participant responses, or send correspondence without the applicable authorization.
5. Preserve original inbound messages, corrections, timestamps, provenance, contrary evidence, and unknowns. Prevent duplicate processing and duplicate follow-ups.
6. A production page is not a complete journey. Require end-to-end evidence for invitations, multiple availability choices, updates, overlap calculation, ambiguous/duplicate replies, organizer approval, calendar delivery, cancellation/change, and timezone handling.
7. Do not claim a feature, test, steward decision, constitutional approval, or deployment unless its actual evidence exists.

## Next evidence required

- Recover and identify the exact current PosterityOS Implementation Contract and its version/hash.
- Obtain the authorized Heard Steward commissioning route and actual responses from the relevant offices; separately obtain Constitutional Review.
- Establish a verified production baseline for the route and neighboring site/Worker journeys.
- Map the end-to-end reunion journey against the existing Experience model and identity/authorization controls before implementation.
- Determine whether the existing email and calendar paths can be reused without new paid infrastructure or changes to protected baselines.
- Add acceptance and regression coverage only after the journey contract and existing system boundaries are verified.

## Current completion assessment

**Not complete.** No product code, database schema, RLS policy, Worker, or live deployment was changed in this baseline pass. This record exists to preserve what was actually inspected, what remains unknown, and the release constraints that protect the working system.
