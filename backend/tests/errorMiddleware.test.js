require("./helpers/setup");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DrizzleQueryError } = require("drizzle-orm/errors");
const { errorHandler, notFound } = require("../src/middlewares/errorMiddleware");
const AppError = require("../src/utils/AppError");

function responder(err) {
  const resposta = { status: null, corpo: null };
  const res = { status(c) { resposta.status = c; return this; }, json(b) { resposta.corpo = b; return this; } };
  const silencio = console.error;
  console.error = () => {};
  try { errorHandler(err, {}, res, () => {}); } finally { console.error = silencio; }
  return resposta;
}

// Erro como o pg o produz, embrulhado como o Drizzle faz.
const embrulhado = (campos) =>
  new DrizzleQueryError('insert into "pessoa" (...)', ["Ana", "111.111.111-11", "$2a$10$HASHSECRETO"], Object.assign(new Error("erro pg"), campos));

test("AppError mantém status, mensagem e campos extras", () => {
  const r = responder(new AppError(400, "Campos obrigatórios faltando", { campos: ["nome"] }));
  assert.deepEqual(r, { status: 400, corpo: { erro: "Campos obrigatórios faltando", campos: ["nome"] } });
});

test("CPF duplicado (23505) -> 409 com mensagem do CPF", () => {
  const r = responder(embrulhado({ code: "23505", constraint: "pessoa_cpf_key", detail: "Key (cpf)=(1) already exists." }));
  assert.equal(r.status, 409);
  assert.equal(r.corpo.erro, "Já existe uma pessoa cadastrada com este CPF.");
});

test("e-mail duplicado (23505) -> 409 com mensagem do e-mail", () => {
  const r = responder(embrulhado({ code: "23505", constraint: "pessoa_email_key" }));
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /e-mail/);
});

test("outras violações viram 400 com mensagem amigável", () => {
  assert.equal(responder(embrulhado({ code: "23503" })).status, 400);
  assert.match(responder(embrulhado({ code: "22001" })).corpo.erro, /tamanho/);
  assert.match(responder(embrulhado({ code: "22P02" })).corpo.erro, /inválido/);
  assert.equal(responder(embrulhado({ code: "23502" })).status, 400);
});

test("erro desconhecido -> 500 SEM vazar a query nem os parâmetros (hash de senha, CPF)", () => {
  const r = responder(embrulhado({ code: "XX000", message: "falha interna do pg" }));
  assert.equal(r.status, 500);
  const texto = JSON.stringify(r.corpo);
  assert.doesNotMatch(texto, /HASHSECRETO|111\.111|insert into/);
});

test("erro de conexão do Node (ECONNREFUSED) não é confundido com erro SQLSTATE", () => {
  const r = responder(new DrizzleQueryError("select 1", [], Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
  assert.equal(r.status, 500);
});

test("JSON inválido -> 400 e rota inexistente -> 404", () => {
  assert.equal(responder(Object.assign(new Error("x"), { type: "entity.parse.failed" })).status, 400);
  const res = { status(c) { this.c = c; return this; }, json() { return this; } };
  notFound({}, res);
  assert.equal(res.c, 404);
});
