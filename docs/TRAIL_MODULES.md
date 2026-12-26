# Trail module boundaries

The public pilgrimage catalog and renderer are intentionally split by change frequency:

- `src/data/trails/` keeps the two detailed Kailash products, smaller programme records, supporting testimonials/sites, catalog ordering, and derived helpers in separate modules.
- `src/components/pilgrimage/TrailSection.js` sets the reading order of a trail page; each section is its own file in `src/components/pilgrimage/trailDetail/`.
- `src/data/trails.js` is the compatibility facade for existing route, header, sitemap, and hub imports. Keeping that facade avoids a wide import migration while the internal modules stay independently maintainable.

`src/data/trails/trails.test.js` covers stable trail identifiers, ordering, URL helpers, Sacred Bharat aliases, deduplicated scoring, and Journey Planner filtering through their public behavior.
