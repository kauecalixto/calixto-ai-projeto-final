// Child process for the crash test: commits batches forever until it is killed.
import { addNode, appendEvent, createContext, createWorkspace, inTransaction, openDatabase } from "../../src/index.ts";

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: crash-writer <db-path>");
const db = openDatabase(path);
const ctx = createContext(db);
const ws = createWorkspace(ctx, "crash");
let n = 0;

function tick(): void {
  // One transaction = 10 nodes + 1 event. If a crash ever tears it, the counts stop matching.
  inTransaction(db, () => {
    for (let i = 0; i < 10; i++) {
      addNode(ctx, ws.id, { kind: "note", x: n, y: i, w: 10, h: 10, payload: { n, pad: "x".repeat(200) } });
    }
    appendEvent(ctx, { workspaceId: ws.id, kind: "batch", actor: "crash-writer", payload: { n } });
  });
  n++;
  process.stdout.write("tick\n");
  setImmediate(tick);
}
tick();
