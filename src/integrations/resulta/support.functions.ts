import { createServerFn } from "@tanstack/react-start";
import { requireAuthenticatedUser } from "@/lib/auth-middleware";

export const supportTicketTypes = ["problem", "question", "improvement"] as const;
export type SupportTicketType = (typeof supportTicketTypes)[number];

type SupportTicketInput = {
  type: SupportTicketType;
  subject: string;
  description: string;
  projectId?: string;
  projectName?: string;
  sourceTab?: string;
  sourceUrl?: string;
  idempotencyKey: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateSupportTicket(data: SupportTicketInput): SupportTicketInput {
  if (!supportTicketTypes.includes(data.type)) throw new Error("Tipo de chamado inválido.");

  const subject = data.subject.trim();
  const description = data.description.trim();
  if (subject.length < 3 || subject.length > 200) {
    throw new Error("O assunto deve ter entre 3 e 200 caracteres.");
  }
  if (description.length < 3 || description.length > 10_000) {
    throw new Error("A descrição deve ter entre 3 e 10.000 caracteres.");
  }
  if (!uuidPattern.test(data.idempotencyKey)) throw new Error("Chave do chamado inválida.");

  let sourceUrl: string | undefined;
  if (data.sourceUrl) {
    try {
      const parsedUrl = new URL(data.sourceUrl);
      if (
        !(["http:", "https:"] as string[]).includes(parsedUrl.protocol) ||
        parsedUrl.username ||
        parsedUrl.password
      ) {
        throw new Error();
      }
      sourceUrl = parsedUrl.toString().slice(0, 2_048);
    } catch {
      throw new Error("URL de origem inválida.");
    }
  }

  return {
    type: data.type,
    subject,
    description,
    ...(optionalField(data.projectId, 160) ? { projectId: data.projectId!.trim() } : {}),
    ...(optionalField(data.projectName, 200) ? { projectName: data.projectName!.trim() } : {}),
    ...(optionalField(data.sourceTab, 160) ? { sourceTab: data.sourceTab!.trim() } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    idempotencyKey: data.idempotencyKey,
  };
}

function optionalField(value: string | undefined, maxLength: number) {
  if (value === undefined) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new Error("Contexto do chamado inválido.");
  return true;
}

export const createSupportTicket = createServerFn({ method: "POST" })
  .middleware([requireAuthenticatedUser])
  .validator(validateSupportTicket)
  .handler(async ({ context, data }) => {
    const { createResultaSupportClient } = await import("./support-client.server");
    const client = createResultaSupportClient();
    const user = context.user;

    const result = await client.createTicket(
      {
        requesterName: user.nome,
        requesterEmail: user.email,
        subject: data.subject,
        description: data.description,
        type: data.type,
        ...(data.projectId ? { projectId: data.projectId } : {}),
        ...(data.projectName ? { projectName: data.projectName } : {}),
        ...(data.sourceTab ? { sourceTab: data.sourceTab } : {}),
        ...(data.sourceUrl ? { sourceUrl: data.sourceUrl } : {}),
      },
      data.idempotencyKey,
    );

    return result;
  });
