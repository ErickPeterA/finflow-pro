export type ResultaSupportTicket = {
  requesterName: string;
  requesterEmail: string;
  subject: string;
  description: string;
  type: "problem" | "question" | "improvement";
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

      return { ok: true as const, status: response.status };
    } catch (error) {
      if (error instanceof ResultaSupportError) throw error;
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new ResultaSupportError("O serviço de suporte demorou para responder.");
      }
      throw new ResultaSupportError("Não foi possível acessar o serviço de suporte.");
    }
  }
}

export function createResultaSupportClient() {
  return new ResultaSupportClient({
    url: process.env["RESULTA_SUPPORT_API_URL"] ?? "",
    token: process.env["RESULTA_SUPPORT_API_TOKEN"] ?? "",
  });
}
