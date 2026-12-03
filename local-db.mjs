import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function openLocalDB(path = ':memory:') {
  const sql = new DatabaseSync(path);
  sql.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'));
  function prepare(text, args = []) {
    const statement = sql.prepare(text);
    return {
      bind(...values) { return prepare(text,values); },
      first() { return statement.get(...args) || null; },
      run() {
        if (statement.columns().length) return {results:statement.all(...args)};
        return {results:[],meta:{changes:statement.run(...args).changes}};
      }
    };
  }
  return { prepare, batch(statements) {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(s=>s.run());
      sql.exec('COMMIT');
      return results;
    } catch(error) { sql.exec('ROLLBACK'); throw error; }
  }, close:()=>sql.close() };
}
