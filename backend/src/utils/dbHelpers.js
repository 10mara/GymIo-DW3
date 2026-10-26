/**
 * Apoio para os repositories que usam Drizzle.
 *
 * Por que existe: o schema (db/schema.js) mantém colunas `date` como string "AAAA-MM-DD" (formato que o
 * código legado já consome). Já os services/serializers dos módulos novos trabalham com `Date` (UTC, meia-noite).
 * Estas funções convertem nas BORDAS do repository, então services e serializers não precisam saber disso.
 */
const { eq, sql } = require("drizzle-orm");
const AppError = require("./AppError");

/** Colunas `date` de cada tabela (as únicas que precisam de conversão). */
const CAMPOS_DATA = {
  pessoa: ["dataNascimento"],
  aluno: ["dataMatricula"],
  funcionario: ["dataAdmissao"],
  assinatura: ["dataInicio", "dataFim", "dataAssinatura"],
};

/** Date (UTC 00:00) -> "AAAA-MM-DD". Strings, null e undefined passam sem mudança. */
const dataParaBanco = (valor) => (valor instanceof Date ? valor.toISOString().slice(0, 10) : valor);

/** "AAAA-MM-DD" -> Date (UTC 00:00). null/undefined passam sem mudança. */
const dataDoBanco = (valor) =>
  typeof valor === "string" ? new Date(`${valor.slice(0, 10)}T00:00:00.000Z`) : valor;

/** Converte os campos de data de um objeto antes de gravar/filtrar. Não altera o original. */
function paraBanco(dados, campos = []) {
  if (!dados) return dados;
  const copia = { ...dados };
  campos.forEach((c) => {
    if (c in copia) copia[c] = dataParaBanco(copia[c]);
  });
  return copia;
}

/** Converte os campos de data de uma linha lida do banco. Não altera o original. */
function doBanco(linha, campos = []) {
  if (!linha) return linha;
  const copia = { ...linha };
  campos.forEach((c) => {
    if (c in copia) copia[c] = dataDoBanco(copia[c]);
  });
  return copia;
}

const semUndefined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

const primeiro = (linhas) => linhas[0] ?? null;

/** Igualdade sem diferenciar maiúsculas/minúsculas (compara em minúsculas dos dois lados). */
const igualSemCaixa = (coluna, valor) => sql`lower(${coluna}) = lower(${valor})`;

/** `contém` sem diferenciar maiúsculas, escapando % _ \ digitados pelo usuário. */
const contemSemCaixa = (coluna, texto) =>
  sql`${coluna} ilike ${`%${String(texto).replace(/[\\%_]/g, "\\$&")}%`}`;

/** Parâmetro de data para SQL cru: sempre string + cast, imune ao fuso do servidor. */
const sqlData = (date) => sql`${dataParaBanco(date)}::date`;
const sqlInstante = (date) => sql`${date.toISOString()}::timestamptz`;

const naoEncontrado = () => new AppError(404, "Registro não encontrado.");

/** INSERT ... RETURNING de uma linha. */
async function inserirUm(exec, tabela, dados, campos = []) {
  const [linha] = await exec.insert(tabela).values(paraBanco(dados, campos)).returning();
  return doBanco(linha, campos);
}

/**
 * UPDATE de uma linha por id. Campos `undefined` são ignorados; `null` grava NULL.
 * Sem nenhum campo para mudar, apenas devolve a linha atual. Id inexistente -> 404.
 */
async function atualizarUm(exec, tabela, id, dados, campos = []) {
  const valores = semUndefined(paraBanco(dados, campos));
  const consulta = Object.keys(valores).length
    ? exec.update(tabela).set(valores).where(eq(tabela.id, id)).returning()
    : exec.select().from(tabela).where(eq(tabela.id, id)).limit(1);
  const [linha] = await consulta;
  if (!linha) throw naoEncontrado();
  return doBanco(linha, campos);
}

module.exports = {
  CAMPOS_DATA,
  dataParaBanco,
  dataDoBanco,
  paraBanco,
  doBanco,
  semUndefined,
  primeiro,
  igualSemCaixa,
  contemSemCaixa,
  sqlData,
  sqlInstante,
  naoEncontrado,
  inserirUm,
  atualizarUm,
};
