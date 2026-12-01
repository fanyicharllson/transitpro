## What and why

<!-- One or two sentences. Requirement IDs: FR-... (docs/SRS.md) -->

## How I tested it

<!-- Commands, screens, test names -->

## Review checklist (the reviewer ticks, not the author)

- [ ] The business rules are checked **on the server**, every input is validated with Zod
- [ ] Every query is limited to the agency of the logged-in user (`agencyIdOf`); another agency's record answers 404
- [ ] The right roles only (`requireRole`), and a test proves a wrong role is refused
- [ ] Sensitive actions are in the audit log (`audit('...')`)
- [ ] Several writes = one transaction; money is an `Int` in FCFA
- [ ] No secret, password or personal data in the code, the logs or the answers
- [ ] Errors use `HttpError`, the messages are readable by a user
- [ ] Tests added or updated, CI is green
- [ ] The code is readable: names, no dead code, no copy-paste
