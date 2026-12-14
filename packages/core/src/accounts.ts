import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { ACCOUNT_STATUSES } from "./migrations.ts";
import { deleteSecret, getSecret, setSecret, type Encryptor } from "./secrets.ts";
import { maskSecretId } from "./redaction.ts";
import { appendEvent } from "./events.ts";

export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export interface Account {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly active: boolean;
  readonly authType: string;
  readonly nonSecretId: string;
  readonly status: AccountStatus;
  readonly settings: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateAccountParams {
  readonly name: string;
  readonly provider: string;
  readonly authType?: string;
  readonly apiKey?: string;
  readonly nonSecretId?: string;
  readonly active?: boolean;
  readonly settings?: Record<string, unknown>;
}

export interface UpdateAccountParams {
  readonly id: string;
  readonly name?: string;
  readonly apiKey?: string;
  readonly nonSecretId?: string;
  readonly status?: AccountStatus;
  readonly active?: boolean;
  readonly settings?: Record<string, unknown>;
}

type AccountRow = {
  id: string;
  name: string;
  provider: string;
  active: number;
  auth_type: string;
  non_secret_id: string;
  status: AccountStatus;
  settings_json: string;
  created_at: string;
  updated_at: string;
};

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  provider: r.provider,
  active: r.active === 1,
  authType: r.auth_type,
  nonSecretId: r.non_secret_id,
  status: r.status,
  settings: JSON.parse(r.settings_json || "{}") as Record<string, unknown>,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createAccount(
  ctx: Context,
  params: CreateAccountParams,
  enc?: Encryptor,
  actor = "user",
): Account {
  if (!params.name || params.name.trim().length === 0) {
    throw new ValidationError("account name must not be empty");
  }
  if (!params.provider || params.provider.trim().length === 0) {
    throw new ValidationError("provider must not be empty");
  }

  const id = ctx.newId();
  const now = ctx.now();
  const provider = params.provider.trim().toLowerCase();
  const authType = params.authType ?? "api_key";
  let nonSecretId = params.nonSecretId ?? "";

  if (params.apiKey) {
    if (enc) {
      const secretName = `acc_${id}`;
      setSecret(ctx, enc, secretName, params.apiKey, actor);
    }
    if (!nonSecretId) {
      nonSecretId = maskSecretId(params.apiKey);
    }
  }

  const active = params.active ? 1 : 0;

  return inTransaction(ctx.db, () => {
    if (active === 1) {
      ctx.db
        .prepare("UPDATE account SET active = 0, updated_at = ? WHERE provider = ?")
        .run(now, provider);
    }

    ctx.db
      .prepare(
        `INSERT INTO account (id, name, provider, active, auth_type, non_secret_id, status, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(
        id,
        params.name.trim(),
        provider,
        active,
        authType,
        nonSecretId,
        JSON.stringify(params.settings ?? {}),
        now,
        now,
      );

    appendEvent(ctx, {
      workspaceId: null,
      kind: "account.created",
      actor,
      payload: { id, name: params.name, provider, active: active === 1 },
    });

    const row = ctx.db.prepare("SELECT * FROM account WHERE id = ?").get(id) as AccountRow;
    return toAccount(row);
  });
}

export function getAccount(ctx: Context, id: string): Account {
  const row = ctx.db.prepare("SELECT * FROM account WHERE id = ?").get(id) as AccountRow | undefined;
  if (!row) throw new NotFoundError("account", id);
  return toAccount(row);
}

export function listAccounts(ctx: Context, provider?: string): Account[] {
  let query = "SELECT * FROM account";
  const params: (string | number | bigint | null)[] = [];
  if (provider) {
    query += " WHERE provider = ?";
    params.push(provider.trim().toLowerCase());
  }
  query += " ORDER BY provider, name";
  const rows = ctx.db.prepare(query).all(...params) as AccountRow[];
  return rows.map(toAccount);
}

export function updateAccount(
  ctx: Context,
  params: UpdateAccountParams,
  enc?: Encryptor,
  actor = "user",
): Account {
  const current = getAccount(ctx, params.id);
  const now = ctx.now();

  if (params.apiKey && enc) {
    const secretName = `acc_${params.id}`;
    setSecret(ctx, enc, secretName, params.apiKey, actor);
  }

  return inTransaction(ctx.db, () => {
    if (params.active) {
      ctx.db
        .prepare("UPDATE account SET active = 0, updated_at = ? WHERE provider = ?")
        .run(now, current.provider);
    }

    const nextName = params.name !== undefined ? params.name.trim() : current.name;
    const nextNonSecret =
      params.apiKey
        ? maskSecretId(params.apiKey)
        : params.nonSecretId !== undefined
          ? params.nonSecretId
          : current.nonSecretId;
    const nextStatus = params.status ?? current.status;
    const nextActive = params.active !== undefined ? (params.active ? 1 : 0) : (current.active ? 1 : 0);
    const nextSettings = params.settings !== undefined ? JSON.stringify(params.settings) : JSON.stringify(current.settings);

    ctx.db
      .prepare(
        `UPDATE account
         SET name = ?, non_secret_id = ?, status = ?, active = ?, settings_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextName, nextNonSecret, nextStatus, nextActive, nextSettings, now, params.id);

    appendEvent(ctx, {
      workspaceId: null,
      kind: "account.updated",
      actor,
      payload: { id: params.id },
    });

    return getAccount(ctx, params.id);
  });
}

export function setActiveAccount(ctx: Context, id: string, actor = "user"): Account {
  const acc = getAccount(ctx, id);
  const now = ctx.now();
  inTransaction(ctx.db, () => {
    ctx.db
      .prepare("UPDATE account SET active = 0, updated_at = ? WHERE provider = ?")
      .run(now, acc.provider);
    ctx.db
      .prepare("UPDATE account SET active = 1, updated_at = ? WHERE id = ?")
      .run(now, id);
  });
  appendEvent(ctx, {
    workspaceId: null,
    kind: "account.set_active",
    actor,
    payload: { id, provider: acc.provider },
  });
  return getAccount(ctx, id);
}

export function deleteAccount(ctx: Context, id: string, enc?: Encryptor, actor = "user"): void {
  const acc = getAccount(ctx, id);
  inTransaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM account WHERE id = ?").run(id);
    if (enc) {
      try {
        deleteSecret(ctx, `acc_${id}`, actor);
      } catch {
        // secret might not have existed
      }
    }
  });
  appendEvent(ctx, {
    workspaceId: null,
    kind: "account.deleted",
    actor,
    payload: { id, provider: acc.provider },
  });
}

export function getAccountApiKey(ctx: Context, enc: Encryptor, id: string): string | null {
  try {
    return getSecret(ctx, enc, `acc_${id}`);
  } catch {
    return null;
  }
}

/** CLI login commands for official tools */
export const CLI_LOGIN_COMMANDS: Record<string, { binary: string; command: string; description: string }> = {
  anthropic: { binary: "claude", command: "claude login", description: "Login oficial da Anthropic Claude Code" },
  google: { binary: "gcloud", command: "gcloud auth login", description: "Login oficial do Google Cloud / Vertex AI" },
  openai: { binary: "openai", command: "openai login", description: "Login oficial da OpenAI CLI" },
  github: { binary: "gh", command: "gh auth login", description: "Login oficial do GitHub Copilot / CLI" },
};
