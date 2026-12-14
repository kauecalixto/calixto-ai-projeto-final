// Textos do processo principal (menu, caixas de erro e diálogos do sistema). A interface web tem o próprio catálogo
// (renderer/locales*.js); estes aparecem quando a janela ainda não existe ou já caiu, então ficam aqui, sem dependências.
export const NATIVE_LANGS = ["pt", "en", "es", "fr", "de", "ja", "zh", "it"] as const;
export type NativeLang = (typeof NATIVE_LANGS)[number];

export type NativeKey = "menuEdit" | "menuWindow" | "errWindow" | "errService" | "errStart" | "pickDirectory";

type Row = Readonly<Record<NativeLang, string>>;

const TEXT: Readonly<Record<NativeKey, Row>> = {
  menuEdit: { pt: "Editar", en: "Edit", es: "Editar", fr: "Édition", de: "Bearbeiten", ja: "編集", zh: "编辑", it: "Modifica" },
  menuWindow: { pt: "Janela", en: "Window", es: "Ventana", fr: "Fenêtre", de: "Fenster", ja: "ウィンドウ", zh: "窗口", it: "Finestra" },
  errWindow: {
    pt: "A janela falhou várias vezes seguidas. Seus dados estão salvos; reabra o aplicativo.",
    en: "The window failed several times in a row. Your data is saved; reopen the app.",
    es: "La ventana falló varias veces seguidas. Tus datos están guardados; vuelve a abrir la aplicación.",
    fr: "La fenêtre a échoué plusieurs fois de suite. Vos données sont enregistrées ; rouvrez l'application.",
    de: "Das Fenster ist mehrmals hintereinander ausgefallen. Ihre Daten sind gespeichert; öffnen Sie die App erneut.",
    ja: "ウィンドウが何度も続けて失敗しました。データは保存されています。アプリを開き直してください。",
    zh: "窗口连续多次出错。你的数据已保存，请重新打开应用。",
    it: "La finestra ha avuto più errori di fila. I tuoi dati sono salvati; riapri l'app.",
  },
  errService: {
    pt: "O serviço interno parou inesperadamente. Seus dados estão salvos; o aplicativo será fechado.",
    en: "The internal service stopped unexpectedly. Your data is saved; the app will close.",
    es: "El servicio interno se detuvo inesperadamente. Tus datos están guardados; la aplicación se cerrará.",
    fr: "Le service interne s'est arrêté de façon inattendue. Vos données sont enregistrées ; l'application va se fermer.",
    de: "Der interne Dienst wurde unerwartet beendet. Ihre Daten sind gespeichert; die App wird geschlossen.",
    ja: "内部サービスが予期せず停止しました。データは保存されています。アプリを終了します。",
    zh: "内部服务意外停止。你的数据已保存，应用将关闭。",
    it: "Il servizio interno si è fermato in modo imprevisto. I tuoi dati sono salvati; l'app verrà chiusa.",
  },
  errStart: {
    pt: "Não foi possível iniciar o serviço interno.",
    en: "Could not start the internal service.",
    es: "No se pudo iniciar el servicio interno.",
    fr: "Impossible de démarrer le service interne.",
    de: "Der interne Dienst konnte nicht gestartet werden.",
    ja: "内部サービスを起動できませんでした。",
    zh: "无法启动内部服务。",
    it: "Impossibile avviare il servizio interno.",
  },
  pickDirectory: {
    pt: "Escolher a pasta",
    en: "Choose the folder",
    es: "Elegir la carpeta",
    fr: "Choisir le dossier",
    de: "Ordner wählen",
    ja: "フォルダーを選択",
    zh: "选择文件夹",
    it: "Scegli la cartella",
  },
};

export function isNativeLang(x: unknown): x is NativeLang {
  return typeof x === "string" && (NATIVE_LANGS as readonly string[]).includes(x);
}

/** "pt-BR", "en_US", "ja" → idioma suportado; qualquer outra coisa → inglês (o mesmo fallback da interface). */
export function detectNativeLang(locale: unknown): NativeLang {
  const base = typeof locale === "string" ? (locale.trim().toLowerCase().split(/[-_]/)[0] ?? "") : "";
  return isNativeLang(base) ? base : "en";
}

export function nt(lang: NativeLang, key: NativeKey): string {
  return TEXT[key][lang] ?? TEXT[key].en;
}
