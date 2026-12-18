import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Headset, LoaderCircle, RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  createSupportTicket,
  type SupportTicketType,
} from "@/integrations/resulta/support.functions";

const initialType: SupportTicketType = "question";

export function SupportWidget() {
  const sendTicket = useServerFn(createSupportTicket);
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<SupportTicketType>(initialType);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const idempotencyKey = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function resetForm() {
    setType(initialType);
    setSubject("");
    setDescription("");
    idempotencyKey.current = null;
    setSending(false);
    setSent(false);
    setError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (sending) return;
    setOpen(nextOpen);
    if (!nextOpen && sent) resetForm();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = idempotencyKey.current ?? crypto.randomUUID();
    idempotencyKey.current = key;

    setSending(true);
    setError(null);
    try {
      await sendTicket({
        data: {
          type,
          subject,
          description,
          sourceUrl: window.location.href,
          idempotencyKey: key,
        },
      });
      setSent(true);
    } catch {
      setError("Não foi possível enviar o chamado. Confira sua conexão e tente novamente.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <Button
        type="button"
        size="icon"
        aria-label="Abrir suporte técnico"
        title="Suporte técnico"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 h-12 w-12 rounded-full border border-white/20 bg-primary shadow-panel hover:bg-primary/90"
      >
        <Headset className="h-5 w-5" />
      </Button>

      <DialogContent className="sm:max-w-md">
        {sent ? (
          <div className="flex flex-col items-center py-5 text-center">
            <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-positive-soft text-positive">
              <CheckCircle2 className="h-7 w-7" />
            </span>
            <DialogTitle>Chamado enviado</DialogTitle>
            <DialogDescription className="mt-2">
              Sua solicitação foi registrada no suporte do Resulta.
            </DialogDescription>
            <Button type="button" className="mt-6" onClick={() => handleOpenChange(false)}>
              Fechar
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Suporte técnico</DialogTitle>
              <DialogDescription>
                Conte o que aconteceu. Seu usuário e esta página serão identificados
                automaticamente.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <Label htmlFor="support-type">Tipo</Label>
              <Select
                value={type}
                onValueChange={(value) => setType(value as SupportTicketType)}
                disabled={sending}
              >
                <SelectTrigger id="support-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="problem">Problema</SelectItem>
                  <SelectItem value="question">Dúvida</SelectItem>
                  <SelectItem value="improvement">Melhoria</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="support-subject">Assunto</Label>
              <Input
                id="support-subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Resuma sua solicitação"
                minLength={3}
                maxLength={160}
                disabled={sending}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="support-description">Descrição</Label>
              <Textarea
                id="support-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Explique o que aconteceu e o que você esperava ver."
                className="min-h-32 resize-y"
                minLength={10}
                maxLength={5_000}
                disabled={sending}
                required
              />
              <p className="text-right text-xs text-muted-foreground">{description.length}/5.000</p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/20 bg-negative-soft px-3 py-2 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={sending}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={sending}>
                {sending ? (
                  <>
                    <LoaderCircle className="animate-spin" /> Enviando...
                  </>
                ) : error ? (
                  <>
                    <RotateCcw /> Tentar novamente
                  </>
                ) : (
                  <>
                    <Send /> Enviar chamado
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
