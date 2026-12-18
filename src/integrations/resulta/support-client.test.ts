import assert from "node:assert/strict";
import test from "node:test";
import {
  ResultaSupportClient,
  ResultaSupportError,
  type ResultaSupportTicket,
} from "./support-client.server";

const ticket: ResultaSupportTicket = {
  requesterName: "Maria Silva",
  requesterEmail: "maria@example.com",
  subject: "Erro ao abrir relatório",
  description: "O relatório mensal não abre para esta empresa.",
  type: "problem",
  sourceUrl: "https://dre.example.com/relatorios",
};

test("envia o contrato esperado pelo Resulta somente pelo cliente de servidor", async () => {
  let captured: { input: RequestInfo | URL; init: RequestInit | undefined } | undefined;
  const client = new ResultaSupportClient({
    url: "http://crm-projetos-app:3000/api/internal/support/tickets",
    token: "token-secreto",
    fetchImpl: async (input, init) => {
      captured = { input, init };
      return new Response(null, { status: 201 });
    },
  });

  await client.createTicket(ticket, "064a8513-e392-43ba-8243-72c57fa3bff8");

  assert.equal(captured?.input, "http://crm-projetos-app:3000/api/internal/support/tickets");
  assert.equal(captured?.init?.method, "POST");
  const headers = new Headers(captured?.init?.headers);
  assert.equal(headers.get("Authorization"), "Bearer token-secreto");
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.equal(headers.get("Idempotency-Key"), "064a8513-e392-43ba-8243-72c57fa3bff8");
  assert.deepEqual(JSON.parse(String(captured?.init?.body)), ticket);
});

for (const status of [200, 201]) {
  test(`considera status ${status} como sucesso`, async () => {
    const client = new ResultaSupportClient({
      url: "http://resulta.local/tickets",
      token: "segredo",
      fetchImpl: async () => new Response(null, { status }),
    });
    assert.deepEqual(await client.createTicket(ticket, crypto.randomUUID()), { ok: true, status });
  });
}

test("preserva a mesma chave de idempotência em uma nova tentativa", async () => {
  const keys: Array<string | null> = [];
  let attempts = 0;
  const client = new ResultaSupportClient({
    url: "http://resulta.local/tickets",
    token: "segredo",
    fetchImpl: async (_input, init) => {
      keys.push(new Headers(init?.headers).get("Idempotency-Key"));
      attempts++;
      return new Response(null, { status: attempts === 1 ? 503 : 200 });
    },
  });
  const key = crypto.randomUUID();

  await assert.rejects(() => client.createTicket(ticket, key), ResultaSupportError);
  await client.createTicket(ticket, key);

  assert.deepEqual(keys, [key, key]);
});

test("não inclui token nem resposta do Resulta no erro exposto", async () => {
  const client = new ResultaSupportClient({
    url: "http://resulta.local/tickets",
    token: "token-que-nao-pode-vazar",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: "detalhe interno sensível" }), { status: 500 }),
  });

  await assert.rejects(
    () => client.createTicket(ticket, crypto.randomUUID()),
    (error: unknown) =>
      error instanceof ResultaSupportError &&
      !error.message.includes("token-que-nao-pode-vazar") &&
      !error.message.includes("detalhe interno sensível"),
  );
});

test("falha de forma segura quando a integração não está configurada", () => {
  assert.throws(
    () => new ResultaSupportClient({ url: "", token: "" }),
    /integração de suporte não está configurada/,
  );
});
