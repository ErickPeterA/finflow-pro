import { createServerFn } from "@tanstack/react-start";
import { requireAuthenticatedUser } from "@/lib/auth-middleware";

export const supportTicketTypes = ["problem", "question", "improvement"] as const;
export type SupportTicketType = (typeof supportTicketTypes)[number];

type SupportTicketInput = {
  type: SupportTicketType;
  subject: string;
  description: string;
  sourceUrl?: string;
  idempotencyKey: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateSupportTicket(data: SupportTicketInput): SupportTicketInput {
  if (!supportTicketTypes.includes(data.type)) throw new Error("Tipo de chamado inválido.");

  const subject = data.subject.trim();
  const description = data.description.trim();
  if (subject.length < 3 || subject.length > 160) {
    throw new Error("O assunto deve ter entre 3 e 160 caracteres.");
  }
  if (description.length < 10 || description.length > 5_000) {
    throw new Error("A descrição deve ter entre 10 e 5.000 caracteres.");
  }
  if (!uuidPattern.test(data.idempotencyKey)) throw new Error("Chave do chamado inválida.");

  let sourceUrl: string | undefined;
  if (data.sourceUrl) {
    try {
      const parsedUrl = new URL(data.sourceUrl);
      if (!(["http:", "https:"] as string[]).includes(parsedUrl.protocol)) throw new Error();
      sourceUrl = parsedUrl.toString().slice(0, 2_048);
    } catch {
      throw new Error("URL de origem inválida.");
    }
  }

  return {
    type: data.type,
    subject,
    description,
    ...(sourceUrl ? { sourceUrl } : {}),
    idempotencyKey: data.idempotencyKey,
  };
}

export const createSupportTicket = createServerFn({ method: "POST" })
  .middleware([requireAuthenticatedUser])
  .validator(validateSupportTicket)
  .handler(async ({ context, data }) => {
    const { createResultaSupportClient } = await import("./support-client.server");
    const client = createResultaSupportClient();
    const user = context.user;

    await client.createTicket(
      {
        requesterName: user.nome,
        requesterEmail: user.email,
        subject: data.subject,
        description: data.description,
        type: data.type,
        ...(data.sourceUrl ? { sourceUrl: data.sourceUrl } : {}),
      },
      data.idempotencyKey,
    );

    return { ok: true as const };
  });
