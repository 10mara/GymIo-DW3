const { and, eq, isNull, lte, lt, gte, or, desc, count, sql } = require("drizzle-orm");
const { db, schema } = require("../../../db");
const {
  CAMPOS_DATA, doBanco, dataParaBanco, igualSemCaixa, sqlData, sqlInstante,
} = require("../../utils/dbHelpers");

const { assinatura, aluno, pessoa, plano, movimentacaoFinanceira } = schema;

/**
 * Consultas AGREGADAS e somente leitura do Dashboard.
 * O Dashboard não é dono desses dados: o que já tem módulo próprio (alunos -> pessoas, acessos -> acesso)
 * é consumido pelo service desse módulo. Aqui ficam apenas os agregados de assinatura e financeiro.
 *
 * TODO(integração): trocar por chamadas ao service de Matrículas (Marjory) e de Financeiro (Samara)
 * quando esses módulos forem entregues, removendo estas consultas.
 */

// Mesmos tipos que o módulo Financeiro usa para separar receita e despesa (sempre em minúsculas).
const TIPOS_RECEITA = ["receber", "entrada"];
const TIPOS_DESPESA = ["pagar", "saida", "saída"];

const tipoEm = (tipos) =>
  sql`lower(${movimentacaoFinanceira.tipoMovimentacao}) in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})`;

const contar = async (consulta) => Number((await consulta)[0]?.total ?? 0);

const countInadimplentes = () =>
  contar(
    db
      .select({ total: count() })
      .from(assinatura)
      .where(and(isNull(assinatura.deletedAt), igualSemCaixa(assinatura.statusAssinatura, "inadimplente"))),
  );

/** Assinaturas que terminam na data informada, exceto as já canceladas (cancelar grava dataFim = hoje). */
const countVencendoEm = (data) =>
  contar(
    db
      .select({ total: count() })
      .from(assinatura)
      .where(
        and(
          isNull(assinatura.deletedAt),
          eq(assinatura.dataFim, dataParaBanco(data)),
          or(isNull(assinatura.statusAssinatura), sql`lower(${assinatura.statusAssinatura}) <> 'cancelado'`),
        ),
      ),
  );

const countAssinaturas = () =>
  contar(db.select({ total: count() }).from(assinatura).where(isNull(assinatura.deletedAt)));

const countAssinaturasAtivas = () =>
  contar(
    db
      .select({ total: count() })
      .from(assinatura)
      .where(and(isNull(assinatura.deletedAt), igualSemCaixa(assinatura.statusAssinatura, "ativo"))),
  );

/** [{ id, dataAssinatura: Date, aluno: { pessoa: { nome } } | null, plano: { nomePlano } | null }] */
const findUltimasMatriculas = async (take = 5, ate) => {
  const linhas = await db
    .select({
      id: assinatura.id,
      dataAssinatura: assinatura.dataAssinatura,
      alunoId: aluno.id,
      nome: pessoa.nome,
      nomePlano: plano.nomePlano,
    })
    .from(assinatura)
    .leftJoin(aluno, eq(aluno.id, assinatura.alunoId))
    .leftJoin(pessoa, eq(pessoa.id, aluno.pessoaId))
    .leftJoin(plano, eq(plano.id, assinatura.planoId))
    .where(and(isNull(assinatura.deletedAt), ate ? lte(assinatura.dataAssinatura, dataParaBanco(ate)) : undefined))
    .orderBy(sql`${assinatura.dataAssinatura} desc nulls last`, desc(assinatura.id))
    .limit(take);

  return linhas.map((l) => ({
    ...doBanco({ id: l.id, dataAssinatura: l.dataAssinatura }, CAMPOS_DATA.assinatura),
    aluno: l.alunoId ? { pessoa: l.nome != null ? { nome: l.nome } : null } : null,
    plano: l.nomePlano != null ? { nomePlano: l.nomePlano } : null,
  }));
};

/** Soma de movimentações do tipo informado no intervalo [desde, ate). Retorna número. */
const somarMovimentacoes = async (tipos, desde, ate) => {
  const [linha] = await db
    .select({ soma: sql`coalesce(sum(${movimentacaoFinanceira.valor}), 0)` })
    .from(movimentacaoFinanceira)
    .where(
      and(
        isNull(movimentacaoFinanceira.deletedAt),
        gte(movimentacaoFinanceira.dataMovimentacao, desde),
        lt(movimentacaoFinanceira.dataMovimentacao, ate),
        tipoEm(tipos),
      ),
    );
  return Number(linha?.soma || 0);
};

const somarReceitas = (desde, ate) => somarMovimentacoes(TIPOS_RECEITA, desde, ate);
const somarDespesas = (desde, ate) => somarMovimentacoes(TIPOS_DESPESA, desde, ate);

const resumoFinanceiro = async (inicioAtual, inicioProximo, inicioAnterior) => {
  const atual = sqlInstante(inicioAtual);
  const proximo = sqlInstante(inicioProximo);
  const anterior = sqlInstante(inicioAnterior);

  const resultado = await db.execute(sql`
    SELECT
      COALESCE(SUM(valor) FILTER (
        WHERE data_movimentacao >= ${atual}
          AND data_movimentacao < ${proximo}
          AND LOWER(tipo_movimentacao) IN ('receber', 'entrada')
      ), 0) AS receita,
      COALESCE(SUM(valor) FILTER (
        WHERE data_movimentacao >= ${anterior}
          AND data_movimentacao < ${atual}
          AND LOWER(tipo_movimentacao) IN ('receber', 'entrada')
      ), 0) AS "receitaAnterior",
      COALESCE(SUM(valor) FILTER (
        WHERE data_movimentacao >= ${atual}
          AND data_movimentacao < ${proximo}
          AND LOWER(tipo_movimentacao) IN ('pagar', 'saida', 'saída')
      ), 0) AS despesa
    FROM movimentacao_financeira
    WHERE deleted_at IS NULL
      AND data_movimentacao >= ${anterior}
      AND data_movimentacao < ${proximo}
  `);
  return resultado.rows;
};

const resumoAssinaturas = async (hoje) => {
  const resultado = await db.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
      COUNT(*) FILTER (
        WHERE deleted_at IS NULL
          AND LOWER(status_assinatura) = 'ativo'
      )::int AS ativas,
      COUNT(*) FILTER (
        WHERE deleted_at IS NULL
          AND LOWER(status_assinatura) = 'inadimplente'
      )::int AS inadimplentes,
      COUNT(*) FILTER (
        WHERE deleted_at IS NULL
          AND data_fim = ${sqlData(hoje)}
          AND (status_assinatura IS NULL OR LOWER(status_assinatura) <> 'cancelado')
      )::int AS "vencendoHoje"
    FROM assinatura
  `);
  return resultado.rows;
};

module.exports = {
  countInadimplentes,
  countVencendoEm,
  countAssinaturas,
  countAssinaturasAtivas,
  findUltimasMatriculas,
  somarReceitas,
  somarDespesas,
  resumoFinanceiro,
  resumoAssinaturas,
};
