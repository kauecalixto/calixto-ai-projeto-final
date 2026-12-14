// Preload do assistente de instalação (sandbox, só CommonJS). A página recebe um objeto congelado com as poucas operações que ela
// pode pedir ao processo principal; nunca recebe o ipcRenderer. O processo principal valida remetente e argumentos.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
  "setup",
  Object.freeze({
    info: () => ipcRenderer.invoke("setup:info"),
    pick: (start) => ipcRenderer.invoke("setup:pick", typeof start === "string" ? start.slice(0, 1024) : ""),
    check: (dir) => ipcRenderer.invoke("setup:check", typeof dir === "string" ? dir.slice(0, 1024) : ""),
    install: (opts) =>
      ipcRenderer.invoke("setup:install", {
        dir: String(opts && opts.dir ? opts.dir : "").slice(0, 1024),
        desktop: Boolean(opts && opts.desktop),
        startMenu: Boolean(opts && opts.startMenu),
        forceClose: Boolean(opts && opts.forceClose),
      }),
    launch: (dir) => ipcRenderer.invoke("setup:launch", typeof dir === "string" ? dir.slice(0, 1024) : ""),
    openLog: () => ipcRenderer.invoke("setup:openLog"),
    windowAction: (what) => ipcRenderer.invoke("setup:window", what === "minimize" ? "minimize" : "close"),
    onProgress: (cb) => {
      if (typeof cb !== "function") return () => {};
      const l = (_e, p) => cb(p);
      ipcRenderer.on("setup:progress", l);
      return () => ipcRenderer.removeListener("setup:progress", l);
    },
  }),
);
