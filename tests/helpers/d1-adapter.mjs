import { DatabaseSync } from "node:sqlite";

/** Minimal in-process D1 adapter backed by a temporary SQLite database. */
export class IsolatedD1 {
  constructor() {
    this.database = new DatabaseSync(":memory:");
    this.database.exec("PRAGMA foreign_keys=ON;");
    this.batchTail = Promise.resolve();
  }

  prepare(sql) {
    const database = this.database;
    const bind = (values) => ({
      returnsRows: /^\s*SELECT\b/i.test(sql),
      async first() {
        return database.prepare(sql).get(...values) ?? null;
      },
      async all() {
        return { results: database.prepare(sql).all(...values) };
      },
      async run() {
        const result = database.prepare(sql).run(...values);
        return {
          meta: {
            last_row_id: Number(result.lastInsertRowid),
            changes: Number(result.changes),
          },
        };
      },
    });
    return {
      ...bind([]),
      bind(...values) {
        if (values.length > 100)
          throw new Error(
            "D1 limit: maximum 100 bound parameters per SQL query",
          );
        return bind(values);
      },
    };
  }

  async batch(statements) {
    const previous = this.batchTail;
    let release;
    this.batchTail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    this.database.exec("BEGIN;");
    try {
      const results = [];
      for (const statement of statements)
        results.push(
          await (statement.returnsRows ? statement.all() : statement.run()),
        );
      this.database.exec("COMMIT;");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    } finally {
      release();
    }
  }

  close() {
    this.database.close();
  }
}
