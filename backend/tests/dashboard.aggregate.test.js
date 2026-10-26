const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

function carregar(responder) {
  const banco = criarBancoFalso(responder);
  stubBanco(banco);
  return { banco, repository: freshRequire("modules/dashboard/dashboard.repository.js") };
}

test("agrega os indicadores de assinaturas em uma consulta", async () => {
  const { banco, repository } = carregar(() => [{ total: 10, ativas: 7, inadimplentes: 2, vencendoHoje: 1 }]);
  const hoje = new Date("2026-10-21T00:00:00.000Z");

  const [resumo] = await repository.resumoAssinaturas(hoje);

  assert.deepEqual(resumo, { total: 10, ativas: 7, inadimplentes: 2, vencendoHoje: 1 });
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /COUNT\(\*\) FILTER/);
  assert.match(consulta.sql, /data_fim = \$1::date/);
  assert.deepEqual(consulta.values, ["2026-10-21"]);
  assert.equal(banco.consultas().length, 1);
});

test("agrega receitas e despesas do mês em uma consulta", async () => {
  const { banco, repository } = carregar(() => [{ receita: "1500.00", receitaAnterior: "1000.00", despesa: "400.00" }]);
  const atual = new Date("2026-10-01T03:00:00.000Z");
  const proximo = new Date("2026-11-01T03:00:00.000Z");
  const anterior = new Date("2026-09-01T03:00:00.000Z");

  const [resumo] = await repository.resumoFinanceiro(atual, proximo, anterior);

  assert.equal(resumo.receita, "1500.00");
  assert.equal(resumo.receitaAnterior, "1000.00");
  assert.equal(resumo.despesa, "400.00");
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /SUM\(valor\) FILTER/);
  const [a, p, an] = [atual, proximo, anterior].map((d) => d.toISOString());
  assert.deepEqual(consulta.values, [a, p, an, a, a, p, an, p]);
  assert.equal(banco.consultas().length, 1);
});
