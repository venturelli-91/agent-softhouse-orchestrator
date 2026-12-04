// Fixture app for the webcheck collector tests. argv: mode [port]. Build modes run in the repo cwd; `serve` answers on the port.
// build: writes dist/built and prints TOKEN; build-fail: prints TOKEN and exits 1; build-dirty: builds, then rewrites the tracked README.md;
// build-fail-dirty: does the same, then exits 1.
// serve: GET /api/ok answers 200 only after a build under NODE_ENV=production, /api/boom answers 500, /api/crash logs a marker and exits.
import { createServer } from "node:http";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const [mode, port] = process.argv.slice(2);
const built = () => (mkdirSync("dist", { recursive: true }), writeFileSync("dist/built", "1"));

if (mode === "build") (built(), console.log(`TOKEN=${process.env.TOKEN}`));
else if (mode === "build-fail") (console.error(`cannot build with ${process.env.TOKEN}`), process.exit(1));
else if (mode === "build-dirty") (built(), writeFileSync("README.md", "rewritten by the build\n"));
else if (mode === "build-fail-dirty") (built(), writeFileSync("README.md", "rewritten by the build\n"), process.exit(1));
else
  createServer((req, res) => {
    if (req.url === "/api/ok") res.writeHead(existsSync("dist/built") && process.env.NODE_ENV === "production" ? 200 : 500).end();
    else if (req.url === "/api/boom") res.writeHead(500).end();
    else if (req.url === "/api/crash") (console.error(`crash-marker ${process.env.TOKEN}`), process.exit(1));
    else res.writeHead(200).end("ok");
  }).listen(Number(port), "127.0.0.1");
