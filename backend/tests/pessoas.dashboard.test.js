const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

test("agrega alunos ativos e matrículas mensais em uma consulta", async () => {
  const banco = criarBancoFalso(() => [{ alunosAtivos: 42, novosMes: 5, novosMesAnterior: 4, cancelamentos: 1 }]);
  stubBanco(banco);

  const service = freshRequire("modules/pessoas/pessoas.service.js");
  const resumo = await service.resumoDashboard();

  assert.deepEqual(resumo, { alunosAtivos: 42, novosMes: 5, cancelamentos: 1, crescimento: 25 });
  const [consulta] = banco.consultas();
  assert.equal(banco.consultas().length, 1);
  assert.match(consulta.sql, /INNER JOIN pessoa/);
  assert.match(consulta.sql, /COUNT\(\*\) FILTER/);
  assert.equal(consulta.values.length, 6);
  // Datas de coluna `date` vão como "AAAA-MM-DD" (sempre dia 1 do mês).
  consulta.values.forEach((v) => assert.match(v, /^\d{4}-\d{2}-01$/));
});
