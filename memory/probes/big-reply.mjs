// Probe: what does the protocol CLIENT do with a reply larger than MAX_LINE_BYTES (1 MiB)?
// Run:  node --disable-warning=ExperimentalWarning memory/probes/big-reply.mjs
// Observed 2026-10-21: a 1,258,334-byte reply makes request() fail with CONNECTION_CLOSED and the client stays closed.
// Why it matters: terminal.scrollback (and anything carrying terminal output) must be truncated to fit.
import net from "node:net";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const root = new URL("../../", import.meta.url);
const { AgentsClient } = await import(pathToFileURL(join(root.pathname.slice(1), "packages/protocol/src/client.ts")).href);

const pipe = `\\\\.\\pipe\\probe-big-reply-${process.pid}`;
const escapeHeavy = "\u001b".repeat(Math.floor((1.2 * 1024 * 1024) / 6)); // each ESC becomes 6 bytes of JSON (\u001b)
const server = net.createServer((socket) => {
  let buf = "";
  socket.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      const result = msg.method === "hello" ? { protocol: 1, server: "agents" } : { pong: true, pad: escapeHeavy };
      socket.write(JSON.stringify({ v: 1, id: msg.id, ok: true, result }) + "\n");
    }
  });
  socket.on("error", () => {});
});
await new Promise((r) => server.listen(pipe, r));

const client = await AgentsClient.connect(pipe, "x".repeat(40), { timeoutMs: 4000 });
console.log("reply line size in bytes:", Buffer.byteLength(JSON.stringify({ v: 1, id: 1, ok: true, result: { pong: true, pad: escapeHeavy } })), "(cap is 1048576)");
try {
  const r = await client.request("ping", {});
  console.log("RESULT: request succeeded", Object.keys(r));
} catch (e) {
  console.log("RESULT: request failed ->", e.code, "|", e.message);
}
console.log("client closed afterwards:", client.closed);
client.close();
server.close();
process.exit(0);
