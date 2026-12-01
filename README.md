# Euchre Table

Online 4-player euchre for phones. One person starts a table and shares the 4-letter code or link; everyone sees only their own hand.

- `npm install && npm start` (listens on `$PORT`, default 8080)
- `npm test` runs the engine checks and a 4-client end-to-end game over WebSockets.
- Rules: 24-card deck, bowers, order up / pass, second-round trump call, optional screw-the-dealer, going alone, follow suit enforced, euchre = 2, march = 2, alone march = 4, game to 10.

## Deploy free on Render

One-click deploy (sign in with GitHub, then confirm the free web service):

https://render.com/deploy?repo=https://github.com/indycarpenter317/euchre-table

Or in the Render dashboard: New → Blueprint, and point it at this repo. The `render.yaml` file sets a free Node web service (`npm install`, `node server.js`, health check at `/health`).
