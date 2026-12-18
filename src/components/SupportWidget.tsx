import { useEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  LoaderCircle,
  MessageCircleQuestion,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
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
import { useApp } from "@/lib/app-context";
import { useEmpresaAtual } from "@/lib/data";
import {
  createSupportTicket,
  type SupportTicketType,
} from "@/integrations/resulta/support.functions";

const initialType: SupportTicketType = "question";
const imageLimit = 5 * 1024 * 1024;
const supportedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

const pageLabels: Record<string, string> = {
  "/projetos": "Projetos",
  "/home": "Home",
  "/importacao": "Importação Nibo",
  "/dre": "DRE Gerencial",
  "/receitas": "Receitas",
  "/custos": "Custos",
  "/despesas": "Despesas",
  "/analises": "Análises",
  "/ponto-equilibrio": "Ponto de equilíbrio",
  "/fluxo-caixa": "Fluxo de caixa",
  "/auditoria-financeira": "Auditoria financeira",
  "/solicitacoes-pagamento": "Solicitações de pagamento",
  "/plano-acao": "Plano de ação",
  "/relatorios": "Relatórios",
  "/log": "Log de atividades",
  "/gerenciamento": "Gerenciamento",
  "/configuracao": "Configuração",
};

const queryTabLabels: Record<string, string> = {
  "criar-login": "Criar login",
  "gerenciar-usuarios": "Gerenciar usuários",
  "atrelar-usuarios": "Atrelar usuários",
};

type UploadStatus = "none" | "uploading" | "success" | "failed";

export function SupportWidget() {
  const sendTicket = useServerFn(createSupportTicket);
  const { empresaId } = useApp();
  const { data: empresaAtual, isLoading: loadingEmpresa } = useEmpresaAtual(empresaId);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search = useRouterState({ select: (state) => state.location.search });
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<SupportTicketType>(initialType);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [sourceTab, setSourceTab] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const idempotencyKey = useRef<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>("none");
  const [error, setError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  function resetForm() {
    setType(initialType);
    setSubject("");
    setDescription("");
    setSourceTab("");
    setSourceUrl("");
    setImageFile(null);
    if (fileInput.current) fileInput.current.value = "";
    idempotencyKey.current = null;
    setTicketId(null);
    setSending(false);
    setSent(false);
    setUploadStatus("none");
    setError(null);
    setImageError(null);
  }

  function capturePageContext() {
    const page = pageLabels[pathname] ?? pathname;
    const queryTab = String((search as { aba?: unknown }).aba ?? "");
    const activeTab = [...document.querySelectorAll<HTMLElement>('[role="tab"][data-state="active"]')]
      .map((element) => element.textContent?.trim() ?? "")
      .filter(Boolean)
      .at(-1);
    const detail = activeTab || queryTabLabels[queryTab] || queryTab;
    setSourceTab((detail && detail !== page ? `${page} / ${detail}` : page).slice(0, 160));
    setSourceUrl(window.location.href);
  }

  function openSupport() {
    capturePageContext();
    setOpen(true);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (sending) return;
    setOpen(nextOpen);
    if (!nextOpen && sent) resetForm();
  }

  function selectImage(file: File | undefined) {
    setImageError(null);
    if (!file) return;
    if (!supportedImageTypes.has(file.type)) {
      setImageError("Use uma imagem PNG, JPG ou WebP.");
      return;
    }
    if (!file.size || file.size > imageLimit) {
      setImageError("A imagem deve ter no máximo 5 MB.");
      return;
    }
    setImageFile(file);
    setUploadStatus("none");
  }

  function removeImage() {
    setImageFile(null);
    setImageError(null);
    setUploadStatus("none");
    if (fileInput.current) fileInput.current.value = "";
  }

  function handlePaste(event: React.ClipboardEvent<HTMLFormElement>) {
    const image = [...event.clipboardData.files].find((file) => file.type.startsWith("image/"));
    if (!image) return;
    event.preventDefault();
    selectImage(image);
  }

  async function uploadImage(createdTicketId: string, file: File) {
    const form = new FormData();
    form.append("file", file, file.name || "print");
    const response = await fetch(
      `/api/support/tickets/${encodeURIComponent(createdTicketId)}/attachment`,
      { method: "POST", body: form },
    );
    if (response.status !== 200 && response.status !== 201) throw new Error("UPLOAD_FAILED");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = idempotencyKey.current ?? crypto.randomUUID();
    idempotencyKey.current = key;

    setSending(true);
    setError(null);
    try {
      const result = await sendTicket({
        data: {
          type,
          subject,
          description,
          ...(empresaId ? { projectId: empresaId } : {}),
          ...(empresaAtual?.nome ? { projectName: empresaAtual.nome } : {}),
          ...(sourceTab ? { sourceTab } : {}),
          ...(sourceUrl ? { sourceUrl } : {}),
          idempotencyKey: key,
        },
      });
      setTicketId(result.ticketId);

      if (imageFile) {
        setUploadStatus("uploading");
        try {
          await uploadImage(result.ticketId, imageFile);
          setUploadStatus("success");
        } catch {
          setUploadStatus("failed");
        }
      } else {
        setUploadStatus("none");
      }
      setSent(true);
    } catch {
      setError("Não foi possível enviar o chamado. Confira sua conexão e tente novamente.");
    } finally {
      setSending(false);
    }
  }

  async function retryUpload() {
    if (!ticketId || !imageFile) return;
    setSending(true);
    setUploadStatus("uploading");
    try {
      await uploadImage(ticketId, imageFile);
      setUploadStatus("success");
    } catch {
      setUploadStatus("failed");
    } finally {
      setSending(false);
    }
  }

  const projectName =
    empresaAtual?.nome ?? (empresaId ? "Carregando projeto..." : "Sem projeto selecionado");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <Button
        type="button"
        size="icon"
        aria-label="Abrir suporte técnico"
        title="Suporte técnico"
        onClick={openSupport}
        className="fixed bottom-6 right-6 z-[60] h-14 w-14 rounded-full border-2 border-white bg-white text-[#0f3f86] shadow-[0_8px_28px_rgba(0,0,0,0.35)] transition-transform hover:scale-105 hover:bg-slate-50 hover:text-[#08245a] [&_svg]:size-6"
      >
        <MessageCircleQuestion />
      </Button>

      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {sent ? (
          <div className="space-y-5 py-2">
            <DialogHeader>
              <DialogTitle>Resultado do envio</DialogTitle>
              <DialogDescription>Confira a confirmação do chamado e do anexo.</DialogDescription>
            </DialogHeader>

            <div className="flex gap-3 rounded-lg border border-positive/20 bg-positive-soft p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-positive" />
              <div>
                <p className="font-medium text-positive">Chamado enviado</p>
                <p className="text-sm text-muted-foreground">
                  Sua solicitação foi registrada no suporte do Resulta.
                </p>
              </div>
            </div>

            {uploadStatus === "success" && (
              <div className="flex gap-3 rounded-lg border border-positive/20 bg-positive-soft p-4">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-positive" />
                <div>
                  <p className="font-medium text-positive">Print anexado</p>
                  <p className="text-sm text-muted-foreground">A imagem foi vinculada ao chamado.</p>
                </div>
              </div>
            )}

            {uploadStatus === "none" && (
              <div className="flex gap-3 rounded-lg border bg-muted/50 p-4">
                <ImagePlus className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                <div>
                  <p className="font-medium">Sem anexo</p>
                  <p className="text-sm text-muted-foreground">O chamado foi enviado sem imagem.</p>
                </div>
              </div>
            )}

            {(uploadStatus === "failed" || uploadStatus === "uploading") && (
              <div className="flex gap-3 rounded-lg border border-destructive/20 bg-negative-soft p-4">
                {uploadStatus === "uploading" ? (
                  <LoaderCircle className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-destructive" />
                ) : (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                )}
                <div className="flex-1">
                  <p className="font-medium text-destructive">
                    {uploadStatus === "uploading" ? "Enviando print..." : "Print não enviado"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    O chamado já foi criado e não será duplicado.
                  </p>
                  {uploadStatus === "failed" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={retryUpload}
                    >
                      <RotateCcw /> Tentar anexar novamente
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <Button type="button" onClick={() => handleOpenChange(false)} disabled={sending}>
                Fechar
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} onPaste={handlePaste} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Suporte técnico</DialogTitle>
              <DialogDescription>
                Conte o que aconteceu. O projeto e a tela atual serão enviados automaticamente.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 rounded-lg border bg-muted/40 p-3 sm:grid-cols-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">Projeto</p>
                <p className="truncate text-sm font-medium" title={projectName}>
                  {projectName}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">Página / aba</p>
                <p className="truncate text-sm font-medium" title={sourceTab}>
                  {sourceTab}
                </p>
              </div>
            </div>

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
                maxLength={200}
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
                className="min-h-28 resize-y"
                minLength={3}
                maxLength={10_000}
                disabled={sending}
                required
              />
              <p className="text-right text-xs text-muted-foreground">
                {description.length}/10.000
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Print opcional</Label>
              <input
                ref={fileInput}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => selectImage(event.target.files?.[0])}
              />
              <div
                className="relative rounded-lg border border-dashed bg-muted/20 p-3 transition-colors hover:bg-muted/40"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  selectImage(event.dataTransfer.files[0]);
                }}
              >
                {imageFile && previewUrl ? (
                  <div className="flex items-center gap-3 pr-8">
                    <img
                      src={previewUrl}
                      alt="Prévia do print"
                      className="h-16 w-24 rounded-md border object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {imageFile.name || "Print colado"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatFileSize(imageFile.size)}
                      </p>
                      <button
                        type="button"
                        className="mt-1 text-xs font-medium text-info hover:underline"
                        onClick={() => fileInput.current?.click()}
                      >
                        Trocar imagem
                      </button>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remover imagem"
                      className="absolute right-2 top-2"
                      onClick={removeImage}
                    >
                      <X />
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="flex w-full flex-col items-center gap-1 py-3 text-center"
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImagePlus className="h-6 w-6 text-info" />
                    <span className="text-sm font-medium">Clique, arraste ou cole com Ctrl+V</span>
                    <span className="text-xs text-muted-foreground">
                      PNG, JPG ou WebP · até 5 MB
                    </span>
                  </button>
                )}
              </div>
              {imageError && (
                <p role="alert" className="text-sm text-destructive">
                  {imageError}
                </p>
              )}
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
              <Button type="submit" disabled={sending || loadingEmpresa || !!imageError}>
                {sending ? (
                  <>
                    <LoaderCircle className="animate-spin" /> Enviando...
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

function formatFileSize(bytes: number) {
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} MB`;
}
