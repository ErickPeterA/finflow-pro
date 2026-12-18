import { createFileRoute } from "@tanstack/react-router";
import {
  forwardSupportUpload,
  readSupportUpload,
  SupportUploadRequestError,
} from "@/integrations/resulta/support-upload.server";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/api/support/tickets_/$ticketId/attachment")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const { currentUser } = await import("@/lib/auth.server");
        if (!(await currentUser())) return Response.json({ error: "unauthorized" }, { status: 401 });

        const requestUrl = new URL(request.url);
        const origin = request.headers.get("origin");
        if (origin && origin !== requestUrl.origin) {
          return Response.json({ error: "forbidden" }, { status: 403 });
        }
        if (!uuidPattern.test(params.ticketId)) {
          return Response.json({ error: "not_found" }, { status: 404 });
        }

        try {
          const file = await readSupportUpload(request);
          const result = await forwardSupportUpload(params.ticketId, file);
          return Response.json(result, { status: result.status });
        } catch (error) {
          if (error instanceof SupportUploadRequestError) {
            return Response.json({ error: error.code }, { status: error.status });
          }
          return Response.json({ error: "attachment_upload_failed" }, { status: 502 });
        }
      },
    },
  },
});
