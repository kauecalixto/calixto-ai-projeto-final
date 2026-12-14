import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRELOAD_PATH, invoke, launch, makeUserData, removeDir, startHitCounter, withTimeout, type Running } from "./helpers.ts";

let r: Running;
let counter: Awaited<ReturnType<typeof startHitCounter>>;

beforeAll(async () => {
  counter = await startHitCounter();
  r = await launch(makeUserData());
});

afterAll(async () => {
  await r?.app.close().catch(() => undefined);
  await counter?.close();
  if (r) removeDir(r.userData);
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("T-04 the window is locked down", () => {
  it("has the secure webPreferences", async () => {
    const prefs = await r.app.evaluate(({ BrowserWindow }) => {
      // Present at runtime in Electron 44 but missing from its type definitions.
      const wc = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> };
      const p = wc.getLastWebPreferences();
      return {
        contextIsolation: p.contextIsolation,
        sandbox: p.sandbox,
        nodeIntegration: p.nodeIntegration,
        webSecurity: p.webSecurity,
        webviewTag: p.webviewTag,
        allowRunningInsecureContent: p.allowRunningInsecureContent,
      };
    });
    expect(prefs).toEqual({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
    });
  });

  it("the page has no Node, no ipcRenderer, and safe functions to talk to the app", async () => {
    const seen = await r.page.evaluate(() => {
      const w = window as unknown as Record<string, unknown> & { calixto: Record<string, unknown> };
      return {
        require: typeof w["require"],
        process: typeof w["process"],
        module: typeof w["module"],
        buffer: typeof w["Buffer"],
        ipcRenderer: typeof w["ipcRenderer"],
        electron: typeof w["electron"],
        keys: Object.keys(w.calixto).sort(),
        kinds: Object.values(w.calixto).map((v) => typeof v),
      };
    });
    expect(seen).toEqual({
      require: "undefined",
      process: "undefined",
      module: "undefined",
      buffer: "undefined",
      ipcRenderer: "undefined",
      electron: "undefined",
      keys: ["invoke", "onEvent", "pickDirectory", "portal", "setUiLanguage", "startupInfo"],
      kinds: ["function", "function", "function", "function", "function", "function"],
    });
  });

  it("onEvent does not leak Electron event, sender, or ports to listener", async () => {
    const receivedPromise = r.page.evaluate(() => {
      return new Promise<Record<string, unknown>>((resolve) => {
        const cleanup = (window as unknown as { calixto: { onEvent: (cb: (...args: unknown[]) => void) => () => void } }).calixto.onEvent((...args: unknown[]) => {
          cleanup();
          const first = args[0] as Record<string, unknown> | undefined;
          resolve({
            argCount: args.length,
            payload: first,
            hasSender: first != null && typeof first === "object" && "sender" in first,
            hasPorts: first != null && typeof first === "object" && "ports" in first,
          });
        });
      });
    });

    await r.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.webContents.send("calixto:event", {
        v: 1,
        event: "terminal.data",
        params: { id: "test", workspaceId: "ws", data: "hello" },
      });
    });

    const received = await withTimeout(receivedPromise, 5_000, "onEvent receipt");
    expect(received.argCount).toBe(1);
    expect(received.payload).toEqual({
      v: 1,
      event: "terminal.data",
      params: { id: "test", workspaceId: "ws", data: "hello" },
    });
    expect(received.hasSender).toBe(false);
    expect(received.hasPorts).toBe(false);
  });
});

describe("T-04 the IPC bridge treats the page as untrusted", () => {
  it("refuses methods the contract does not define, including hello and prototype names", async () => {
    for (const method of ["nope", "hello", "__proto__", "constructor", "toString", ""]) {
      const reply = await invoke(r.page, method, {});
      expect(reply, method).toMatchObject({ ok: false, error: { code: "METHOD_NOT_FOUND" } });
    }
    const notAString = await r.page.evaluate(() => (window as unknown as { calixto: { invoke(m: unknown): Promise<unknown> } }).calixto.invoke({ toString: () => "workspace.list" }));
    expect(notAString).toMatchObject({ ok: false, error: { code: "METHOD_NOT_FOUND" } });
  });

  it("validates parameters before they reach the daemon, without leaking internals", async () => {
    const bad: Array<[string, unknown]> = [
      ["workspace.create", { name: 5 }],
      ["workspace.create", { name: "x", admin: true }],
      ["workspace.create", { name: "x".repeat(5000) }],
      ["appState.set", { key: "theme", value: "dark" }],
      ["node.add", { workspaceId: "w", kind: "weird", x: 0, y: 0, w: 1, h: 1 }],
      ["workspace.setCamera", { workspaceId: "w", x: 1e999, y: 0, zoom: 1 }],
    ];
    for (const [method, params] of bad) {
      const reply = await invoke(r.page, method, params);
      expect(reply, method).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
      expect(JSON.stringify(reply)).not.toMatch(/\bat\b.*\.(ts|js)|node_modules|Error:|C:\\\\/);
    }
  });

  it("a huge payload cannot make the daemon hang up on the app (the relay is not a way to disconnect it)", async () => {
    const created = await invoke(r.page, "workspace.create", { name: "alvo do payload" });
    expect(created.ok).toBe(true);
    const workspaceId = (created as { ok: true; result: { id: string } }).result.id;

    const huge = await invoke(r.page, "node.add", {
      workspaceId, kind: "note", x: 0, y: 0, w: 1, h: 1, payload: { blob: "x".repeat(3 * 1024 * 1024) },
    });
    expect(huge).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    // The point: the main process is STILL connected to the daemon and works normally afterwards.
    const after = await invoke(r.page, "workspace.list", {});
    expect(after.ok).toBe(true);
  });

  it("if the connection to the daemon drops for any reason, the app reconnects by itself", async () => {
    await r.app.evaluate(async () => {
      await (globalThis as unknown as { __calixto: { dropConnection(): Promise<void> } }).__calixto.dropConnection();
    });
    await sleep(300);
    const reply = await invoke(r.page, "workspace.list", {});
    expect(reply.ok).toBe(true); // no failed request in between: the next call reconnects first
  });

  it("ignores IPC from any page it did not serve itself (sender validation)", async () => {
    const result = await r.app.evaluate(async ({ BrowserWindow }, preload) => {
      const win = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true } });
      try {
        await win.loadURL("data:text/html,<p>not ours</p>");
        const run = (code: string) => win.webContents.executeJavaScript(code, true);
        return {
          invoke: await run(`window.calixto.invoke("workspace.list", {})`),
          startup: await run(`window.calixto.startupInfo()`),
        };
      } finally {
        win.destroy();
      }
    }, PRELOAD_PATH);
    expect(result.invoke).toEqual({ ok: false, error: { code: "UNAUTHENTICATED", message: "untrusted sender" } });
    expect(result.startup).toBeNull();
  });
});

describe("T-05 what the app serves and what the page may do", () => {
  it("serves only the renderer files, with the CSP on every response; traversal and strangers get 404", async () => {
    const urls = [
      "opencanvas://app/index.html",
      "opencanvas://app/",
      "opencanvas://app/app.js",
      "opencanvas://app/style.css",
      "opencanvas://app/..%5c..%5cpackage.json",
      "opencanvas://app/%2e%2e/%2e%2e/package.json",
      "opencanvas://app/..%2f..%2fsrc%2fmain.ts",
      "opencanvas://app/../../package.json",
      "opencanvas://app/style.css%00.png",
      "opencanvas://app/preload.cjs",
      "opencanvas://app/missing.js",
      "opencanvas://other/index.html",
    ];
    const out = await r.app.evaluate(async ({ net }, list) => {
      const result: Record<string, { status?: number; csp?: string | null; nosniff?: string | null; head?: string; error?: string }> = {};
      for (const url of list) {
        try {
          const res = await net.fetch(url);
          result[url] = {
            status: res.status,
            csp: res.headers.get("content-security-policy"),
            nosniff: res.headers.get("x-content-type-options"),
            head: res.status === 200 ? (await res.text()).slice(0, 80) : "",
          };
        } catch (error) {
          result[url] = { error: String((error as Error).message).slice(0, 80) };
        }
      }
      return result;
    }, urls);

    for (const ok of ["opencanvas://app/index.html", "opencanvas://app/", "opencanvas://app/app.js", "opencanvas://app/style.css"]) {
      expect(out[ok]?.status, ok).toBe(200);
      expect(out[ok]?.csp, ok).toContain("script-src 'self'");
      expect(out[ok]?.csp, ok).toContain("connect-src 'none'");
      expect(out[ok]?.csp, ok).toContain("object-src 'none'");
      expect(out[ok]?.nosniff, ok).toBe("nosniff");
    }
    for (const bad of urls.slice(4)) {
      const entry = out[bad]!;
      expect(entry.status === 404 || entry.error !== undefined, `${bad} -> ${JSON.stringify(entry)}`).toBe(true);
      expect(entry.head ?? "", bad).not.toMatch(/@calixto\/desktop|import \{|ipcRenderer/);
    }
  });

  it("an injected inline script is blocked by the CSP and never runs", async () => {
    const outcome = await r.page.evaluate(
      () =>
        new Promise<{ violated: string; ran: unknown }>((resolve) => {
          document.addEventListener("securitypolicyviolation", (e) => resolve({ violated: e.violatedDirective, ran: (window as unknown as { __pwned?: number }).__pwned }), { once: true });
          const script = document.createElement("script");
          script.textContent = "window.__pwned = 1";
          document.head.append(script);
          setTimeout(() => resolve({ violated: "none", ran: (window as unknown as { __pwned?: number }).__pwned }), 1500);
        }),
    );
    expect(outcome.violated).toContain("script-src");
    expect(outcome.ran).toBeUndefined();
  });

  it("denies permission prompts", async () => {
    const outcome = await r.page.evaluate(async () => ({
      notification: await Notification.requestPermission(),
      geolocation: (await navigator.permissions.query({ name: "geolocation" })).state,
    }));
    expect(outcome.notification).not.toBe("granted");
    expect(outcome.geolocation).toBe("denied");
  });
});

describe("T-05 nothing reaches the network, and the page cannot leave", () => {
  it("fetch, XHR, images, scripts, WebSocket, beacons and form posts from the page never hit a local server", async () => {
    const before = counter.hits();
    await r.page.evaluate(async (url) => {
      const attempts: Array<Promise<unknown>> = [
        fetch(url).catch(() => "blocked"),
        new Promise((resolve) => {
          const xhr = new XMLHttpRequest();
          xhr.onloadend = () => resolve("done");
          try {
            xhr.open("GET", url);
            xhr.send();
          } catch {
            resolve("blocked");
          }
        }),
        new Promise((resolve) => {
          const img = new Image();
          img.onload = img.onerror = () => resolve("done");
          img.src = url;
        }),
        new Promise((resolve) => {
          const s = document.createElement("script");
          s.onload = s.onerror = () => resolve("done");
          s.src = url;
          document.head.append(s);
        }),
        new Promise((resolve) => {
          try {
            const ws = new WebSocket(url.replace("http", "ws"));
            ws.onerror = ws.onclose = () => resolve("done");
          } catch {
            resolve("blocked");
          }
        }),
      ];
      try {
        navigator.sendBeacon(url, "x");
      } catch {
        // blocked is fine
      }
      await Promise.allSettled(attempts);
    }, counter.url);
    await sleep(500);
    expect(counter.hits() - before).toBe(0);
  });

  it("navigation away and window.open are refused", async () => {
    const before = counter.hits();
    const startUrl = r.page.url();
    const opened = await r.page.evaluate((url) => window.open(url), counter.url);
    expect(opened).toBeNull();
    await r.page.evaluate((url) => {
      location.href = url;
    }, counter.url);
    await sleep(1200);
    expect(r.page.url()).toBe(startUrl);
    expect(r.app.windows()).toHaveLength(1);
    expect(counter.hits() - before).toBe(0);
  });

  it("the session layer blocks network on its own, even for a page with no CSP at all", async () => {
    // A throwaway window loads a data: page (no CSP from us) in the SAME session; only the session filter can stop it.
    const before = counter.hits();
    const outcome = await r.app.evaluate(async ({ BrowserWindow }, url) => {
      const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
      try {
        await win.loadURL("data:text/html,<p>no csp here</p>");
        return await win.webContents.executeJavaScript(
          `fetch(${JSON.stringify(url)}, { mode: "no-cors" }).then(() => "loaded", () => "blocked")`,
          true,
        );
      } finally {
        win.destroy();
      }
    }, counter.url);
    await sleep(300);
    expect(outcome).toBe("blocked");
    expect(counter.hits() - before).toBe(0);
  });

  it("the app still works after all of the above", async () => {
    const reply = await withTimeout(invoke(r.page, "ping", {}), 5_000, "ping");
    expect(reply).toEqual({ ok: true, result: { pong: true } });
  });
});
