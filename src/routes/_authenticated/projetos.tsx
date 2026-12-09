import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Building2,
  MoreVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TopBar } from "@/components/TopBar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useApp } from "@/lib/app-context";
import { useEmpresas, useEmpresasArquivadas, useMeuCargo } from "@/lib/data";
import { mutateFinancialData } from "@/lib/financial-mutations.functions";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/projetos")({
  head: () => ({
    meta: [
      { title: "Projetos | Ecossistema Financeiro BPO" },
      {
        name: "description",
        content: "Selecione ou crie um projeto para iniciar a análise financeira.",
      },
    ],
  }),
  component: ProjetosPage,
});

function ProjetosPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mutateData = useServerFn(mutateFinancialData);
  const { empresaId, setEmpresaId } = useApp();
  const { data: empresas = [], isLoading } = useEmpresas();
  const { data: cargo } = useMeuCargo();
  const { data: empresasArquivadas = [] } = useEmpresasArquivadas(cargo === "admin");
  const [nome, setNome] = useState("");
  const [novoProjetoAberto, setNovoProjetoAberto] = useState(false);

  function abrirProjeto(id: string) {
    setEmpresaId(id);
    navigate({ to: "/home" });
  }

  const criar = useMutation({
    mutationFn: async () => {
      if (!nome.trim()) throw new Error("Informe o nome do projeto.");

      const userError = null;
      const usuario = { user: true };

      if (userError || !usuario.user) throw new Error("Sessão expirada. Entre novamente.");

      const data = await mutateData({
        data: { action: "createEmpresa", nome: nome.trim().slice(0, 160) },
      });
      return data.id as string;
    },
    onSuccess: (id) => {
      toast.success("Projeto criado.");
      setNome("");
      setNovoProjetoAberto(false);
      queryClient.invalidateQueries({ queryKey: ["empresas"] });
      abrirProjeto(id);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao criar projeto."),
  });

  const alterarProjeto = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: "archiveEmpresa" | "restoreEmpresa" | "deleteEmpresa";
    }) => mutateData({ data: { action, empresaId: id } }),
    onSuccess: (_, { id, action }) => {
      if (empresaId === id) setEmpresaId(null);
      toast.success(
        action === "archiveEmpresa"
          ? "Projeto arquivado."
          : action === "restoreEmpresa"
            ? "Projeto restaurado."
            : "Projeto excluído.",
      );
      queryClient.invalidateQueries({ queryKey: ["empresas"] });
      queryClient.invalidateQueries({ queryKey: ["empresas-arquivadas"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao atualizar projeto."),
  });

  return (
    <>
      <TopBar
        titulo="Projetos"
        descricao="Escolha onde quer trabalhar ou crie um novo projeto"
        mostrarContexto={false}
        acoes={
          cargo === "admin" ? (
            <Dialog open={novoProjetoAberto} onOpenChange={setNovoProjetoAberto}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="mr-2 h-4 w-4" />
                  Novo projeto
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Novo projeto</DialogTitle>
                  <DialogDescription>Informe apenas o nome para começar.</DialogDescription>
                </DialogHeader>
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    criar.mutate();
                  }}
                >
                  <div className="space-y-2">
                    <Label htmlFor="projeto-nome">Nome do projeto</Label>
                    <Input
                      id="projeto-nome"
                      maxLength={160}
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      placeholder="Ex.: Cliente ABC"
                      autoFocus
                    />
                  </div>
                  <DialogFooter>
                    <Button type="submit" disabled={criar.isPending || !nome.trim()}>
                      {criar.isPending ? "Criando..." : "Criar e acessar"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          ) : null
        }
      />
      <main className="p-6">
        <section className="mx-auto max-w-6xl">
          <div className="rounded-lg border bg-card shadow-card">
            <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
              <h2 className="text-sm font-semibold">Projetos cadastrados</h2>
              <span className="text-xs text-muted-foreground">{empresas.length} no total</span>
            </div>
            <div className="p-5">
              {isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-28 rounded-lg border bg-muted/40" />
                  ))}
                </div>
              ) : empresas.length === 0 ? (
                <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed p-8 text-center">
                  <Building2 className="h-8 w-8 text-muted-foreground" />
                  <p className="mt-3 text-sm font-medium">Nenhum projeto ainda</p>
                  <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                    Crie o primeiro projeto para liberar a Home, importação, DRE e relatórios.
                  </p>
                </div>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {empresas.map((empresa) => (
                    <li key={empresa.id} className="relative">
                      <button
                        onClick={() => abrirProjeto(empresa.id)}
                        className={cn(
                          "group flex h-32 w-full flex-col justify-between rounded-lg border bg-card p-4 text-left transition-colors hover:border-info hover:bg-info-soft/40",
                          empresa.id === empresaId && "border-info bg-info-soft",
                        )}
                      >
                        <span>
                          <span className="flex items-center gap-2 text-sm font-semibold">
                            <Building2 className="h-4 w-4 text-info" />
                            <span className="truncate">{empresa.nome}</span>
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-info">
                          Acessar
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </button>
                      {cargo === "admin" && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="absolute right-2 top-2 h-8 w-8"
                              aria-label={`Ações do projeto ${empresa.nome}`}
                              disabled={alterarProjeto.isPending}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() =>
                                window.confirm(`Arquivar o projeto “${empresa.nome}”?`) &&
                                alterarProjeto.mutate({ id: empresa.id, action: "archiveEmpresa" })
                              }
                            >
                              <Archive className="h-4 w-4" />
                              Arquivar projeto
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onClick={() =>
                                window.confirm(
                                  `Excluir definitivamente o projeto “${empresa.nome}” e todos os seus dados? Esta ação não pode ser desfeita.`,
                                ) &&
                                alterarProjeto.mutate({ id: empresa.id, action: "deleteEmpresa" })
                              }
                            >
                              <Trash2 className="h-4 w-4" />
                              Excluir projeto
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {cargo === "admin" && empresasArquivadas.length > 0 && (
            <div className="mt-5 rounded-lg border bg-card shadow-card">
              <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
                <h2 className="text-sm font-semibold">Projetos arquivados</h2>
                <span className="text-xs text-muted-foreground">
                  {empresasArquivadas.length} no total
                </span>
              </div>
              <ul className="divide-y">
                {empresasArquivadas.map((empresa) => (
                  <li key={empresa.id} className="flex items-center gap-3 px-5 py-3">
                    <Archive className="h-4 w-4 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {empresa.nome}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={alterarProjeto.isPending}
                      onClick={() =>
                        alterarProjeto.mutate({ id: empresa.id, action: "restoreEmpresa" })
                      }
                    >
                      <ArchiveRestore className="h-4 w-4" />
                      Restaurar
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      disabled={alterarProjeto.isPending}
                      onClick={() =>
                        window.confirm(
                          `Excluir definitivamente o projeto “${empresa.nome}” e todos os seus dados? Esta ação não pode ser desfeita.`,
                        ) && alterarProjeto.mutate({ id: empresa.id, action: "deleteEmpresa" })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                      Excluir
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
