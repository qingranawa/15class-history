# Feature module boundary

The React frontend is the only business frontend. Modules own page-level UI and domain queries:

- `records/`: archive, filters, search, reading, people, timeline and insights.
- `account/`: authentication, account settings and roster identity binding.
- `editorial/`: submissions, compilation and review.
- `admin/`: management workspaces.
- `information/`: public information pages.

Shared UI belongs in `components/`, request boundaries in `api/` and validation contracts in the corresponding feature, and route files in `routes/`. Use canonical routes from `app/router.ts`; historical URLs are normalized in `app/legacy-routing.ts`. Access decisions belong to the server API. Build the frontend artifact from React source and non-sensitive static assets; production data stays in the authorized backend.
