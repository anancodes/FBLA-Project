# VolunteerHub public entry

The landing page shows one photograph, a single account creation action, and a sign-in link. The three-step explanation connects booking a shift with recording attendance and tracking approved hours.

**Create an account** opens the unified registration form. Anyone can use that account to volunteer or join clubs. Club management comes from membership permissions. Publishing general opportunities requires organizer approval. Registration keeps the eight-character minimum and makes the optional phone and city fields available in a disclosure.

**Open demo** appears on registration. It opens one fictional account that can book a shift and use coordinator tools. The demo starts at Event management → Overview. Sample changes stay in the browser. Old role-specific registration and demo URLs point to their unified destinations.

## Photo

The [Maryland Food Bank photograph](../volunteerhub-web/vh-web/images/food-bank-volunteers.webp) documents actual volunteer work. Robert Brazzell took it for the U.S. Coast Guard. It is public domain in the United States. The [asset record](../volunteerhub-web/vh-web/images/food-bank-volunteers.webp.json) identifies the original publication and the changes made for the WebP. The caption links to the source.

When replacing the photo, update its alt text, caption, asset record, and the path embedded by [the offline builder](../scripts/build-demo.cjs).

## Design and verification

The layout uses the existing navy, civic blue, Public Sans, and Source Serif 4 from [DESIGN.md](../DESIGN.md). Impeccable’s distillation guidance informed which controls stay visible. The repo’s Frontend Design skill informed the single-photo composition and typography. UI/UX Pro Max informed responsive navigation and dialog focus. [Browser test instructions](../tests/README.md)

[Archived design proposals](LANDING_PREVIEW.md)
