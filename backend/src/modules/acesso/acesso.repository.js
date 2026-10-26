const { and, eq, isNull, isNotNull, inArray, or, gte, lt, desc, asc, sql } = require("drizzle-orm");
const { db: dbPadrao, schema } = require("../../../db");
const env = require("../../config/env");
const {
  CAMPOS_DATA, doBanco, primeiro, contemSemCaixa, sqlInstante, inserirUm, atualizarUm,
} = require("../../utils/dbHelpers");

const { acesso, aluno, pessoa, assinatura } = schema;

/**
 * Todo o acesso ao banco do módulo fica aqui (Drizzle). Funções que participam de uma transação
 * recebem `exec` (o `tx` de comLockDoAluno); sem ele usam a conexão compartilhada.
 */

/* ------------------------------ consultas ------------------------------ */

function buildWhere({ alunoId, tipo, busca, desde, ate } = {}) {
  const digitos = busca ? busca.replace(/\D/g, "") : "";

  return and(
    isNull(acesso.deletedAt),
    alunoId ? eq(acesso.alunoId, alunoId) : undefined,
    tipo ? eq(acesso.tipoAcesso, tipo) : undefined,
    desde ? gte(acesso.dataHoraAcesso, desde) : undefined,
    ate ? lt(acesso.dataHoraAcesso, ate) : undefined,
    // Com `busca`, só entram acessos cujo aluno tem pessoa com nome/CPF correspondente.
    busca
      ? or(
          contemSemCaixa(pessoa.nome, busca),
          contemSemCaixa(pessoa.cpf, busca),
          digitos ? contemSemCaixa(pessoa.cpf, digitos) : undefined,
        )
      : undefined,
  );
}

/** Histórico de acessos (mais recentes primeiro), com { aluno: { id, status, pessoa: { id, nome, cpf } } }. */
const findAll = async (filtros = {}, take) => {
  const consulta = dbPadrao
    .select({
      a: acesso,
      alunoId: aluno.id,
      alunoStatus: aluno.status,
      pessoaId: pessoa.id,
      pessoaNome: pessoa.nome,
      pessoaCpf: pessoa.cpf,
    })
    .from(acesso)
    .leftJoin(aluno, eq(aluno.id, acesso.alunoId))
    .leftJoin(pessoa, eq(pessoa.id, aluno.pessoaId))
    .where(buildWhere(filtros))
    .orderBy(sql`${acesso.dataHoraAcesso} desc nulls last`, desc(acesso.id));

  const linhas = await (take ? consulta.limit(take) : consulta);

  return linhas.map((l) => ({
    ...l.a,
    aluno: l.alunoId
      ? {
          id: l.alunoId,
          status: l.alunoStatus,
          pessoa: l.pessoaId ? { id: l.pessoaId, nome: l.pessoaNome, cpf: l.pessoaCpf } : null,
        }
      : null,
  }));
};

/** Instantes (Date) das entradas liberadas a partir de `desde` — base dos indicadores do Dashboard. */
const findEntradasDesde = async (desde) => {
  const linhas = await dbPadrao
    .select({ dataHoraAcesso: acesso.dataHoraAcesso })
    .from(acesso)
    .where(and(isNull(acesso.deletedAt), eq(acesso.tipoAcesso, "entrada"), gte(acesso.dataHoraAcesso, desde)));
  return linhas.map((l) => l.dataHoraAcesso).filter(Boolean);
};

const resumirEntradasDashboard = async (desde, ate) => {
  const resultado = await dbPadrao.execute(sql`
    SELECT
      TO_CHAR(data_hora_acesso AT TIME ZONE ${env.timezone}::text, 'YYYY-MM-DD') AS dia,
      EXTRACT(HOUR FROM data_hora_acesso AT TIME ZONE ${env.timezone}::text)::int AS hora,
      COUNT(*)::int AS total
    FROM acesso
    WHERE deleted_at IS NULL
      AND tipo_acesso = 'entrada'
      AND data_hora_acesso >= ${sqlInstante(desde)}
      AND data_hora_acesso < ${sqlInstante(ate)}
    GROUP BY 1, 2
  `);
  return resultado.rows;
};

const existsAluno = async (id) =>
  Boolean(
    primeiro(
      await dbPadrao
        .select({ id: aluno.id })
        .from(aluno)
        .where(and(eq(aluno.id, id), isNull(aluno.deletedAt)))
        .limit(1),
    ),
  );

/** Aluno (não excluído, de pessoa não excluída) dono de um dos formatos de CPF informados. */
const findAlunoPorCpf = async (cpfCandidatos, exec = dbPadrao) => {
  const linha = primeiro(
    await exec
      .select({
        id: aluno.id,
        status: aluno.status,
        pessoaId: pessoa.id,
        pessoaNome: pessoa.nome,
        pessoaCpf: pessoa.cpf,
      })
      .from(aluno)
      .innerJoin(pessoa, eq(pessoa.id, aluno.pessoaId))
      .where(and(isNull(aluno.deletedAt), isNull(pessoa.deletedAt), inArray(pessoa.cpf, cpfCandidatos)))
      .orderBy(sql`${aluno.dataMatricula} desc nulls last`, asc(aluno.id))
      .limit(1),
  );
  if (!linha) return null;
  return { id: linha.id, status: linha.status, pessoa: { id: linha.pessoaId, nome: linha.pessoaNome, cpf: linha.pessoaCpf } };
};

// TODO(integração): quando o módulo de Matrículas (Marjory) expuser a consulta de matrícula ativa,
// o acesso.service deve passar a consumi-la em vez desta leitura direta de assinatura.
const findAssinaturasDoAluno = async (alunoId, exec = dbPadrao) => {
  const linhas = await exec
    .select({
      id: assinatura.id,
      statusAssinatura: assinatura.statusAssinatura,
      dataInicio: assinatura.dataInicio,
      dataFim: assinatura.dataFim,
    })
    .from(assinatura)
    .where(and(eq(assinatura.alunoId, alunoId), isNull(assinatura.deletedAt)));
  return linhas.map((l) => doBanco(l, CAMPOS_DATA.assinatura));
};

const findEntradaAberta = async (alunoId, exec = dbPadrao) =>
  primeiro(
    await exec
      .select({ id: acesso.id })
      .from(acesso)
      .where(
        and(
          eq(acesso.alunoId, alunoId),
          eq(acesso.tipoAcesso, "entrada"),
          isNull(acesso.deletedAt),
          isNotNull(acesso.horaEntrada),
          isNull(acesso.horaSaida),
        ),
      )
      .orderBy(desc(acesso.horaEntrada))
      .limit(1),
  );

const findUltimaSaida = async (alunoId, exec = dbPadrao) =>
  primeiro(
    await exec
      .select({ horaSaida: acesso.horaSaida })
      .from(acesso)
      .where(
        and(
          eq(acesso.alunoId, alunoId),
          eq(acesso.tipoAcesso, "entrada"),
          isNull(acesso.deletedAt),
          isNotNull(acesso.horaSaida),
        ),
      )
      .orderBy(desc(acesso.horaSaida))
      .limit(1),
  );

/* ------------------------------ escrita ------------------------------ */

const createEntrada = (alunoId, agora, exec = dbPadrao) =>
  inserirUm(exec, acesso, { alunoId, tipoAcesso: "entrada", dataHoraAcesso: agora, horaEntrada: agora, horaSaida: null });

const createBloqueio = (alunoId, agora, exec = dbPadrao) =>
  inserirUm(exec, acesso, { alunoId, tipoAcesso: "bloqueado", dataHoraAcesso: agora, horaEntrada: null, horaSaida: null });

const updateSaida = (id, agora, exec = dbPadrao) => atualizarUm(exec, acesso, id, { horaSaida: agora });

/**
 * Executa `fn(tx)` numa transação que serializa os registros do MESMO aluno
 * (lock consultivo do Postgres, liberado no fim da transação). Evita duas entradas abertas
 * quando a catraca/botão dispara duas vezes ao mesmo tempo. Alunos diferentes não se bloqueiam.
 */
const comLockDoAluno = (alunoId, fn) =>
  dbPadrao.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${alunoId}::text))`);
    return fn(tx);
  });

module.exports = {
  findAll,
  findEntradasDesde,
  resumirEntradasDashboard,
  existsAluno,
  findAlunoPorCpf,
  findAssinaturasDoAluno,
  findEntradaAberta,
  findUltimaSaida,
  createEntrada,
  createBloqueio,
  updateSaida,
  comLockDoAluno,
};
