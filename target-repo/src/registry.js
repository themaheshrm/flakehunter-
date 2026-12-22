// A tiny in-process "database" that must be migrated before it is used.
let tables = null;

export function migrate() {
  tables = ["users", "orders"];
  return tables.length;
}

export function listTables() {
  if (tables === null) throw new Error("database not migrated");
  return [...tables];
}
