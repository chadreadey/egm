# rd-map-site

Password-protected host for `../rd-financing-chain.html`, deployed on Railway as the `egm-rd-map` service inside the `egm` project.

- `index.html` is the map wrapped as a full HTML document. Regenerate it from `rd-financing-chain.html` whenever the map changes, then `railway up --service egm-rd-map`.
- `login.html` is the landing page: description, password field, button.
- `server.js` shows the landing page until the visitor posts the password from the `SITE_PASSWORD` service variable, then sets a signed 30-day session cookie and serves the map. Ten wrong tries per IP per 15 minutes. `/logout` clears the cookie. `/healthz` is open for the platform health check.
