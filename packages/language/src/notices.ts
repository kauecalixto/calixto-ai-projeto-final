import type { Lang } from "./types.ts";

/**
 * Textos FIXOS que o próprio Calixto escreve para um agente (aviso de que outro agente terminou uma tarefa).
 * São tabelas, não tradução por modelo: determinísticos, sem custo e sem enviar nada a provedor algum.
 * O português é exatamente o texto que o Calixto sempre escreveu.
 */
export type NoticeKind = "task-done" | "task-stopped";

interface NoticeParams {
  /** nome do agente que trabalhou */
  readonly name: string;
  /** começo do pedido original (até 60 caracteres), citado como o usuário escreveu */
  readonly task: string;
}

const T: Readonly<Record<NoticeKind, Readonly<Record<Lang, (p: NoticeParams) => string>>>> = {
  "task-done": {
    pt: (p) => `[Calixto] "${p.name}" terminou a tarefa "${p.task}". Resultado:`,
    en: (p) => `[Calixto] "${p.name}" finished the task "${p.task}". Result:`,
    es: (p) => `[Calixto] "${p.name}" terminó la tarea "${p.task}". Resultado:`,
    fr: (p) => `[Calixto] "${p.name}" a terminé la tâche "${p.task}". Résultat :`,
    de: (p) => `[Calixto] "${p.name}" hat die Aufgabe "${p.task}" abgeschlossen. Ergebnis:`,
    ja: (p) => `[Calixto] "${p.name}" がタスク "${p.task}" を完了しました。結果：`,
    zh: (p) => `[Calixto] "${p.name}" 已完成任务 "${p.task}"。结果：`,
    it: (p) => `[Calixto] "${p.name}" ha terminato l'attività "${p.task}". Risultato:`,
  },
  "task-stopped": {
    pt: (p) => `[Calixto] "${p.name}" parou sem concluir a tarefa "${p.task}" (sem resposta nova ou terminal encerrado). Veja: calixto check "${p.name}"`,
    en: (p) => `[Calixto] "${p.name}" stopped without finishing the task "${p.task}" (no new reply or the terminal ended). Check: calixto check "${p.name}"`,
    es: (p) => `[Calixto] "${p.name}" se detuvo sin terminar la tarea "${p.task}" (sin respuesta nueva o terminal cerrado). Revisa: calixto check "${p.name}"`,
    fr: (p) => `[Calixto] "${p.name}" s'est arrêté sans terminer la tâche "${p.task}" (pas de nouvelle réponse ou terminal fermé). Voir : calixto check "${p.name}"`,
    de: (p) => `[Calixto] "${p.name}" hat die Aufgabe "${p.task}" nicht abgeschlossen (keine neue Antwort oder Terminal beendet). Prüfen: calixto check "${p.name}"`,
    ja: (p) => `[Calixto] "${p.name}" はタスク "${p.task}" を完了せずに停止しました（新しい応答がないか、ターミナルが終了）。確認：calixto check "${p.name}"`,
    zh: (p) => `[Calixto] "${p.name}" 未完成任务 "${p.task}" 就停止了（没有新的回复或终端已结束）。请查看：calixto check "${p.name}"`,
    it: (p) => `[Calixto] "${p.name}" si è fermato senza completare l'attività "${p.task}" (nessuna nuova risposta o terminale chiuso). Controlla: calixto check "${p.name}"`,
  },
};

export function noticeText(kind: NoticeKind, lang: Lang, params: NoticeParams): string {
  return T[kind][lang](params);
}
