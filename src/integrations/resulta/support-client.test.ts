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
  projectId: "empresa-123",
  projectName: "Projeto Exemplo",
  sourceTab: "Relatórios / Visão mensal",
  sourceUrl: "https://dre.example.com/relatorios",
};

const ticketId = "123e4567-e89b-42d3-a456-426614174000";
const attachmentId = "223e4567-e89b-42d3-a456-426614174000";

function apiResponse(status: number, id = ticketId, replayed = status === 200) {
  return new Response(JSON.stringify({ id, replayed }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("envia o contrato esperado pelo Resulta somente pelo cliente de servidor", async () => {
  let captured: { input: RequestInfo | URL; init: RequestInit | undefined } | undefined;
  const client = new ResultaSupportClient({
    url: "http://crm-projetos-app:3000/api/internal/support/tickets",
    token: "token-secreto",
    fetchImpl: async (input, init) => {
      captured = { input, init };
      return apiResponse(201);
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
      fetchImpl: async () => apiResponse(status),
    });
    assert.deepEqual(await client.createTicket(ticket, crypto.randomUUID()), {
      ok: true,
      status,
      ticketId,
      replayed: status === 200,
    });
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
      return attempts === 1 ? new Response(null, { status: 503 }) : apiResponse(200);
    },
  });
  const key = crypto.randomUUID();

  await assert.rejects(() => client.createTicket(ticket, key), ResultaSupportError);
  await client.createTicket(ticket, key);

  assert.deepEqual(keys, [key, key]);
});

test("envia o anexo ao endpoint do chamado como um único campo file", async () => {
  let capturedUrl = "";
  let capturedForm: FormData | undefined;
  const client = new ResultaSupportClient({
    url: "http://crm-projetos-app:3000/api/internal/support/tickets",
    token: "token-secreto",
    fetchImpl: async (input, init) => {
      capturedUrl = String(input);
      capturedForm = init?.body as FormData;
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer token-secreto");
      assert.equal(new Headers(init?.headers).has("Content-Type"), false);
      return apiResponse(201, attachmentId, false);
    },
  });

  const result = await client.uploadAttachment(
    ticketId,
    new Blob(["imagem"], { type: "image/png" }),
    "print.png",
  );

  assert.equal(
    capturedUrl,
    `http://crm-projetos-app:3000/api/internal/support/tickets/${ticketId}/attachment`,
  );
  assert.equal(capturedForm && [...capturedForm.keys()].join(","), "file");
  assert.equal((capturedForm?.get("file") as File).name, "print.png");
  assert.deepEqual(result, {
    ok: true,
    status: 201,
    attachmentId,
    replayed: false,
  });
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
