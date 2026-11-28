---
name: Place search
description: Search behavior for transit stops and map venues in the İstanbul route planner
---

Stop and station search should tolerate small spelling errors and return the closest real transit names. Venue, business, and address results come from OpenStreetMap Nominatim and should be requested only after an explicit user action, not on every keystroke.

**Why:** The user wants misspelled names to still find nearby intended results and wants venue names searchable. The existing Nominatim integration is public and its usage policy does not allow autocomplete.

**How to apply:** Keep local transit-name matching typo-tolerant as the user types. Make the explicit venue/address search easy to find and trigger it from submit or its action button; combine venue results with local stop results. When a query includes a neighborhood and business, search around an exact transit-stop area anchor and only return branches within 5 km; do not present distant branches as local. Do not call Nominatim on every text change.
