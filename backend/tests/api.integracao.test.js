/**
 * Sobe o app Express COMPLETO (rotas -> controllers -> services -> repositories -> Drizzle) e faz
 * requisições HTTP reais. Só o banco é falso: o SQL gerado é o que iria ao Postgres.
 */
const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

const bcrypt = require("bcryptjs");

const ANA = { id: "11111111-1111-4111-8111-111111111111", nome: "Ana", email: "ana@x.com", telefone: "9", cpf: "11111111111" };

// Estado do "banco" que os testes ajustam.
const estado = { senhaDaAna: "123456", funcionarioStatus: "Ativo", conflitoCpf: false };

const banco = criarBancoFalso((c) => {
  if (/^insert into "pessoa"/.test(c.sql) && estado.conflitoCpf) {
    throw Object.assign(new Error("duplicate key"), { code: "23505", constraint: "pessoa_cpf_key", detail: "Key (cpf)=(1) already exists." });
  }
  if (/^update "pessoa" set "password"/.test(c.sql)) return [linha(schema.pessoa, ANA)];
  if (/from "pessoa"/.test(c.sql) && /lower\("pessoa"\."email"\) = lower\(\$1\)/.test(c.sql)) {
    return c.values[0].toLowerCase() === ANA.email ? [linha(schema.pessoa, { ...ANA, password: estado.senhaDaAna })] : [];
  }
  if (/from "pessoa"/.test(c.sql) && /"pessoa"\."id" = \$1/.test(c.sql)) {
    return c.values[0] === ANA.id ? [linha(schema.pessoa, { ...ANA, password: estado.senhaDaAna })] : [];
  }
  if (/from "funcionario" left join "cargo"/.test(c.sql)) {
    return [[...linha(schema.funcionario, { id: "f1", pessoaId: ANA.id, cargoId: "c1", status: estado.funcionarioStatus, dataAdmissao: "2025-01-02" }), "c1", "Gerente", "1500", null]];
  }
  return [];
});
stubBanco(banco);

const { app } = freshRequire("server.js");
let servidor;
let base;

test.before(async () => {
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(() => new Promise((ok) => servidor.close(ok)));

const pedir = (caminho, opcoes = {}) =>
  fetch(base + caminho, { ...opcoes, headers: { "content-type": "application/json", ...(opcoes.headers || {}) } });
const cookieDe = (resposta) => resposta.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

test("o app carrega os módulos novos", async () => {
  const r = await pedir("/");
  assert.equal(r.status, 200);
  const nomes = require("node:fs").readdirSync(require("node:path").join(__dirname, "..", "src", "modules"));
  for (const n of ["auth", "pessoas", "funcionarios", "acesso", "dashboard"]) assert.ok(nomes.includes(n));
});

test("login com e-mail inexistente -> 401 genérico", async () => {
  const r = await pedir("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "nao@existe.com", senha: "x" }) });
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), { erro: "Email ou senha inválidos." });
});

test("login com senha antiga em texto puro: entra, devolve cookie httpOnly e converte a senha para bcrypt", async () => {
  estado.senhaDaAna = "123456";
  const r = await pedir("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "ANA@x.com", senha: "123456" }) });
  assert.equal(r.status, 200);

  const corpo = await r.json();
  assert.equal(corpo.user.nome, "Ana");
  assert.equal(corpo.user.cargo, "Gerente");
  assert.equal(corpo.user.status, "Ativo");
  assert.ok(!JSON.stringify(corpo).includes("password"));

  const setCookie = r.headers.getSetCookie()[0];
  assert.match(setCookie, /^token=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  const atualizacao = banco.consultas().find((c) => /^update "pessoa" set "password"/.test(c.sql));
  assert.ok(atualizacao, "deveria ter regravado a senha");
  assert.match(atualizacao.values[0], /^\$2[aby]\$/);
  assert.equal(await bcrypt.compare("123456", atualizacao.values[0]), true);
});

test("senha errada -> 401 e nada é regravado", async () => {
  estado.senhaDaAna = "123456";
  const antes = banco.consultas().length;
  const r = await pedir("/api/auth/login", { method: "POST", body: JSON.stringify({ email: ANA.email, senha: "errada" }) });
  assert.equal(r.status, 401);
  assert.ok(!banco.consultas().slice(antes).some((c) => /^update/.test(c.sql)));
});

test("sessão: /me com o cookie do login funciona; sem cookie -> 401; funcionário inativo perde o acesso", async () => {
  estado.senhaDaAna = await bcrypt.hash("segredo", 4);
  estado.funcionarioStatus = "Ativo";
  const login = await pedir("/api/auth/login", { method: "POST", body: JSON.stringify({ email: ANA.email, senha: "segredo" }) });
  assert.equal(login.status, 200);
  const cookie = cookieDe(login);

  const me = await pedir("/api/auth/me", { headers: { cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, ANA.email);

  assert.equal((await pedir("/api/auth/me")).status, 401);

  estado.funcionarioStatus = "Inativo";
  assert.equal((await pedir("/api/auth/me", { headers: { cookie } })).status, 401);
  estado.funcionarioStatus = "Ativo";
});

test("logout limpa o cookie", async () => {
  const r = await pedir("/api/auth/logout", { method: "POST" });
  assert.equal(r.status, 200);
  assert.match(r.headers.getSetCookie()[0], /^token=;/);
});

async function entrar() {
  estado.senhaDaAna = await bcrypt.hash("segredo", 4);
  estado.funcionarioStatus = "Ativo";
  const r = await pedir("/api/auth/login", { method: "POST", body: JSON.stringify({ email: ANA.email, senha: "segredo" }) });
  assert.equal(r.status, 200);
  return { cookie: cookieDe(r) };
}

test("pessoas e funcionários exigem login", async () => {
  assert.equal((await pedir("/api/funcionarios")).status, 401);
  assert.equal((await pedir("/api/pessoas")).status, 401);
  assert.equal((await pedir("/api/pessoas", { method: "POST", body: "{}" })).status, 401);
});

test("pessoas: valida o formato do id", async () => {
  const headers = await entrar();
  const r = await pedir("/api/pessoas/nao-e-uuid", { headers });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { erro: "ID inválido." });
});

test("pessoas: lista vazia -> [] e pessoa inexistente -> 404", async () => {
  const headers = await entrar();
  const lista = await pedir("/api/pessoas", { headers });
  assert.equal(lista.status, 200);
  assert.deepEqual(await lista.json(), []);
  const nao = await pedir("/api/pessoas/22222222-2222-4222-8222-222222222222", { headers });
  assert.equal(nao.status, 404);
});

test("pessoas: CPF duplicado vira 409 com mensagem clara (erro do Postgres atravessa o Drizzle)", async () => {
  const headers = await entrar();
  estado.conflitoCpf = true;
  const r = await pedir("/api/pessoas", {
    method: "POST",
    headers,
    body: JSON.stringify({ nome: "Beto", cpf: "222.222.222-22", telefone: "9", email: "beto@x.com", isFuncionario: true }),
  });
  estado.conflitoCpf = false;
  assert.equal(r.status, 409);
  assert.equal((await r.json()).erro, "Já existe uma pessoa cadastrada com este CPF.");
  assert.equal(banco.chamadas.at(-1).sql, "rollback"); // a transação é desfeita
});

test("pessoas: validação de campos obrigatórios continua no service (400)", async () => {
  const headers = await entrar();
  const r = await pedir("/api/pessoas", { method: "POST", headers, body: JSON.stringify({ nome: "Sem CPF" }) });
  assert.equal(r.status, 400);
});

test("rota inexistente -> 404 em JSON", async () => {
  const r = await pedir("/api/nao-existe");
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { erro: "Rota não encontrada." });
});
