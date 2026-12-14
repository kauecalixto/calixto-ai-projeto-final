// Sandboxed preload: plain CommonJS, no Node APIs, only `electron`'s contextBridge/ipcRenderer.
// The page gets a frozen object with safe bridge functions. It never receives ipcRenderer itself.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
  "calixto",
  Object.freeze({
    /** @param {string} method @param {unknown} [params] */
    // Only a real string is forwarded. Anything else becomes null, which main answers with METHOD_NOT_FOUND.
    invoke: (method, params) => ipcRenderer.invoke("calixto:invoke", typeof method === "string" ? method : null, params),
    startupInfo: () => ipcRenderer.invoke("calixto:startup"),
    /** Avisa o idioma da interface para os textos nativos (menu, caixas de erro). Só um código de idioma conhecido vale. */
    setUiLanguage: (lang) => ipcRenderer.invoke("calixto:uiLanguage", typeof lang === "string" ? lang.slice(0, 8) : null),
    /** Controla o navegador de um portal (abrir, posicionar, navegar, fechar). O main valida tudo; só http/https. */
    portal: (message) => ipcRenderer.invoke("calixto:portal", typeof message === "object" && message !== null ? message : null),
    /** Abre o seletor nativo de pasta. Resolve com {path} (ou {path: null} se cancelou); o renderer só escolhe o ponto de partida. */
    pickDirectory: (startPath) => ipcRenderer.invoke("calixto:pickDirectory", typeof startPath === "string" ? startPath.slice(0, 1024) : null),
    /** @param {(payload: unknown) => void} callback */
    onEvent: (callback) => {
      if (typeof callback !== "function") return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("calixto:event", listener);
      return () => ipcRenderer.removeListener("calixto:event", listener);
    },
  }),
);
