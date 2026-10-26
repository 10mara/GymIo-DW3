require("./helpers/setup");
const test = require("node:test");
const assert = require("node:assert/strict");

// Carrega o db/index.js REAL (Pool do pg só abre conexão ao receber a primeira consulta).
const conexao = require("../db");

test.after(() => conexao.closeDatabaseConnection());

test("DATABASE_URL: separa sslmode e connection_limit e descarta parâmetros que o pg não entende", () => {
  const r = conexao.lerDatabaseUrl("postgresql://u:p@db.x.supabase.co:5432/postgres?schema=public&sslmode=require&connection_limit=2&pgbouncer=true");
  assert.deepEqual(r, { connectionString: "postgresql://u:p@db.x.supabase.co:5432/postgres", sslmode: "require", connectionLimit: 2 });

  const simples = conexao.lerDatabaseUrl("postgresql://u:p@h:5432/d");
  assert.deepEqual(simples, { connectionString: "postgresql://u:p@h:5432/d", sslmode: null, connectionLimit: null });

  assert.equal(conexao.lerDatabaseUrl("postgresql://u:p@h/d?application_name=gymio&sslmode=disable").connectionString, "postgresql://u:p@h/d?application_name=gymio");
});

test("SSL: require não valida o certificado; verify-full valida; sem sslmode e sem DB_SSL não usa SSL", () => {
  delete process.env.DB_SSL_REJECT_UNAUTHORIZED;
  assert.deepEqual(conexao.resolverSsl("require"), { rejectUnauthorized: false });
  assert.deepEqual(conexao.resolverSsl("prefer"), { rejectUnauthorized: false });
  assert.deepEqual(conexao.resolverSsl("verify-full"), { rejectUnauthorized: true });
  assert.deepEqual(conexao.resolverSsl("verify-ca"), { rejectUnauthorized: true });
  assert.equal(conexao.resolverSsl("disable"), undefined);
  assert.equal(conexao.resolverSsl(null), undefined);
});

test("SSL: DB_SSL_REJECT_UNAUTHORIZED sempre manda sobre o sslmode", () => {
  process.env.DB_SSL_REJECT_UNAUTHORIZED = "true";
  assert.deepEqual(conexao.resolverSsl("require"), { rejectUnauthorized: true });
  process.env.DB_SSL_REJECT_UNAUTHORIZED = "false";
  assert.deepEqual(conexao.resolverSsl("verify-full"), { rejectUnauthorized: false });
  delete process.env.DB_SSL_REJECT_UNAUTHORIZED;
});

test("o Drizzle exportado enxerga o schema e o pool usa o limite de conexões padrão", () => {
  assert.equal(typeof conexao.db.select, "function");
  assert.ok(conexao.schema.pessoa);
  assert.equal(conexao.pool.options.max, 5);
});
