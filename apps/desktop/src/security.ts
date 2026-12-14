import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { IpcMainInvokeEvent, Session } from "electron";

// Interno, ninguém vê: NÃO acompanha o nome do produto, porque o localStorage do usuário (configurações, skills, tema) é guardado por origem.
export const APP_SCHEME = "opencanvas";
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/**
 * Locked down on purpose: the renderer renders our own files and talks only to the main process over IPC.
 * No network (connect-src 'none'), no inline script or style, no frames, no plugins, no <base>, no forms.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const SECURITY_HEADERS = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const notFound = () => new Response("not found", { status: 404, headers: SECURITY_HEADERS });

/**
 * Serves files from `root` for `opencanvas://app/...` and nothing else. The path is decoded, normalised and must
 * stay strictly inside `root`; a backslash anywhere is refused outright (Windows treats it as a separator).
 */
export function createAppProtocolHandler(root: string): (request: Request) => Promise<Response> {
  const base = resolve(root);
  return async (request) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return notFound();
    }
    if (url.hostname !== "app") return notFound();
    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname);
    } catch {
      return notFound();
    }
    if (relative.includes("\\") || relative.includes("\0")) return notFound();
    if (relative === "/") relative = "/index.html";
    const full = resolve(base, `.${relative}`);
    if (!full.startsWith(base + sep)) return notFound();
    const type = CONTENT_TYPES[extname(full).toLowerCase()];
    if (!type) return notFound();
    try {
      const body = await readFile(full);
      return new Response(body, { status: 200, headers: { ...SECURITY_HEADERS, "Content-Type": type } });
    } catch {
      return notFound();
    }
  };
}

/** True only for a page we served ourselves. */
export function isTrustedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === "app";
  } catch {
    return false;
  }
}

/**
 * IPC from anything but our top-level page is ignored. A subframe, a navigated-away page, or a window we did not
 * create cannot reach the daemon even if it somehow got a handle on ipcRenderer.
 */
export function isTrustedSender(event: Pick<IpcMainInvokeEvent, "senderFrame" | "sender">): boolean {
  const frame = event.senderFrame;
  if (!frame) return false;
  if (frame !== event.sender.mainFrame) return false;
  return isTrustedUrl(frame.url);
}

/** Denies every permission prompt and cancels every request that would leave the machine. */
export function hardenSession(ses: Session): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*", "ftp://*/*"] }, (_details, callback) =>
    callback({ cancel: true }),
  );
}
