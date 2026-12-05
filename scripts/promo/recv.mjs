// Takes the frames and sound that teasers.ts posts and writes them under promo/frames/<scene>/.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const root = path.resolve("promo/frames");
http
  .createServer((q, r) => {
    r.setHeader("Access-Control-Allow-Origin", "*");
    r.setHeader("Access-Control-Allow-Headers", "*");
    const m = /^\/([a-z]+)\/([0-9]{4}\.png|sound\.wav)$/.exec(q.url ?? "");
    if (q.method !== "POST" || !m) return r.end();
    const chunks = [];
    q.on("data", (d) => chunks.push(d));
    q.on("end", () => {
      fs.mkdirSync(path.join(root, m[1]), { recursive: true });
      fs.writeFileSync(path.join(root, m[1], m[2]), Buffer.concat(chunks));
      r.end("ok");
    });
  })
  .listen(8797);
