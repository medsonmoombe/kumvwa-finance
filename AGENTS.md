# Kumvwa repository rules

## UI copy

- **Never use em dashes (—) or en dashes (–) in user-visible text**, in the
  Flutter app or the web console. This is a standing product rule, not a style
  preference. Use a comma, a full stop, a colon or a new sentence instead.
  - `Collected when they apply, not at sign-up, so ...`
  - Not: `Collected when they apply — not at sign-up — so ...`
- Hyphens inside words are fine (`sign-up`, `mobile-money`, `e-mail`).
- Empty table cells must read `Not set` (or `None`), never a bare dash.
- This applies to labels, hints, helper text, empty states, toasts, errors,
  notification bodies and anything else rendered to a person. Code comments are
  exempt.
