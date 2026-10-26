/**
 * ============================================================
 * CONEXÃO ÚNICA COM O POSTGRESQL (Supabase) — Pool `pg` + Drizzle ORM
 * ============================================================
 * Todos os módulos usam ESTE arquivo:
 *   const { db } = require("../../../db");     // a partir de src/modules/<modulo>/
 * Nunca crie outro Pool ou outro drizzle() em outro lugar.
 */
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");

const env = require("../config/env");
const schema = require("./schema");

/**
 * Interpreta a DATABASE_URL:
 *  - separa `sslmode` (o `pg` trataria "require" como "verify-full" e pode rejeitar o certificado do Supabase);
 *  - aceita `connection_limit` (parâmetro que o time já usava) como tamanho do pool;
 *  - descarta parâmetros que o `pg` não entende (`schema`, `pgbouncer`, `pool_timeout`, ...).
 */
function lerDatabaseUrl(raw) {
  const [base, query = ""] = String(raw).split("?");
  const params = new URLSearchParams(query);

  const sslmode = (params.get("sslmode") || "").toLowerCase() || null;
  const connectionLimit = Number(params.get("connection_limit")) || null;

  // Mantém só o que o `pg` entende de verdade (ex.: application_name).
  const manter = ["application_name", "options"];
  const restante = new URLSearchParams();
  manter.forEach((chave) => params.has(chave) && restante.set(chave, params.get(chave)));

  const texto = restante.toString();
  return { connectionString: texto ? `${base}?${texto}` : base, sslmode, connectionLimit };
}

/**
 * Regras de SSL (mesma semântica do libpq, para não quebrar quem já tinha `?sslmode=require`):
 *  - sslmode=disable                      -> sem SSL (a menos que DB_SSL=true);
 *  - sslmode=require/prefer/allow         -> criptografa SEM validar o certificado;
 *  - sslmode=verify-ca / verify-full      -> criptografa validando o certificado;
 *  - sem sslmode, mas DB_SSL=true         -> criptografa validando (padrão antigo do projeto);
 *  - DB_SSL_REJECT_UNAUTHORIZED=true|false sempre manda sobre as regras acima.
 */
function resolverSsl(sslmode) {
  const forcado = process.env.DB_SSL_REJECT_UNAUTHORIZED;
  const validarForcado = forcado === "true" ? true : forcado === "false" ? false : null;

  const modosComSsl = ["require", "prefer", "allow", "no-verify", "verify-ca", "verify-full"];
  const usarSsl = env.dbSsl || modosComSsl.includes(sslmode);
  if (!usarSsl) return undefined;

  if (validarForcado !== null) return { rejectUnauthorized: validarForcado };
  if (sslmode === "verify-ca" || sslmode === "verify-full") return { rejectUnauthorized: true };
  if (sslmode) return { rejectUnauthorized: false };
  return { rejectUnauthorized: env.dbSslRejectUnauthorized };
}

const { connectionString, sslmode, connectionLimit } = lerDatabaseUrl(env.databaseUrl);

const pool = new Pool({
  connectionString,
  max: env.dbPoolMax || connectionLimit || 5,
  idleTimeoutMillis: env.dbIdleTimeoutMs,
  connectionTimeoutMillis: env.dbConnectionTimeoutMs,
  ssl: resolverSsl(sslmode),
});

pool.on("error", (error) => {
  console.error("Erro inesperado no pool PostgreSQL:", error);
});

const db = drizzle(pool, { schema });

async function checkDatabaseConnection() {
  const result = await pool.query("SELECT NOW() AS now");
  return result.rows[0];
}

async function closeDatabaseConnection() {
  await pool.end();
}

module.exports = {
  db,
  pool,
  schema,
  checkDatabaseConnection,
  closeDatabaseConnection,
  // exportadas para teste
  lerDatabaseUrl,
  resolverSsl,
};
