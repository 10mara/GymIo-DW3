/**
 * Banco falso para testes dos repositories (sem Postgres, sem rede).
 *
 * Usa o Drizzle DE VERDADE sobre um driver que apenas registra o SQL e os parâmetros que seriam
 * enviados ao banco e devolve as linhas que o teste mandar. Assim os testes verificam o SQL real e o
 * mapeamento das linhas — não um mock do repository.
 *
 * Formato das linhas devolvidas:
 *  - db.select(...)  -> ARRAYS, na ordem das colunas selecionadas (use `linha(tabela, {...})`);
 *  - db.execute(sql) -> OBJETOS (SQL cru).
 * Valores no formato TEXTO do pg: date "2026-10-21", timestamptz "2026-10-21 18:30:00+00".
 */
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { getTableColumns } = require("drizzle-orm");
const schema = require("../../db/schema");

const compactar = (texto) => texto.replace(/\s+/g, " ").trim();

function criarBancoFalso(responder = () => []) {
  const chamadas = [];

  const registrar = async (consulta, valores) => {
    const objeto = typeof consulta === "object" && consulta !== null;
    const chamada = {
      sql: compactar(objeto ? consulta.text : consulta),
      // O Drizzle envia os parâmetros como 2º argumento do client.query(config, params).
      values: valores ?? (objeto ? consulta.values : undefined) ?? [],
    };
    chamadas.push(chamada);
    const rows = (await responder(chamada, chamadas.length - 1)) ?? [];
    return { rows, rowCount: rows.length, command: "", fields: [] };
  };

  // Pool real (instanceof é checado pelo Drizzle nas transações), mas sem nunca abrir conexão.
  const pool = new Pool();
  pool.query = registrar;
  pool.connect = async () => ({ query: registrar, release() {} });

  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    schema,
    chamadas,
    /** Consultas do negócio, sem begin/commit/rollback. */
    consultas: () => chamadas.filter((c) => !/^(begin|commit|rollback)$/i.test(c.sql)),
  };
}

/** Linha (array) de uma tabela inteira, na ordem das colunas do schema. Campos omitidos viram null. */
const linha = (tabela, valores) =>
  Object.keys(getTableColumns(tabela)).map((propriedade) => valores[propriedade] ?? null);

module.exports = { criarBancoFalso, linha, schema };
