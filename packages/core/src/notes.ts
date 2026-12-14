import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { inTransaction } from "./db.ts";
import { ForbiddenError, NotFoundError, ValidationError, type Context } from "./context.ts";
import { listConnections, listNodes, updateNode, addNode, type CanvasNode } from "./nodes.ts";
import { listAgents } from "./agents.ts";
import { appendEvent } from "./events.ts";

export interface NoteHistoryEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly noteId: string;
  readonly version: number;
  readonly content: string;
  readonly author: string;
  readonly createdAt: string;
}

export interface ReadNoteResult {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly content: string;
  readonly version: number;
  readonly updatedAt: string;
}

type HistoryRow = {
  id: string;
  workspace_id: string;
  note_id: string;
  version: number;
  content: string;
  author: string;
  created_at: string;
};

const toHistory = (r: HistoryRow): NoteHistoryEntry => ({
  id: r.id,
  workspaceId: r.workspace_id,
  noteId: r.note_id,
  version: r.version,
  content: r.content,
  author: r.author,
  createdAt: r.created_at,
});

/**
 * Check whether an actor (user or agent) is authorized to access a note node.
 * User has universal access.
 * Agent must have a connecting wire ('comm', 'ref' or 'dep') to the note node,
 * or an allow policy.
 */
export function checkNoteAccess(
  ctx: Context,
  workspaceId: string,
  noteId: string,
  actor: string,
  permission: "read" | "write" = "read",
): void {
  if (!actor || actor === "user" || actor === "system") {
    return; // user / system always allowed
  }

  // Find agent by id, name or nodeId
  const agents = listAgents(ctx, workspaceId);
  const agent = agents.find((a) => a.id === actor || a.name === actor || a.nodeId === actor);
  if (!agent) {
    // If actor is not an agent, allow if it's external client with auth
    return;
  }

  const agentNodeId = agent.nodeId;
  const connections = listConnections(ctx, workspaceId);

  // Check connection between agentNodeId and noteId
  const connected = connections.some((c) => {
    return (
      (c.from === agentNodeId && c.to === noteId) ||
      (c.from === noteId && c.to === agentNodeId)
    );
  });

  if (!connected) {
    // Check if agent policy has explicit wildcards or note allowance
    const policy = agent.policy as { notes?: string[] } | null;
    if (policy && Array.isArray(policy.notes) && (policy.notes.includes(noteId) || policy.notes.includes("*"))) {
      return;
    }

    throw new ForbiddenError(
      `Agente '${agent.name}' não possui permissão de ${permission} na nota '${noteId}' (requer conexão no canvas).`,
    );
  }
}

export function readNote(
  ctx: Context,
  workspaceId: string,
  noteIdOrTitle: string,
  actor = "user",
): ReadNoteResult {
  const nodes = listNodes(ctx, workspaceId);
  const noteNode = nodes.find(
    (n) =>
      n.kind === "note" &&
      (n.id === noteIdOrTitle ||
        (typeof n.payload === "object" &&
          n.payload !== null &&
          ((n.payload as any).title === noteIdOrTitle || (n.payload as any).name === noteIdOrTitle))),
  );

  if (!noteNode) {
    throw new NotFoundError("note", noteIdOrTitle);
  }

  checkNoteAccess(ctx, workspaceId, noteNode.id, actor, "read");

  const payload = (noteNode.payload ?? {}) as Record<string, unknown>;
  const content = typeof payload.text === "string" ? payload.text : "";
  const title = typeof payload.title === "string" ? payload.title : (typeof payload.name === "string" ? payload.name : "Untitled Note");
  const version = typeof payload.version === "number" ? payload.version : 1;

  return {
    id: noteNode.id,
    workspaceId,
    title,
    content,
    version,
    updatedAt: noteNode.updatedAt,
  };
}

export function writeNote(
  ctx: Context,
  workspaceId: string,
  noteIdOrTitle: string,
  content: string,
  actor = "user",
): ReadNoteResult {
  const nodes = listNodes(ctx, workspaceId);
  let noteNode = nodes.find(
    (n) =>
      n.kind === "note" &&
      (n.id === noteIdOrTitle ||
        (typeof n.payload === "object" &&
          n.payload !== null &&
          ((n.payload as any).title === noteIdOrTitle || (n.payload as any).name === noteIdOrTitle))),
  );

  return inTransaction(ctx.db, () => {
    let nextVersion = 1;
    let title = "Nova Nota";

    if (noteNode) {
      checkNoteAccess(ctx, workspaceId, noteNode.id, actor, "write");
      const currentPayload = (noteNode.payload ?? {}) as Record<string, unknown>;
      const curVersion = typeof currentPayload.version === "number" ? currentPayload.version : 1;
      nextVersion = curVersion + 1;
      title = typeof currentPayload.title === "string" ? currentPayload.title : (typeof currentPayload.name === "string" ? currentPayload.name : noteNode.id);

      const nextPayload = {
        ...currentPayload,
        title,
        text: content,
        version: nextVersion,
        lastModifiedBy: actor,
      };

      noteNode = updateNode(ctx, workspaceId, noteNode.id, { payload: nextPayload });
    } else {
      // Create new note node if not found
      title = noteIdOrTitle;
      const payload = {
        title,
        text: content,
        version: 1,
        lastModifiedBy: actor,
      };
      noteNode = addNode(ctx, workspaceId, {
        kind: "note",
        x: 100,
        y: 100,
        w: 320,
        h: 240,
        payload,
      });
    }

    const noteId = noteNode.id;
    const historyId = ctx.newId();
    const now = ctx.now();

    // Insert history entry
    ctx.db
      .prepare(
        `INSERT INTO note_history (id, workspace_id, note_id, version, content, author, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(historyId, workspaceId, noteId, nextVersion, content, actor, now);

    appendEvent(ctx, {
      workspaceId,
      kind: "note.written",
      actor,
      payload: { noteId, version: nextVersion, title },
    });

    return {
      id: noteId,
      workspaceId,
      title,
      content,
      version: nextVersion,
      updatedAt: noteNode.updatedAt,
    };
  });
}

export function getNoteHistory(ctx: Context, workspaceId: string, noteId: string): NoteHistoryEntry[] {
  const rows = ctx.db
    .prepare("SELECT * FROM note_history WHERE workspace_id = ? AND note_id = ? ORDER BY version DESC")
    .all(workspaceId, noteId) as HistoryRow[];
  return rows.map(toHistory);
}

export function importNoteFromFile(
  ctx: Context,
  workspaceId: string,
  filePath: string,
  actor = "user",
): ReadNoteResult {
  if (!filePath.endsWith(".md") && !filePath.endsWith(".txt")) {
    throw new ValidationError("Apenas arquivos .md e .txt podem ser importados como notas.");
  }
  const content = readFileSync(filePath, "utf8");
  const fileName = basename(filePath);
  return writeNote(ctx, workspaceId, fileName, content, actor);
}
