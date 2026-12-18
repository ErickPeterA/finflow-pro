export type ResultaSupportTicket = {
  requesterName: string;
  requesterEmail: string;
  subject: string;
  description: string;
  type: "problem" | "question" | "improvement";
  projectId?: string;
  projectName?: string;
  sourceTab?: string;
  sourceUrl?: string;
  priority?: string;
};

type SupportClientOptions = {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class ResultaSupportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResultaSupportError";
  }
}

export class ResultaSupportClient {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor({ url, token, fetchImpl = fetch, timeoutMs = 15_000 }: SupportClientOptions) {
    if (!url.trim() || !token.trim()) {
      throw new ResultaSupportError("A integração de suporte não está configurada.");
    }

    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async createTicket(ticket: ResultaSupportTicket, idempotencyKey: string) {
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(ticket),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.status !== 200 && response.status !== 201) {
        throw new ResultaSupportError(
          `O serviço de suporte recusou o chamado (status ${response.status}).`,
        );
      }

      const payload = (await response.json().catch(() => null)) as {
        id?: unknown;
        replayed?: unknown;
      } | null;
      if (!payload || typeof payload.id !== "string" || !uuidPattern.test(payload.id)) {
        throw new ResultaSupportError("O serviço de suporte retornou uma resposta inválida.");
      }

      return {
        ok: true as const,
        status: response.status,
        ticketId: payload.id,
        replayed: payload.replayed === true,
      };
    } catch (error) {
      if (error instanceof ResultaSupportError) throw error;
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new ResultaSupportError("O serviço de suporte demorou para responder.");
      }
      throw new ResultaSupportError("Não foi possível acessar o serviço de suporte.");
    }
  }

  async uploadAttachment(ticketId: string, file: Blob, fileName: string) {
    if (!uuidPattern.test(ticketId)) throw new ResultaSupportError("Chamado inválido.");

    const form = new FormData();
    form.append("file", file, fileName);

    try {
      const response = await this.fetchImpl(
        `${this.url.replace(/\/$/, "")}/${encodeURIComponent(ticketId)}/attachment`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.token}` },
          body: form,
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );

      if (response.status !== 200 && response.status !== 201) {
        throw new ResultaSupportError(
          `O serviço de suporte recusou o anexo (status ${response.status}).`,
        );
      }

      const payload = (await response.json().catch(() => null)) as {
        id?: unknown;
        replayed?: unknown;
      } | null;
      if (!payload || typeof payload.id !== "string" || !uuidPattern.test(payload.id)) {
        throw new ResultaSupportError("O serviço de suporte retornou uma resposta inválida.");
      }

      return {
        ok: true as const,
        status: response.status,
        attachmentId: payload.id,
        replayed: payload.replayed === true,
      };
    } catch (error) {
      if (error instanceof ResultaSupportError) throw error;
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new ResultaSupportError("O envio do anexo demorou para responder.");
      }
      throw new ResultaSupportError("Não foi possível enviar o anexo ao serviço de suporte.");
    }
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createResultaSupportClient() {
  return new ResultaSupportClient({
    url: process.env["RESULTA_SUPPORT_API_URL"] ?? "",
    token: process.env["RESULTA_SUPPORT_API_TOKEN"] ?? "",
  });
}
