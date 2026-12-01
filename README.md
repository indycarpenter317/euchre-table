# Euchre Table

Online 4-player euchre for phones. One person starts a table and shares the 4-letter code/link; everyone sees only their own hand.

- `npm install && npm start` (listens on `$PORT`, default 8080)
- `npm test` runs the engine checks and a 4-client end-to-end game over WebSockets.
- Rules: 24-card deck, bowers, order up / pass, second-round trump call, optional screw-the-dealer, going alone, follow suit enforced, euchre = 2, march = 2, alone march = 4, game to 10.

## Deploy free on Render
1. Put this folder in a GitHub repo.
2. render.com → sign in with GitHub → New → Blueprint (uses `render.yaml`) or New → Web Service, Free plan,
   build `npm install`, start `node server.js`.
