const { and, eq, isNull, inArray, desc, asc, sql, count, exists } = require("drizzle-orm");
const { db: dbPadrao, schema } = require("../../../db");
const {
  CAMPOS_DATA, paraBanco, doBanco, primeiro, sqlData, inserirUm, atualizarUm,
} = require("../../utils/dbHelpers");

const { pessoa, aluno, funcionario, assinatura, plano, cargo } = schema;

/** Executa várias operações de forma atômica: repository.transaction(async (tx) => { ... }) */
const transaction = (fn) => dbPadrao.transaction(fn);

const dataAssinaturaDesc = sql`${assinatura.dataAssinatura} desc nulls last`;

/**
 * Monta a estrutura usada pela listagem, igual à que o service/serializer esperam:
 *   pessoa { alunos: [aluno { assinaturas: [assinatura { plano: { nomePlano } }] }], funcionarios: [funcionario] }
 * Sempre 4 consultas, independente de quantas pessoas existam (sem N+1).
 */
async function montarListagem(pessoas, exec = dbPadrao) {
  if (!pessoas.length) return [];
  const ids = pessoas.map((p) => p.id);

  const [alunos, funcionarios] = await Promise.all([
    exec
      .select()
      .from(aluno)
      .where(and(inArray(aluno.pessoaId, ids), isNull(aluno.deletedAt)))
      .orderBy(desc(aluno.dataMatricula), asc(aluno.id)),
    exec
      .select()
      .from(funcionario)
      .where(and(inArray(funcionario.pessoaId, ids), isNull(funcionario.deletedAt)))
      .orderBy(desc(funcionario.dataAdmissao), asc(funcionario.id)),
  ]);

  // Já vêm ordenados do mais recente para o mais antigo: o primeiro de cada pessoa é o que vale.
  const alunoPorPessoa = new Map();
  alunos.forEach((a) => !alunoPorPessoa.has(a.pessoaId) && alunoPorPessoa.set(a.pessoaId, a));
  const funcionarioPorPessoa = new Map();
  funcionarios.forEach((f) => !funcionarioPorPessoa.has(f.pessoaId) && funcionarioPorPessoa.set(f.pessoaId, f));

  const alunoIds = [...alunoPorPessoa.values()].map((a) => a.id);
  const assinaturas = alunoIds.length
    ? await exec
        .select({ assinatura, nomePlano: plano.nomePlano })
        .from(assinatura)
        .leftJoin(plano, eq(plano.id, assinatura.planoId))
        .where(and(inArray(assinatura.alunoId, alunoIds), isNull(assinatura.deletedAt)))
        .orderBy(dataAssinaturaDesc, asc(assinatura.id))
    : [];

  const assinaturaPorAluno = new Map();
  assinaturas.forEach((linha) => {
    if (assinaturaPorAluno.has(linha.assinatura.alunoId)) return;
    assinaturaPorAluno.set(linha.assinatura.alunoId, {
      ...doBanco(linha.assinatura, CAMPOS_DATA.assinatura),
      plano: linha.nomePlano != null ? { nomePlano: linha.nomePlano } : null,
    });
  });

  return pessoas.map((p) => {
    const a = alunoPorPessoa.get(p.id);
    const f = funcionarioPorPessoa.get(p.id);
    return {
      ...doBanco(p, CAMPOS_DATA.pessoa),
      alunos: a
        ? [{ ...doBanco(a, CAMPOS_DATA.aluno), assinaturas: assinaturaPorAluno.has(a.id) ? [assinaturaPorAluno.get(a.id)] : [] }]
        : [],
      funcionarios: f ? [doBanco(f, CAMPOS_DATA.funcionario)] : [],
    };
  });
}

const findAll = async (tipo) => {
  const temAlunoAtivo = exists(
    dbPadrao
      .select({ um: sql`1` })
      .from(aluno)
      .where(and(eq(aluno.pessoaId, pessoa.id), isNull(aluno.deletedAt))),
  );

  const pessoas = await dbPadrao
    .select()
    .from(pessoa)
    .where(and(isNull(pessoa.deletedAt), tipo === "aluno" ? temAlunoAtivo : undefined))
    .orderBy(sql`${pessoa.createdAt} desc nulls last`, desc(pessoa.id));

  return montarListagem(pessoas);
};

const findById = async (id) => {
  const pessoas = await dbPadrao
    .select()
    .from(pessoa)
    .where(and(eq(pessoa.id, id), isNull(pessoa.deletedAt)))
    .limit(1);
  return primeiro(await montarListagem(pessoas));
};

const findAtivaBasica = async (id, exec = dbPadrao) =>
  primeiro(
    await exec
      .select({ id: pessoa.id })
      .from(pessoa)
      .where(and(eq(pessoa.id, id), isNull(pessoa.deletedAt)))
      .limit(1),
  );

/** Pessoa (+ aluno/assinatura e/ou funcionário) criados de forma atômica. */
const createCompleta = ({ pessoa: dadosPessoa, aluno: dadosAluno, assinatura: dadosAssinatura, funcionario: dadosFuncionario }) =>
  dbPadrao.transaction(async (tx) => {
    const criada = await inserirUm(tx, pessoa, dadosPessoa, CAMPOS_DATA.pessoa);

    let alunoCriado = null;
    if (dadosAluno) {
      alunoCriado = await inserirUm(tx, aluno, { pessoaId: criada.id, ...dadosAluno }, CAMPOS_DATA.aluno);
      await inserirUm(tx, assinatura, { alunoId: alunoCriado.id, ...dadosAssinatura }, CAMPOS_DATA.assinatura);
    }

    const funcionarioCriado = dadosFuncionario
      ? await inserirUm(tx, funcionario, { pessoaId: criada.id, ...dadosFuncionario }, CAMPOS_DATA.funcionario)
      : null;

    return {
      ...criada,
      alunos: alunoCriado ? [alunoCriado] : [],
      funcionarios: funcionarioCriado ? [funcionarioCriado] : [],
    };
  });

const updatePessoa = (id, data, exec = dbPadrao) => atualizarUm(exec, pessoa, id, data, CAMPOS_DATA.pessoa);

const findAlunoAtivo = async (pessoaId, exec = dbPadrao) =>
  primeiro(
    await exec
      .select({ id: aluno.id })
      .from(aluno)
      .where(and(eq(aluno.pessoaId, pessoaId), isNull(aluno.deletedAt)))
      .limit(1),
  );

const createAlunoCompleto = async (pessoaId, dadosAluno, dadosAssinatura, exec = dbPadrao) => {
  const criado = await inserirUm(exec, aluno, { pessoaId, ...dadosAluno }, CAMPOS_DATA.aluno);
  await inserirUm(exec, assinatura, { alunoId: criado.id, ...dadosAssinatura }, CAMPOS_DATA.assinatura);
  return criado;
};

const updateAluno = (id, data, exec = dbPadrao) => atualizarUm(exec, aluno, id, data, CAMPOS_DATA.aluno);

const softDeleteAluno = async (id, agora, exec = dbPadrao) => {
  await exec
    .update(assinatura)
    .set({ deletedAt: agora })
    .where(and(eq(assinatura.alunoId, id), isNull(assinatura.deletedAt)));
  await atualizarUm(exec, aluno, id, { deletedAt: agora });
};

const findAssinaturaMaisRecente = async (alunoId, exec = dbPadrao) =>
  doBanco(
    primeiro(
      await exec
        .select()
        .from(assinatura)
        .where(and(eq(assinatura.alunoId, alunoId), isNull(assinatura.deletedAt)))
        .orderBy(dataAssinaturaDesc, asc(assinatura.id))
        .limit(1),
    ),
    CAMPOS_DATA.assinatura,
  );

const updateAssinatura = (id, data, exec = dbPadrao) =>
  atualizarUm(exec, assinatura, id, data, CAMPOS_DATA.assinatura);

const findFuncionarioAtivo = async (pessoaId, exec = dbPadrao) =>
  primeiro(
    await exec
      .select({ id: funcionario.id })
      .from(funcionario)
      .where(and(eq(funcionario.pessoaId, pessoaId), isNull(funcionario.deletedAt)))
      .limit(1),
  );

const createFuncionario = (pessoaId, data, exec = dbPadrao) =>
  inserirUm(exec, funcionario, { pessoaId, ...data }, CAMPOS_DATA.funcionario);

const updateFuncionario = (id, data, exec = dbPadrao) =>
  atualizarUm(exec, funcionario, id, data, CAMPOS_DATA.funcionario);

const softDeleteFuncionario = (id, agora, exec = dbPadrao) =>
  atualizarUm(exec, funcionario, id, { deletedAt: agora, status: "Inativo" });

/** Exclusão lógica da pessoa e de tudo que depende dela (evita alunos/funcionários "órfãos"). */
const softDeleteCompleto = async (id, agora, exec) => {
  await atualizarUm(exec, pessoa, id, { deletedAt: agora });
  const alunos = await exec
    .select({ id: aluno.id })
    .from(aluno)
    .where(and(eq(aluno.pessoaId, id), isNull(aluno.deletedAt)));
  for (const a of alunos) {
    await softDeleteAluno(a.id, agora, exec);
  }
  await exec
    .update(funcionario)
    .set({ deletedAt: agora, status: "Inativo" })
    .where(and(eq(funcionario.pessoaId, id), isNull(funcionario.deletedAt)));
};

/* ------------------------- consultas auxiliares ------------------------- */

// Aluno cuja pessoa não foi excluída (inner join = a relação precisa existir).
const alunosDePessoasAtivas = (...condicoes) =>
  dbPadrao
    .select({ total: count() })
    .from(aluno)
    .innerJoin(pessoa, eq(pessoa.id, aluno.pessoaId))
    .where(and(isNull(aluno.deletedAt), isNull(pessoa.deletedAt), ...condicoes));

const total = async (consulta) => Number((await consulta)[0]?.total ?? 0);

const countAlunos = () => total(alunosDePessoasAtivas());

const countAlunosAtivos = () => total(alunosDePessoasAtivas(sql`lower(${aluno.status}) = 'ativo'`));

const countNovosAlunos = (inicio, fim) =>
  total(alunosDePessoasAtivas(sql`${aluno.dataMatricula} >= ${sqlData(inicio)}`, sql`${aluno.dataMatricula} < ${sqlData(fim)}`));

const countCancelamentos = (inicio, fim) =>
  total(
    dbPadrao
      .select({ total: count() })
      .from(assinatura)
      .where(
        and(
          isNull(assinatura.deletedAt),
          eq(assinatura.statusAssinatura, "Cancelado"),
          sql`${assinatura.dataFim} >= ${sqlData(inicio)}`,
          sql`${assinatura.dataFim} < ${sqlData(fim)}`,
        ),
      ),
  );

const resumoDashboard = async (inicioAtual, inicioProximo, inicioAnterior) => {
  const atual = sqlData(inicioAtual);
  const proximo = sqlData(inicioProximo);
  const anterior = sqlData(inicioAnterior);

  const resultado = await dbPadrao.execute(sql`
    SELECT
      COUNT(*) FILTER (
        WHERE LOWER(a.status) = 'ativo'
      )::int AS "alunosAtivos",
      COUNT(*) FILTER (
        WHERE a.data_matricula >= ${atual}
          AND a.data_matricula < ${proximo}
      )::int AS "novosMes",
      COUNT(*) FILTER (
        WHERE a.data_matricula >= ${anterior}
          AND a.data_matricula < ${atual}
      )::int AS "novosMesAnterior",
      (
        SELECT COUNT(*)::int
        FROM assinatura s
        WHERE s.deleted_at IS NULL
          AND LOWER(s.status_assinatura) = 'cancelado'
          AND s.data_fim >= ${atual}
          AND s.data_fim < ${proximo}
      ) AS cancelamentos
    FROM aluno a
    INNER JOIN pessoa p ON p.id = a.pessoa_id
    WHERE a.deleted_at IS NULL
      AND p.deleted_at IS NULL
  `);
  return resultado.rows;
};

const listPlanos = () => dbPadrao.select().from(plano).where(isNull(plano.deletedAt));

const listCargos = () =>
  dbPadrao
    .select({ id: cargo.id, nomeCargo: cargo.nomeCargo, salarioBase: cargo.salarioBase })
    .from(cargo)
    .where(isNull(cargo.deletedAt));

module.exports = {
  transaction,
  findAll,
  findById,
  findAtivaBasica,
  createCompleta,
  updatePessoa,
  findAlunoAtivo,
  createAlunoCompleto,
  updateAluno,
  softDeleteAluno,
  findAssinaturaMaisRecente,
  updateAssinatura,
  findFuncionarioAtivo,
  createFuncionario,
  updateFuncionario,
  softDeleteFuncionario,
  softDeleteCompleto,
  countAlunos,
  countAlunosAtivos,
  countNovosAlunos,
  countCancelamentos,
  resumoDashboard,
  listPlanos,
  listCargos,
};
