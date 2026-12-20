// Ersatz für den Authentik-Outpost im E2E-Smoke und bei der lokalen Ansicht mit Fixtures: beantwortet
// /outpost.goauthentik.io/auth/nginx mit 200 und X-authentik-username, sobald irgendein Cookie und
// ein X-Original-URL mitkommen (wie der echte Endpunkt, der ohne gültige Sitzung 401 liefert).
// Nur lokal; lauscht ausschließlich auf 127.0.0.1.
import { createServer } from "node:http";

const port = Number(process.env.FAKE_OUTPOST_PORT ?? 9191);
createServer((req, res) => {
  if (
    req.url?.startsWith("/outpost.goauthentik.io/auth/nginx") &&
    req.headers.cookie &&
    req.headers["x-original-url"]
  ) {
    res.writeHead(200, { "X-authentik-username": "fixture", "X-authentik-name": "Fixture" });
  } else if (req.url === "/outpost.goauthentik.io/ping") {
    res.writeHead(204);
  } else {
    res.writeHead(401);
  }
  res.end();
}).listen(port, "127.0.0.1", () => console.log(`Fake-Outpost auf 127.0.0.1:${port}`));
