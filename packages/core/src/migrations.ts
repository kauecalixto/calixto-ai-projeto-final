export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: readonly string[];
}

export const NODE_KINDS = [
  "agent",
  "note",
  "file",
  "terminal",
  "qa_result",
  "milestone",
  "text",
  "group",
] as const;

export const CONNECTION_KINDS = ["comm", "dep", "ref"] as const;
export const AGENT_ROLES = [
  "assistant",
  "researcher",
  "architect",
  "engineer",
  "developer",
  "reviewer",
  "critic",
  "leader",
  "orchestrator",
  "qa",
  "security",
  "documenter",
  "devops",
] as const;
export const AGENT_ADAPTERS = ["process", "provider"] as const;
export const AGENT_STATES = [
  "created",
  "creating",
  "starting",
  "running",
  "waiting_input",
  "waiting_review",
  "idle",
  "completed",
  "failed",
  "stopping",
  "stopped",
  "cancelled",
] as const;

export const TASK_STATUSES = [
  "pending",
  "blocked",
  "ready",
  "in_progress",
  "qa",
  "review",
  "waiting_review",
  "completed",
  "failed",
  "cancelled",
] as const;

export const TASK_STAGES = [
  "intake",
  "planning",
  "implementation",
  "qa",
  "review",
  "consolidation",
] as const;

export const ACCOUNT_STATUSES = [
  "active",
  "expired",
  "missing_auth",
  "error",
] as const;

const kindList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "workspaces, nodes, connections, events",
    up: [
      `CREATE TABLE workspace (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
        archived      INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
        sort_order    INTEGER NOT NULL DEFAULT 0,
        camera_x      REAL NOT NULL DEFAULT 0,
        camera_y      REAL NOT NULL DEFAULT 0,
        camera_zoom   REAL NOT NULL DEFAULT 1 CHECK (camera_zoom >= 0.1 AND camera_zoom <= 3),
        settings_json TEXT NOT NULL DEFAULT '{}',
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      )`,
      `CREATE TABLE node (
        id           TEXT NOT NULL PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        kind         TEXT NOT NULL CHECK (kind IN (${kindList(NODE_KINDS)})),
        x            REAL NOT NULL,
        y            REAL NOT NULL,
        w            REAL NOT NULL CHECK (w > 0),
        h            REAL NOT NULL CHECK (h > 0),
        z            INTEGER NOT NULL DEFAULT 0,
        locked       INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
        redacted     INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)),
        group_id     TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        UNIQUE (workspace_id, id)
      )`,
      `CREATE INDEX node_workspace ON node(workspace_id)`,
      `CREATE TABLE connection (
        id           TEXT NOT NULL PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        from_node    TEXT NOT NULL,
        to_node      TEXT NOT NULL,
        kind         TEXT NOT NULL CHECK (kind IN (${kindList(CONNECTION_KINDS)})),
        directed     INTEGER NOT NULL DEFAULT 1 CHECK (directed IN (0, 1)),
        policy_json  TEXT NOT NULL DEFAULT '{}',
        created_at   TEXT NOT NULL,
        CHECK (from_node <> to_node),
        FOREIGN KEY (workspace_id, from_node) REFERENCES node(workspace_id, id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id, to_node)   REFERENCES node(workspace_id, id) ON DELETE CASCADE
      )`,
      `CREATE INDEX connection_workspace ON connection(workspace_id)`,
      `CREATE TABLE event (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id TEXT REFERENCES workspace(id) ON DELETE CASCADE,
        ts           TEXT NOT NULL,
        kind         TEXT NOT NULL,
        actor        TEXT NOT NULL,
        task_id      TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}'
      )`,
      `CREATE INDEX event_workspace ON event(workspace_id, id)`,
    ],
  },
  {
    version: 2,
    name: "secrets (encrypted blobs only)",
    up: [
      `CREATE TABLE secret (
        name       TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 64),
        blob       BLOB NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 3,
    name: "app_state (small key/value for UI continuity)",
    up: [
      `CREATE TABLE app_state (
        key        TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 4,
    name: "agents",
    up: [
      `CREATE TABLE agent (
        id            TEXT PRIMARY KEY,
        workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        node_id       TEXT NOT NULL,
        name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
        role          TEXT NOT NULL DEFAULT 'assistant',
        adapter       TEXT NOT NULL CHECK (adapter IN (${kindList(AGENT_ADAPTERS)})),
        provider      TEXT NOT NULL DEFAULT 'local',
        model         TEXT NOT NULL DEFAULT 'default',
        system_prompt TEXT NOT NULL DEFAULT '',
        cwd           TEXT NOT NULL DEFAULT '',
        policy_json   TEXT NOT NULL DEFAULT '{}',
        state         TEXT NOT NULL DEFAULT 'idle' CHECK (state IN (${kindList(AGENT_STATES)})),
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        FOREIGN KEY (workspace_id, node_id) REFERENCES node(workspace_id, id) ON DELETE CASCADE
      )`,
      `CREATE INDEX agent_workspace ON agent(workspace_id)`,
    ],
  },
  {
    version: 5,
    name: "accounts, tasks, file_locks, note_history",
    up: [
      `CREATE TABLE account (
        id             TEXT PRIMARY KEY,
        name           TEXT NOT NULL CHECK (length(trim(name)) > 0),
        provider       TEXT NOT NULL,
        active         INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
        auth_type      TEXT NOT NULL DEFAULT 'api_key',
        non_secret_id  TEXT NOT NULL DEFAULT '',
        status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN (${kindList(ACCOUNT_STATUSES)})),
        settings_json  TEXT NOT NULL DEFAULT '{}',
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      )`,
      `CREATE INDEX account_provider ON account(provider)`,
      `CREATE TABLE task (
        id                   TEXT PRIMARY KEY,
        workspace_id         TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        parent_id            TEXT,
        title                TEXT NOT NULL CHECK (length(trim(title)) > 0),
        description          TEXT NOT NULL DEFAULT '',
        instructions         TEXT NOT NULL DEFAULT '',
        acceptance_criteria  TEXT NOT NULL DEFAULT '',
        relevant_files_json  TEXT NOT NULL DEFAULT '[]',
        status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (${kindList(TASK_STATUSES)})),
        assignee_id          TEXT,
        assigned_agent_id    TEXT,
        stage                TEXT NOT NULL DEFAULT 'intake' CHECK (stage IN (${kindList(TASK_STAGES)})),
        retry_count          INTEGER NOT NULL DEFAULT 0,
        max_retries          INTEGER NOT NULL DEFAULT 3,
        dependencies_json    TEXT NOT NULL DEFAULT '[]',
        results_json         TEXT NOT NULL DEFAULT '{}',
        errors_json          TEXT NOT NULL DEFAULT '[]',
        error_message        TEXT,
        created_at           TEXT NOT NULL,
        updated_at           TEXT NOT NULL
      )`,
      `CREATE INDEX task_workspace ON task(workspace_id)`,
      `CREATE INDEX task_status ON task(workspace_id, status)`,
      `CREATE TABLE file_lock (
        workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        file_path     TEXT NOT NULL,
        agent_id      TEXT NOT NULL,
        acquired_at   TEXT NOT NULL,
        expires_at    TEXT NOT NULL,
        PRIMARY KEY (workspace_id, file_path)
      )`,
      `CREATE TABLE note_history (
        id            TEXT PRIMARY KEY,
        workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        note_id       TEXT NOT NULL,
        version       INTEGER NOT NULL,
        content       TEXT NOT NULL,
        author        TEXT NOT NULL,
        created_at    TEXT NOT NULL
      )`,
      `CREATE INDEX note_history_note ON note_history(workspace_id, note_id)`,
    ],
  },
  {
    version: 6,
    name: "custom_role",
    up: [
      `CREATE TABLE custom_role (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
        description   TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL DEFAULT '',
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 7,
    name: "partitura",
    up: [
      `CREATE TABLE partitura (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
        data_json   TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 8,
    name: "custom_preset (presets de agente criados pelo usuario)",
    up: [
      `CREATE TABLE custom_preset (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
        description TEXT NOT NULL DEFAULT '',
        executable  TEXT NOT NULL CHECK (length(executable) > 0),
        args_json   TEXT NOT NULL DEFAULT '[]',
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 9,
    name: "language_settings (Calixto Language Engine: uma linha so)",
    up: [
      `CREATE TABLE language_settings (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
];
