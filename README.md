# Loop

Pick a start and a distance, get three running loops. Few traffic lights, little retracing.
Click a route to inspect it. Shape, direction, surface and traffic lights are under Options.

Run it on your own computer, then open http://localhost:8000:

    python3 -m http.server 8000

It is a static site with no build step and no API keys. Any static host with https works.

- `routes.js` finds, checks and ranks routes. Tests: `npm test`
- `services.js` calls BRouter (walking routes, traffic lights) and Nominatim (address search)
- `app.js`, `index.html`, `style.css` are the page

These are free public servers with limits, meant for personal use.
Your start point is sent to them to work out routes.
