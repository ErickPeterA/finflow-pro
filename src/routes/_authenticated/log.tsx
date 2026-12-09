import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { History, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { TopBar } from "@/components/TopBar";
import { Button } from "@/components/ui/button";
import { useApp } from "@/lib/app-context";
import { getFinancialData } from "@/lib/financial-data.functions";
import { mutateFinancialData } from "@/lib/financial-mutations.functions";

type Atividade = {
  id: string;
  action: "insert" | "update" | "delete" | "restore";
  table_name: string;
  record_id: string | null;
  created_at: string;
  restored_at: string | null;
  actor_name: string;
};

const nomes: Record<string, string> = {
  categorias: "categoria",
  lancamentos: "lançamento",
  importacoes: "importação",
  planos_acao: "plano de ação",
  metas: "meta",
  mapeamentos: "mapeamento",
  configuracoes: "configuração",
  relatorios: "relatório",
  fluxo_contas_bancarias: "conta bancária",
  fluxo_saldos_bancarios: "saldo bancário",
  fluxo_ajustes_lancamentos: "ajuste do fluxo de caixa",
  fluxo_checklist_pagamentos: "item do checklist",
  fluxo_titulos_nibo: "título do fluxo de caixa",
  solicitacoes_pagamento: "solicitação de pagamento",
};
const verbos = { insert: "criou", update: "alterou", delete: "excluiu", restore: "restaurou" };

export const Route = createFileRoute("/_authenticated/log")({
  component: LogPage,
  head: () => ({ meta: [{ title: "Log de atividades | Ecossistema Financeiro BPO" }] }),
});

function LogPage() {
  const { empresaId } = useApp();
  const getData = useServerFn(getFinancialData);
  const mutateData = useServerFn(mutateFinancialData);
  const queryClient = useQueryClient();
  const { data = [], isLoading } = useQuery<Atividade[]>({
    queryKey: ["atividades", empresaId],
    enabled: !!empresaId,
    queryFn: () => getData({ data: { resource: "atividades", empresaId } }) as Promise<Atividade[]>,
  });
  const restaurar = useMutation({
    mutationFn: (activityId: string) =>
      mutateData({ data: { action: "restoreActivity", empresaId: empresaId!, activityId } }),
    onSuccess: () => {
      toast.success("Ação restaurada com sucesso.");
      queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Falha ao restaurar."),
  });

  return (
    <>
      <TopBar
        titulo="Log de atividades"
        descricao="Histórico e restauração das alterações deste projeto"
      />
      <main className="p-6">
        <section className="mx-auto max-w-5xl overflow-hidden rounded-lg border bg-card shadow-card">
          <div className="flex items-center gap-2 border-b px-5 py-4">
            <History className="h-4 w-4 text-info" />
            <h2 className="text-sm font-semibold">Atividades recentes</h2>
          </div>
          {isLoading ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Carregando histórico...</p>
          ) : data.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma atividade registrada ainda.
            </p>
          ) : (
            <ul className="divide-y">
              {data.map((item) => {
                const podeRestaurar = item.action !== "restore" && !item.restored_at;
                return (
                  <li key={item.id} className="flex items-center gap-4 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">
                        <span className="font-medium">{item.actor_name}</span> {verbos[item.action]}{" "}
                        {nomes[item.table_name] ?? item.table_name}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat("pt-BR", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(item.created_at))}
                        {item.restored_at ? " · ação já restaurada" : ""}
                      </p>
                    </div>
                    {podeRestaurar && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={restaurar.isPending}
                        onClick={() =>
                          window.confirm(
                            "Restaurar esta ação? O estado anterior do registro será recuperado.",
                          ) && restaurar.mutate(item.id)
                        }
                      >
                        <RotateCcw className="h-4 w-4" /> Restaurar
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
