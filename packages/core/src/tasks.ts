import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { TASK_STAGES, TASK_STATUSES } from "./migrations.ts";
import { appendEvent } from "./events.ts";

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskStage = (typeof TASK_STAGES)[number];

export interface Task {
  readonly id: string;
  readonly workspaceId: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly description: string;
  readonly instructions: string;
  readonly acceptanceCriteria: string;
  readonly relevantFiles: readonly string[];
  readonly status: TaskStatus;
  readonly assigneeId: string | null;
  readonly assignedAgentId: string | null;
  readonly stage: TaskStage;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly dependencies: readonly string[];
  readonly results: Record<string, unknown>;
  readonly errors: readonly string[];
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateTaskParams {
  readonly id?: string;
  readonly workspaceId: string;
  readonly parentId?: string | null;
  readonly title: string;
  readonly description?: string;
  readonly instructions?: string;
  readonly acceptanceCriteria?: string;
  readonly relevantFiles?: string[];
  readonly assigneeId?: string | null;
  readonly assignedAgentId?: string | null;
  readonly status?: TaskStatus;
  readonly stage?: TaskStage;
  readonly dependencies?: string[];
  readonly maxRetries?: number;
}

export interface TaskIdParams {
  readonly workspaceId: string;
  readonly taskId?: string;
  readonly id?: string;
}

export interface TaskPatch {
  readonly title?: string;
  readonly description?: string;
  readonly instructions?: string;
  readonly acceptanceCriteria?: string;
  readonly relevantFiles?: string[];
  readonly status?: TaskStatus;
  readonly assigneeId?: string | null;
  readonly assignedAgentId?: string | null;
  readonly stage?: TaskStage;
  readonly retryCount?: number;
  readonly results?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
  readonly errors?: string[];
  readonly errorMessage?: string | null;
}

export interface UpdateTaskParams {
  readonly workspaceId: string;
  readonly taskId?: string;
  readonly id?: string;
  readonly patch?: TaskPatch;
  readonly title?: string;
  readonly description?: string;
  readonly instructions?: string;
  readonly acceptanceCriteria?: string;
  readonly relevantFiles?: string[];
  readonly status?: TaskStatus;
  readonly assigneeId?: string | null;
  readonly assignedAgentId?: string | null;
  readonly stage?: TaskStage;
  readonly retryCount?: number;
  readonly results?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
  readonly errors?: string[];
  readonly errorMessage?: string | null;
}

type TaskRow = {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  title: string;
  description: string;
  instructions: string;
  acceptance_criteria: string;
  relevant_files_json: string;
  status: TaskStatus;
  assignee_id: string | null;
  assigned_agent_id: string | null;
  stage: TaskStage;
  retry_count: number;
  max_retries: number;
  dependencies_json: string;
  results_json: string;
  errors_json: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  workspaceId: r.workspace_id,
  parentId: r.parent_id,
  title: r.title,
  description: r.description,
  instructions: r.instructions,
  acceptanceCriteria: r.acceptance_criteria,
  relevantFiles: JSON.parse(r.relevant_files_json || "[]") as string[],
  status: r.status,
  assigneeId: r.assignee_id ?? r.assigned_agent_id,
  assignedAgentId: r.assigned_agent_id ?? r.assignee_id,
  stage: r.stage,
  retryCount: r.retry_count,
  maxRetries: r.max_retries,
  dependencies: JSON.parse(r.dependencies_json || "[]") as string[],
  results: JSON.parse(r.results_json || "{}") as Record<string, unknown>,
  errors: JSON.parse(r.errors_json || "[]") as string[],
  errorMessage: r.error_message,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createTask(ctx: Context, params: CreateTaskParams, actor = "user"): Task {
  if (!params.title || params.title.trim().length === 0) {
    throw new ValidationError("task title must not be empty");
  }

  if (params.status && !TASK_STATUSES.includes(params.status)) {
    throw new ValidationError(`invalid status: ${params.status}`);
  }

  const id = params.id ?? ctx.newId();
  const now = ctx.now();
  const stage = params.stage ?? "intake";
  const dependencies = params.dependencies ?? [];
  const assignee = params.assigneeId ?? params.assignedAgentId ?? null;
  const initialStatus: TaskStatus = params.status ?? (dependencies.length > 0 ? "blocked" : "pending");

  return inTransaction(ctx.db, () => {
    ctx.db
      .prepare(
        `INSERT INTO task (
          id, workspace_id, parent_id, title, description, instructions,
          acceptance_criteria, relevant_files_json, status, assignee_id,
          assigned_agent_id, stage, retry_count, max_retries,
          dependencies_json, results_json, errors_json, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '{}', '[]', NULL, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.parentId ?? null,
        params.title.trim(),
        params.description ?? "",
        params.instructions ?? "",
        params.acceptanceCriteria ?? "",
        JSON.stringify(params.relevantFiles ?? []),
        initialStatus,
        assignee,
        assignee,
        stage,
        params.maxRetries ?? 3,
        JSON.stringify(dependencies),
        now,
        now,
      );

    appendEvent(ctx, {
      workspaceId: params.workspaceId,
      kind: "task.created",
      actor,
      taskId: id,
      payload: { title: params.title, stage, assigneeId: assignee },
    });

    const row = ctx.db.prepare("SELECT * FROM task WHERE id = ?").get(id) as TaskRow;
    return toTask(row);
  });
}

export function getTask(
  ctx: Context,
  workspaceIdOrParams: string | TaskIdParams,
  maybeId?: string,
): Task {
  const workspaceId = typeof workspaceIdOrParams === "string" ? workspaceIdOrParams : workspaceIdOrParams.workspaceId;
  const taskId = typeof workspaceIdOrParams === "string" ? maybeId! : (workspaceIdOrParams.taskId ?? workspaceIdOrParams.id!);

  const row = ctx.db
    .prepare("SELECT * FROM task WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, taskId) as TaskRow | undefined;
  if (!row) throw new NotFoundError("task", taskId);
  return toTask(row);
}

export function listTasks(
  ctx: Context,
  workspaceIdOrParams: string | { workspaceId: string; status?: TaskStatus; stage?: TaskStage; assigneeId?: string; assignedAgentId?: string; parentId?: string | null },
  filter?: { status?: TaskStatus; stage?: TaskStage; assigneeId?: string; assignedAgentId?: string; parentId?: string | null },
): Task[] {
  let workspaceId: string;
  let options = filter ?? {};

  if (typeof workspaceIdOrParams === "string") {
    workspaceId = workspaceIdOrParams;
  } else {
    workspaceId = workspaceIdOrParams.workspaceId;
    options = workspaceIdOrParams;
  }

  let query = "SELECT * FROM task WHERE workspace_id = ?";
  const params: (string | number | bigint | null)[] = [workspaceId];

  if (options.status) {
    query += " AND status = ?";
    params.push(options.status);
  }
  if (options.stage) {
    query += " AND stage = ?";
    params.push(options.stage);
  }
  const assignee = options.assigneeId ?? options.assignedAgentId;
  if (assignee) {
    query += " AND (assignee_id = ? OR assigned_agent_id = ?)";
    params.push(assignee, assignee);
  }
  if (options.parentId !== undefined) {
    if (options.parentId === null) {
      query += " AND parent_id IS NULL";
    } else {
      query += " AND parent_id = ?";
      params.push(options.parentId);
    }
  }

  query += " ORDER BY created_at ASC";
  const rows = (ctx.db.prepare(query) as any).all(...params) as TaskRow[];
  return rows.map(toTask);
}

export function updateTask(ctx: Context, params: UpdateTaskParams, actor = "user"): Task {
  const workspaceId = params.workspaceId;
  const taskId = (params.id ?? params.taskId)!;
  const current = getTask(ctx, workspaceId, taskId);
  const now = ctx.now();

  const patch = params.patch ?? {};
  const status = patch.status ?? params.status ?? current.status;
  if (status && !TASK_STATUSES.includes(status)) {
    throw new ValidationError(`invalid status: ${status}`);
  }

  return inTransaction(ctx.db, () => {
    let nextStatus = status;
    let nextRetryCount = patch.retryCount ?? params.retryCount ?? current.retryCount;
    let nextErrorMessage =
      patch.errorMessage !== undefined
        ? patch.errorMessage
        : params.errorMessage !== undefined
          ? params.errorMessage
          : current.errorMessage;

    if (nextStatus === "failed" && (params as any).autoRetry) {
      if (current.retryCount < current.maxRetries) {
        nextRetryCount = current.retryCount + 1;
        nextStatus = "pending";
      }
    }

    const nextTitle = (patch.title ?? params.title ?? current.title).trim();
    if (!nextTitle) throw new ValidationError("task title must not be empty");

    const nextDesc = patch.description ?? params.description ?? current.description;
    const nextInstructions = patch.instructions ?? params.instructions ?? current.instructions;
    const nextCriteria = patch.acceptanceCriteria ?? params.acceptanceCriteria ?? current.acceptanceCriteria;
    const nextRelevant = patch.relevantFiles ?? params.relevantFiles ?? current.relevantFiles;
    const nextAssignee =
      patch.assigneeId !== undefined
        ? patch.assigneeId
        : patch.assignedAgentId !== undefined
          ? patch.assignedAgentId
          : params.assigneeId !== undefined
            ? params.assigneeId
            : params.assignedAgentId !== undefined
              ? params.assignedAgentId
              : current.assigneeId;
    const nextStage = patch.stage ?? params.stage ?? current.stage;
    const nextResults = patch.results ?? patch.result ?? params.results ?? params.result ?? current.results;
    const nextErrors = patch.errors ?? params.errors ?? current.errors;

    ctx.db
      .prepare(
        `UPDATE task SET
           title = ?, description = ?, instructions = ?, acceptance_criteria = ?,
           relevant_files_json = ?, status = ?, assignee_id = ?, assigned_agent_id = ?,
           stage = ?, retry_count = ?, results_json = ?, errors_json = ?, error_message = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`,
      )
      .run(
        nextTitle,
        nextDesc,
        nextInstructions,
        nextCriteria,
        JSON.stringify(nextRelevant),
        nextStatus,
        nextAssignee,
        nextAssignee,
        nextStage,
        nextRetryCount,
        JSON.stringify(nextResults),
        JSON.stringify(nextErrors),
        nextErrorMessage,
        now,
        workspaceId,
        taskId,
      );

    appendEvent(ctx, {
      workspaceId,
      kind: "task.updated",
      actor,
      taskId,
      payload: { status: nextStatus, stage: nextStage, retryCount: nextRetryCount },
    });

    if (nextStatus === "completed") {
      unblockDependentTasks(ctx, workspaceId, taskId);
    }

    return getTask(ctx, workspaceId, taskId);
  });
}

export function appendTaskError(
  ctx: Context,
  params: { workspaceId: string; taskId: string; error: string },
  actor = "user",
): Task {
  const current = getTask(ctx, params.workspaceId, params.taskId);
  const nextErrors = [...current.errors, params.error];
  return updateTask(
    ctx,
    {
      workspaceId: params.workspaceId,
      taskId: params.taskId,
      patch: {
        status: "failed",
        errors: nextErrors,
        errorMessage: params.error,
      },
    },
    actor,
  );
}

export function setTaskResult(
  ctx: Context,
  params: { workspaceId: string; taskId: string; results: Record<string, unknown> },
  actor = "user",
): Task {
  return updateTask(
    ctx,
    {
      workspaceId: params.workspaceId,
      taskId: params.taskId,
      patch: {
        status: "completed",
        results: params.results,
      },
    },
    actor,
  );
}

export function deleteTask(ctx: Context, params: TaskIdParams, actor = "user"): void {
  const taskId = (params.taskId ?? params.id)!;
  const row = getTask(ctx, params.workspaceId, taskId);
  inTransaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM task WHERE workspace_id = ? AND id = ?").run(params.workspaceId, taskId);
    appendEvent(ctx, {
      workspaceId: params.workspaceId,
      kind: "task.deleted",
      actor,
      taskId,
      payload: { title: row.title },
    });
  });
}

function unblockDependentTasks(ctx: Context, workspaceId: string, completedTaskId: string): void {
  const blockedTasks = listTasks(ctx, workspaceId, { status: "blocked" });
  for (const t of blockedTasks) {
    if (t.dependencies.includes(completedTaskId)) {
      const allDone = t.dependencies.every((depId) => {
        try {
          const dep = getTask(ctx, workspaceId, depId);
          return dep.status === "completed";
        } catch {
          return false;
        }
      });
      if (allDone) {
        ctx.db
          .prepare("UPDATE task SET status = 'ready', updated_at = ? WHERE workspace_id = ? AND id = ?")
          .run(ctx.now(), workspaceId, t.id);

        appendEvent(ctx, {
          workspaceId,
          kind: "task.unblocked",
          actor: "orchestrator",
          taskId: t.id,
          payload: { unblockedBy: completedTaskId },
        });
      }
    }
  }
}

export function cancelTask(ctx: Context, workspaceId: string, id: string, actor = "user"): Task {
  const current = getTask(ctx, workspaceId, id);
  const now = ctx.now();

  return inTransaction(ctx.db, () => {
    ctx.db
      .prepare("UPDATE task SET status = 'cancelled', updated_at = ? WHERE workspace_id = ? AND id = ?")
      .run(now, workspaceId, id);

    appendEvent(ctx, {
      workspaceId,
      kind: "task.cancelled",
      actor,
      taskId: id,
      payload: { reason: "cancelled by user or leader" },
    });

    const children = listTasks(ctx, workspaceId, { parentId: id });
    for (const child of children) {
      if (child.status !== "completed" && child.status !== "cancelled") {
        cancelTask(ctx, workspaceId, child.id, actor);
      }
    }

    return getTask(ctx, workspaceId, id);
  });
}

export function createDelegationWorkflow(
  ctx: Context,
  workspaceId: string,
  params: {
    title: string;
    description: string;
    leaderAgentId?: string;
    developerAgentId?: string;
    qaAgentId?: string;
    reviewerAgentId?: string;
  },
  actor = "leader",
): { rootTask: Task; subtasks: Task[] } {
  return inTransaction(ctx.db, () => {
    const rootTask = createTask(
      ctx,
      {
        workspaceId,
        title: `[Orchestration] ${params.title}`,
        description: params.description,
        assignedAgentId: params.leaderAgentId ?? null,
        stage: "intake",
      },
      actor,
    );

    const planTask = createTask(
      ctx,
      {
        workspaceId,
        parentId: rootTask.id,
        title: `1. Planejamento e Decomposição: ${params.title}`,
        description: "Líder analisa requisitos e define especificações técnicas para o time.",
        assignedAgentId: params.leaderAgentId ?? null,
        stage: "planning",
      },
      actor,
    );

    const devTask = createTask(
      ctx,
      {
        workspaceId,
        parentId: rootTask.id,
        title: `2. Implementação Técnica: ${params.title}`,
        description: "Desenvolvedor constrói a funcionalidade com base na especificação do líder.",
        assignedAgentId: params.developerAgentId ?? null,
        stage: "implementation",
        dependencies: [planTask.id],
      },
      actor,
    );

    const qaTask = createTask(
      ctx,
      {
        workspaceId,
        parentId: rootTask.id,
        title: `3. Garantia de Qualidade e Testes: ${params.title}`,
        description: "QA executa suíte de testes automatizados e valida casos de borda.",
        assignedAgentId: params.qaAgentId ?? null,
        stage: "qa",
        dependencies: [devTask.id],
      },
      actor,
    );

    const reviewTask = createTask(
      ctx,
      {
        workspaceId,
        parentId: rootTask.id,
        title: `4. Revisão e Auditoria de Código: ${params.title}`,
        description: "Revisor examina segurança, consistência arquitetural e padrões.",
        assignedAgentId: params.reviewerAgentId ?? null,
        stage: "review",
        dependencies: [qaTask.id],
      },
      actor,
    );

    const consolidationTask = createTask(
      ctx,
      {
        workspaceId,
        parentId: rootTask.id,
        title: `5. Consolidação e Entrega: ${params.title}`,
        description: "Líder sintetiza os artefatos, notas e entrega final da tarefa.",
        assignedAgentId: params.leaderAgentId ?? null,
        stage: "consolidation",
        dependencies: [reviewTask.id],
      },
      actor,
    );

    return {
      rootTask,
      subtasks: [planTask, devTask, qaTask, reviewTask, consolidationTask],
    };
  });
}
