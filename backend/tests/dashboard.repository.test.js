const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

function carregar(responder) {
  const banco = criarBancoFalso(responder);
  stubBanco(banco);
  return { banco, repository: freshRequire("modules/dashboard/dashboard.repository.js") };
}

test("atividades recentes não consultam matrículas com data futura", async () => {
  const { banco, repository } = carregar(() => []);
  const limite = new Date("2026-10-21T00:00:00.000Z");

  await repository.findUltimasMatriculas(5, limite);

  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /"assinatura"\."data_assinatura" <= \$1/);
  assert.match(consulta.sql, /"assinatura"\."deleted_at" is null/);
  assert.match(consulta.sql, /order by "assinatura"\."data_assinatura" desc nulls last, "assinatura"\."id" desc limit \$2/);
  // Coluna `date`: vai como "AAAA-MM-DD" (nunca como Date, que o pg converteria usando o fuso do servidor).
  assert.deepEqual(consulta.values, ["2026-10-21", 5]);
});

test("últimas matrículas devolvem data como Date e relações ausentes como null", async () => {
  const { repository } = carregar(() => [
    ["m1", "2026-10-20", "al1", "Ana Souza", "Plano Ouro"],
    ["m2", null, null, null, null],
  ]);

  const [primeira, segunda] = await repository.findUltimasMatriculas(5);

  assert.equal(primeira.dataAssinatura.toISOString(), "2026-10-20T00:00:00.000Z");
  assert.deepEqual(primeira.aluno, { pessoa: { nome: "Ana Souza" } });
  assert.deepEqual(primeira.plano, { nomePlano: "Plano Ouro" });
  assert.equal(segunda.dataAssinatura, null);
  assert.equal(segunda.aluno, null);
  assert.equal(segunda.plano, null);
});

test("soma de receitas filtra por tipo sem diferenciar caixa e devolve número", async () => {
  const { banco, repository } = carregar(() => [["1500.50"]]);

  const total = await repository.somarReceitas(new Date("2026-10-01T03:00:00.000Z"), new Date("2026-11-01T03:00:00.000Z"));

  assert.equal(total, 1500.5);
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /coalesce\(sum\("valor"\), 0\)/);
  assert.match(consulta.sql, /lower\("movimentacao_financeira"\."tipo_movimentacao"\) in \(\$3, \$4\)/);
  assert.deepEqual(consulta.values, ["2026-10-01T03:00:00.000Z", "2026-11-01T03:00:00.000Z", "receber", "entrada"]);
});

test("contagens devolvem número e vencendo-em ignora canceladas", async () => {
  const { banco, repository } = carregar(() => [["3"]]);

  assert.equal(await repository.countInadimplentes(), 3);
  assert.equal(await repository.countVencendoEm(new Date("2026-10-21T00:00:00.000Z")), 3);

  const [, vencendo] = banco.consultas();
  assert.match(vencendo.sql, /"assinatura"\."data_fim" = \$1/);
  assert.match(vencendo.sql, /"status_assinatura" is null or lower\("assinatura"\."status_assinatura"\) <> 'cancelado'/);
  assert.deepEqual(vencendo.values, ["2026-10-21"]);
});
