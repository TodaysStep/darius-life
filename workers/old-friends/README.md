# Old Friends, New Memories

Production experience: https://darius.life/findthetime/

## Journey

The same mobile-first experience carries three connected areas:

1. **Find a day** — the organizer starts a reunion and proposes up to twelve candidate dates, one time window per date. Participants mark each option available, maybe, or unavailable. The organizer dashboard calculates the strongest shared interval from current available responses.
2. **Pick a place** — the organizer can seed a location idea; participants can add place/activity suggestions; the dashboard gathers distinct suggestions for review.
3. **Reconnect** — the organizer adds people and receives an individual, unguessable response link to share directly. Participants do not need accounts. They can RSVP interested/maybe/not this time, submit or revise availability, suggest places, and leave a note.

The organizer confirms a date, time, and place only after reviewing the responses. Confirmation is an auditable decision record; calendar delivery remains `not_sent`.

## Data and privacy

- Cloudflare Worker: `old-friends-new-memories`.
- D1 database: `old-friends-new-memories`.
- Routes: `darius.life/findthetime*` and `www.darius.life/findthetime*`.
- Participant and organizer secrets are generated randomly; only SHA-256 hashes are stored in D1.
- Organizer access is held in a Secure, HttpOnly, SameSite=Strict browser cookie for 30 days. A private return link is offered once at creation and can restore organizer access for 30 days; anyone holding it can manage the reunion, so keep it private.
- Participant endpoints expose only the participant's own response. Other participants' emails and response histories are not returned.
- Response corrections append a new response linked to the prior response; original payloads remain in the audit log.
- Mutations require a same-origin request and are rate-limited by hashed client IP.
- No email is sent. The organizer copies each participant link and shares it directly.
- No calendar event or invitation is created or sent.

## Deploy and migrate

This Worker has an isolated GitHub Actions workflow at `.github/workflows/deploy-old-friends.yml`. On a push to `main` that changes this directory, it runs the source tests, applies D1 migrations remotely, then deploys this Worker only. It does not deploy the existing private or confidential Workers.

Manual commands from this directory:

```sh
npx wrangler d1 migrations apply old-friends-new-memories --remote
npx wrangler deploy
```

The initial schema migration is deliberately idempotent because the production tables predated the checked-in migration history.

## Verification state

Verified directly in production:
- The dedicated Worker serves the `/findthetime/` route.
- The public API health/session check returns `{"id":null}` without an organizer cookie.
- The organizer dashboard API rejects unauthenticated requests with HTTP 401.
- All nine required D1 tables exist.
- Both apex and www routes point to the dedicated Worker.
- The existing `darius.life/` homepage remains available.

Source tests cover page rendering, embedded application-script parsing, and unauthenticated dashboard access. A full browser-driven create → add participant → respond → overlap → confirm acceptance run remains outstanding; the browser automation service rejected the run because its wallet balance was below zero. Do not represent the whole journey as browser-accepted until that test is completed.

## Deliberately not implemented yet

- Email ownership verification or organizer recovery on another device.
- Outbound invitation email or parsing replies from an inbox.
- Calendar provider integration or calendar invitation delivery.
- Organizer cancellation and editing the original reunion details.
- Full iPhone Safari end-to-end acceptance.

These are explicit gaps, not hidden assumptions. No invitations or calendar events have been sent.
