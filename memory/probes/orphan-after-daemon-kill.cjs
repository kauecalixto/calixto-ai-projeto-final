// Probe: when the process that owns a ConPTY is killed HARD, do its children survive on Windows?
// Run:  node memory/probes/orphan-after-daemon-kill.cjs
// Observed 2026-10-21: shell AND a long-running grandchild (start /b ping) were gone within 500 ms. No Job Object needed.
// NOT covered: a grandchild that detaches from the pseudo-console (DETACHED_PROCESS / new console) may escape.
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawn, execSync } = require("node:child_process");

if (process.argv[2] === "child") {
  // Plays the role of agents: owns a PTY running a shell that starts a long-lived grandchild.
  const pty = createRequire(path.join(__dirname, "..", "..", "packages", "agents", "package.json"))("node-pty");
  const p = pty.spawn("cmd.exe", [], { name: "xterm", cols: 80, rows: 24, useConpty: true });
  p.onData(() => {});
  setTimeout(() => p.write("start /b ping -n 600 127.0.0.1 >nul\r"), 800);
  setTimeout(() => console.log(JSON.stringify({ shellPid: p.pid })), 2500);
  setInterval(() => {}, 1000);
} else {
  const pings = () => {
    try {
      return execSync('tasklist /FI "IMAGENAME eq PING.EXE" /NH /FO CSV', { encoding: "utf8" })
        .split("\n").filter((l) => l.toUpperCase().includes("PING.EXE")).map((l) => Number(l.split('","')[1]));
    } catch { return []; }
  };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    const before = pings();
    const child = spawn(process.execPath, [__filename, "child"], { stdio: ["ignore", "pipe", "ignore"] });
    const shellPid = await new Promise((resolve) => child.stdout.once("data", (d) => resolve(JSON.parse(String(d)).shellPid)));
    console.log(JSON.stringify({ phase: "running", shellPid, shellAlive: alive(shellPid), newPings: pings().filter((p) => !before.includes(p)) }));
    child.kill("SIGKILL"); // the "daemon" dies hard
    await new Promise((r) => child.once("exit", r));
    for (const ms of [500, 2000, 5000]) {
      await wait(ms);
      console.log(JSON.stringify({ phase: `after SIGKILL +${ms}ms`, shellAlive: alive(shellPid), orphanPings: pings().filter((p) => !before.includes(p)) }));
    }
    for (const p of pings().filter((p) => !before.includes(p))) { try { execSync(`taskkill /F /PID ${p}`, { stdio: "ignore" }); } catch {} } // cleanup if anything leaked
    try { execSync(`taskkill /F /PID ${shellPid} /T`, { stdio: "ignore" }); } catch {}
  })();
}
