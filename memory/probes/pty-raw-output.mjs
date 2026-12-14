// Probe: what bytes does a real ConPTY shell emit for one `echo`? (why tests must not anchor regexes on ^...$)
// Run:  node --disable-warning=ExperimentalWarning memory/probes/pty-raw-output.mjs
// Observed 2026-10-21: "...\r\n" + ESC[?25l + "hello-pty-ok" + ESC[7;1H + "C:\Users\kaues>" -- the result is NOT followed
// by a newline, and the banner is localized (pt-BR). Count occurrences instead (typed echo + result = 2).
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const root = new URL("../../", import.meta.url);
const { PtyManager } = await import(pathToFileURL(join(root.pathname.slice(1), "packages/agents/src/pty/manager.ts")).href);

const m = new PtyManager();
let all = "";
m.onEvent((e) => { if (e.kind === "data") all += e.data; });
const t = m.create("probe");
await new Promise((r) => setTimeout(r, 1500));
m.write("probe", t.id, "echo hello-pty-ok\r");
await new Promise((r) => setTimeout(r, 2000));
console.log("RAW  :", JSON.stringify(all));
console.log("COUNT:", all.split("hello-pty-ok").length - 1, "occurrences of hello-pty-ok");
await m.killAll();
