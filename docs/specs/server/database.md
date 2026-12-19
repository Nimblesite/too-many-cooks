# Database

## `[DB-MIGRATE]` — Database schema (DataProvider, SQLite)

Schema defined in `src/too-many-cooks/packages/too-many-cooks/schema/tmc-schema.yaml` — the single source of truth. **No hand-written DDL.** On startup the server runs the bundled [DataProviderMigrate](https://dataprovider.tech/docs/migrations/) CLI (pinned in `scripts/dataprovider-version`, fetched and SHA256-verified by `scripts/fetch-dataprovider.mjs`, shipped in the npm package under `dataprovider/<platform>-<arch>/`). It diffs the live DB against the YAML and applies only the difference, so a fresh DB is created and drift is repaired in place. The binary is spawned by absolute path — no npx, no PATH lookup. If migration still fails, the DB file is deleted and recreated (no legacy DB support).

> The same schema runs on SQLite and PostgreSQL.

```mermaid
erDiagram
    Identity ||--o{ Lock : holds
    Identity ||--o{ Message : sends
    Identity ||--o| Plan : has

    Identity {
        string agent_name PK
        string agent_key UK
        int active
        int registered_at
        int last_active
    }

    Lock {
        string file_path PK
        string agent_name FK
        int acquired_at
        int expires_at
        string reason
        int version
    }

    Message {
        string id PK
        string from_agent FK
        string to_agent
        string content
        int created_at
        int read_at
    }

    Plan {
        string agent_name PK "FK to Identity"
        string goal
        string current_task
        int updated_at
    }
```
