import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { TopBar } from "@/components/TopBar";
import { Bloco, SemDados, SemEmpresa } from "@/components/ui-blocos";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useApp } from "@/lib/app-context";
import { useImportacoes, useLancamentoHashes, useMapeamentos } from "@/lib/data";
import {
  finalizarImportacaoManual,
  importarLoteManual,
  iniciarImportacaoManual,
  removerImportacaoManual,
} from "@/lib/importacao/importer.functions";
import {
  parseArquivoNibo,
  type DeteccaoImportacao,
  type LinhaImportada,
  type ResultadoParse,
  type TituloImportado,
} from "@/lib/nibo";
import { brl, competenciaDate, dataBR, meses } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  obterStatusNiboApi,
  sincronizarNiboApi,
  testarConexaoNiboApi,
} from "@/integrations/nibo/api.functions";

export const Route = createFileRoute("/_authenticated/importacao")({
  head: () => ({
    meta: [
      { title: "Importação NIBO | Ecossistema Financeiro BPO" },
      {
        name: "description",
        content:
          "Importe as planilhas de contas recebidas e pagas do NIBO com conferência de duplicidades e classificação automática.",
      },
      { property: "og:title", content: "Importação NIBO | Ecossistema Financeiro BPO" },
      {
        property: "og:description",
        content: "Entrada de dados padronizada, sem retrabalho e sem duplicidade.",
      },
    ],
  }),
  component: ImportacaoPage,
});

type TipoLimpezaImportacao = "paga" | "recebida";

function ImportacaoPage() {
  const { empresaId, ano, mes } = useApp();
  const queryClient = useQueryClient();
  const iniciarImportacaoServidor = useServerFn(iniciarImportacaoManual);
  const importarLoteServidor = useServerFn(importarLoteManual);
  const finalizarImportacaoServidor = useServerFn(finalizarImportacaoManual);
  const removerServidor = useServerFn(removerImportacaoManual);
  const obterStatusNiboServidor = useServerFn(obterStatusNiboApi);
  const sincronizarNiboServidor = useServerFn(sincronizarNiboApi);
  const testarConexaoNiboServidor = useServerFn(testarConexaoNiboApi);
  const { data: importacoes = [] } = useImportacoes(empresaId);
  const { data: mapeamentos = [] } = useMapeamentos(empresaId);
  const { data: hashes = [] } = useLancamentoHashes(empresaId, ano);

  const [arquivos, setArquivos] = useState<File[]>([]);
  const [previa, setPrevia] = useState<LinhaImportada[]>([]);
  const [previaTitulos, setPreviaTitulos] = useState<TituloImportado[]>([]);
  const [deteccao, setDeteccao] = useState<DeteccaoImportacao | null>(null);
  const [erros, setErros] = useState<string[]>([]);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [processando, setProcessando] = useState(false);
  const [excluindoId, setExcluindoId] = useState<string | null>(null);
  const [tipoLimpeza, setTipoLimpeza] = useState<TipoLimpezaImportacao>("paga");
  const [arrastando, setArrastando] = useState(false);
  const [resumoNibo, setResumoNibo] = useState<Awaited<
    ReturnType<typeof sincronizarNiboServidor>
  > | null>(null);

  const statusNibo = useQuery({
    queryKey: ["nibo-api-status", empresaId],
    enabled: !!empresaId,
    queryFn: () => obterStatusNiboServidor({ data: { empresaId: empresaId! } }),
  });

  const hashesExistentes = useMemo(() => new Set(hashes), [hashes]);

  const modoTitulos = deteccao?.modo === "titulos";
  const previaAtiva = modoTitulos ? previaTitulos : previa;
  const duplicadas = previaAtiva.filter((l) => hashesExistentes.has(l.hash)).length;

  const totalRecebidas = previaAtiva
    .filter((l) => l.tipo === "recebida")
    .reduce((s, l) => s + Math.abs(l.valor), 0);
  const totalPagas = previaAtiva
    .filter((l) => l.tipo === "paga")
    .reduce((s, l) => s + Math.abs(l.valor), 0);
  const totalPrevia = previaAtiva.reduce(
    (s, l) => s + (modoTitulos ? Math.abs(l.valor) : l.valor),
    0,
  );
  const semCategoria = previaAtiva.filter((l) => !l.categoria_nibo).length;
  const competenciasPrevia = useMemo(
    () => Array.from(new Set(previaAtiva.map((l) => l.competencia))).sort(),
    [previaAtiva],
  );
  const anosPrevia = useMemo(
    () => Array.from(new Set(competenciasPrevia.map((c) => c.slice(0, 4)))).sort(),
    [competenciasPrevia],
  );
  const nomesArquivos = useMemo(() => {
    if (!arquivos.length) return "";
    if (arquivos.length === 1) return arquivos[0]?.name ?? "";
    return `${arquivos.length} arquivos: ${arquivos.map((f) => f.name).join(", ")}`;
  }, [arquivos]);
  const nomeImportacao = nomesArquivos || "arquivo";

  function arquivoAceito(file: File) {
    return /\.(xlsx|xls|csv)$/i.test(file.name);
  }

  async function selecionarArquivos(lista: File[]) {
    const arquivosValidos = lista.filter(arquivoAceito);
    const rejeitados = lista.length - arquivosValidos.length;

    setArquivos(arquivosValidos);
    setPrevia([]);
    setPreviaTitulos([]);
    setDeteccao(null);
    setErros([]);
    setAvisos([]);

    if (rejeitados) {
      toast.error("Alguns arquivos foram ignorados. Use apenas Excel (.xlsx, .xls) ou CSV.");
    }
    if (!arquivosValidos.length) return;

    setProcessando(true);
    try {
      const resultados = await Promise.all(
        arquivosValidos.map(async (file) => ({
          file,
          resultado: await parseArquivoNibo(file, competenciaDate(ano, mes)),
        })),
      );
      const analisados = resultados.map((item) => ({
        ...item,
        inteligente: detectarImportacaoInteligente(item.file.name, item.resultado),
      }));
      const deteccaoConsolidada = consolidarDeteccoes(
        analisados.map((item) => item.inteligente.deteccao),
      );
      const linhas = analisados.flatMap((item) => item.resultado.linhas);
      const titulos = analisados.flatMap((item) => item.inteligente.titulos);
      const errosArquivos = resultados.flatMap((item) =>
        item.resultado.erros.map((erro) => `${item.file.name}: ${erro}`),
      );
      const avisosArquivos = analisados.flatMap((item) => [
        ...item.resultado.avisos.map((aviso) => `${item.file.name}: ${aviso}`),
        `${item.file.name}: identificado como ${rotuloDeteccao(
          item.inteligente.deteccao,
        )} (${item.inteligente.deteccao.confianca}% de confianca).`,
      ]);

      setPrevia(linhas);
      setPreviaTitulos(titulos);
      setDeteccao(deteccaoConsolidada);
      setErros(errosArquivos);
      setAvisos(avisosArquivos);
      const total = deteccaoConsolidada.modo === "titulos" ? titulos.length : linhas.length;
      if (total) {
        toast.success(
          `${total} ${deteccaoConsolidada.modo === "titulos" ? "título(s)" : "lançamento(s)"} pronto(s) para importar.`,
        );
      }
    } catch {
      setErros(["Não foi possível ler o arquivo. Verifique se é um Excel ou CSV do NIBO."]);
    } finally {
      setProcessando(false);
    }
  }

  function aoSoltar(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    e.stopPropagation();
    setArrastando(false);
    selecionarArquivos(Array.from(e.dataTransfer.files));
  }

  const importar = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      const modo: "linhas" | "titulos" = modoTitulos ? "titulos" : "linhas";
      const registros: Array<LinhaImportada | TituloImportado> = modoTitulos
        ? previaTitulos
        : previa;
      const grupos = new Map<string, Array<LinhaImportada | TituloImportado>>();
      for (const registro of registros) {
        const chave = `${registro.tipo}|${registro.competencia}`;
        const grupo = grupos.get(chave);
        if (grupo) grupo.push(registro);
        else grupos.set(chave, [registro]);
      }
      const resumos = Array.from(grupos.entries()).map(([chave, grupo]) => {
        const [tipo, competencia] = chave.split("|") as ["paga" | "recebida", string];
        return {
          tipo,
          competencia,
          totalRegistros: grupo.length,
          valorTotal: grupo.reduce((total, registro) => total + Number(registro.valor), 0),
        };
      });
      const { importacoes } = await iniciarImportacaoServidor({
        data: { empresaId, arquivoNome: nomeImportacao, modo, resumos },
      });
      let inseridos = 0;
      let ignorados = 0;
      // 100 registros deixa cada POST muito abaixo do limite do proxy, mesmo
      // quando as descricoes da planilha sao longas.
      for (const [chave, grupo] of grupos) {
        const importacaoId = importacoes[chave];
        if (!importacaoId) throw new Error("Nao foi possivel preparar a importacao.");
        for (let inicio = 0; inicio < grupo.length; inicio += 100) {
          const lote = grupo.slice(inicio, inicio + 100);
          const resultado = await importarLoteServidor({
            data:
              modo === "titulos"
                ? { empresaId, importacaoId, modo, titulos: lote as TituloImportado[] }
                : { empresaId, importacaoId, modo, linhas: lote as LinhaImportada[] },
          });
          inseridos += resultado.inseridos;
          ignorados += resultado.ignorados;
        }
      }
      await finalizarImportacaoServidor({
        data: { empresaId, modo, importacaoIds: Object.values(importacoes) },
      });
      return { inseridos, ignorados };
    },
    onSuccess: ({ inseridos, ignorados }) => {
      toast.success(
        `${inseridos} ${modoTitulos ? "título(s)" : "lançamento(s)"} importado(s).${ignorados ? ` ${ignorados} duplicado(s) ignorado(s).` : ""}`,
      );
      setPrevia([]);
      setPreviaTitulos([]);
      setDeteccao(null);
      setArquivos([]);
      queryClient.invalidateQueries({ queryKey: ["lancamentos"] });
      queryClient.invalidateQueries({ queryKey: ["lancamento-hashes"] });
      queryClient.invalidateQueries({ queryKey: ["centros-custo"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] });
      queryClient.invalidateQueries({ queryKey: ["importacoes"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao importar."),
  });

  const excluirImportacao = useMutation({
    mutationFn: async (importacaoId: string) => {
      if (!empresaId) throw new Error("Selecione uma empresa.");

      await removerServidor({ data: { empresaId, importacaoId } });
    },
    onMutate: (importacaoId) => setExcluindoId(importacaoId),
    onSuccess: () => {
      toast.success("Importação excluída. Os lançamentos desse arquivo foram removidos.");
      queryClient.invalidateQueries({ queryKey: ["importacoes"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos"] });
      queryClient.invalidateQueries({ queryKey: ["lancamento-hashes"] });
      queryClient.invalidateQueries({ queryKey: ["centros-custo"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos-fluxo"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos-receber-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-checklist-pagamentos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-ajustes-lancamentos"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao excluir a importação."),
    onSettled: () => setExcluindoId(null),
  });

  const limparImportacoesPorTipo = useMutation({
    mutationFn: async (tipo: TipoLimpezaImportacao) => {
      if (!empresaId) throw new Error("Selecione uma empresa.");

      await removerServidor({ data: { empresaId, tipo } });
    },
    onSuccess: (_data, tipo) => {
      toast.success(`${rotuloTipoLimpeza(tipo)} removidas das importações.`);
      queryClient.invalidateQueries({ queryKey: ["importacoes"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos"] });
      queryClient.invalidateQueries({ queryKey: ["lancamento-hashes"] });
      queryClient.invalidateQueries({ queryKey: ["centros-custo"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos-fluxo"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos-receber-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-checklist-pagamentos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-ajustes-lancamentos"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Falha ao limpar as importações."),
  });

  const testarNibo = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      return testarConexaoNiboServidor({ data: { empresaId } });
    },
    onSuccess: () => {
      toast.success("Conexao com o Nibo validada.");
      statusNibo.refetch();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Falha ao testar conexao."),
  });

  const sincronizarNibo = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      return sincronizarNiboServidor({ data: { empresaId } });
    },
    onSuccess: (resultado) => {
      setResumoNibo(resultado);
      if (resultado.status === "success") toast.success("Sincronizacao Nibo concluida.");
      else toast.warning("Sincronizacao concluida com falhas. Consulte o resumo.");
      statusNibo.refetch();
      queryClient.invalidateQueries({ queryKey: ["importacoes"] });
      queryClient.invalidateQueries({ queryKey: ["lancamentos"] });
      queryClient.invalidateQueries({ queryKey: ["lancamento-hashes"] });
      queryClient.invalidateQueries({ queryKey: ["centros-custo"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Falha ao sincronizar Nibo."),
  });

  return (
    <>
      <TopBar titulo="Importação NIBO" descricao="Contas recebidas e pagas · regime de caixa" />
      <main className="space-y-5 p-6">
        {!empresaId ? (
          <SemEmpresa />
        ) : (
          <>
            {(statusNibo.isLoading || statusNibo.data?.disponivel) && (
              <Bloco
                titulo="Sincronizar com Nibo"
                acoes={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => testarNibo.mutate()}
                    disabled={testarNibo.isPending || statusNibo.data?.status !== "conectado"}
                  >
                    {testarNibo.isPending ? "Testando..." : "Testar conexao"}
                  </Button>
                }
              >
                <div className="flex flex-wrap items-center gap-4">
                  <Button
                    onClick={() => sincronizarNibo.mutate()}
                    disabled={sincronizarNibo.isPending || statusNibo.data?.status !== "conectado"}
                  >
                    <RefreshCw
                      className={cn("mr-2 h-4 w-4", sincronizarNibo.isPending && "animate-spin")}
                    />
                    {sincronizarNibo.isPending ? "Sincronizando..." : "Sincronizar Nibo"}
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    Confere todo o periodo configurado no Nibo, sem cortar os dias anteriores.
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                  <span>
                    Nibo:{" "}
                    <strong>
                      {statusNibo.isLoading
                        ? "Carregando..."
                        : statusNibo.data?.status === "conectado"
                          ? "Conectado"
                          : "Nao configurado"}
                    </strong>
                  </span>
                  {statusNibo.data?.syncStartDate && (
                    <span>
                      Inicio da API: <strong>{dataBR(statusNibo.data.syncStartDate)}</strong>
                    </span>
                  )}
                  <span>
                    Ultima sincronizacao:{" "}
                    <strong>
                      {statusNibo.data?.ultimaSincronizacao
                        ? new Date(statusNibo.data.ultimaSincronizacao).toLocaleString("pt-BR")
                        : "Nunca"}
                    </strong>
                  </span>
                </div>
                {statusNibo.data?.status === "nao_configurado" && (
                  <div className="mt-4 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
                    <p className="font-medium">Integração Nibo ainda não configurada.</p>
                    <p className="mt-1 text-muted-foreground">
                      Cadastre o token da API para o UID deste projeto: <code>{empresaId}</code>.
                      Depois disso, habilite a configuração da empresa para liberar o teste e a
                      sincronização.
                    </p>
                  </div>
                )}
                {resumoNibo && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {(["pagas", "recebidas"] as const).map((key) => {
                      const item = resumoNibo[key];
                      return (
                        <div
                          key={key}
                          className={cn(
                            "rounded-lg border p-4",
                            item.erro && "border-negative bg-negative-soft",
                          )}
                        >
                          <p className="font-semibold">Contas {key}</p>
                          {item.periodoInicio && item.periodoFim && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Periodo: {dataBR(item.periodoInicio)} a {dataBR(item.periodoFim)}
                            </p>
                          )}
                          <p className="mt-2 text-sm">
                            Encontradas: {item.encontradas} · Novas: {item.novas} · Atualizadas:{" "}
                            {item.atualizadas} · Ignoradas: {item.ignoradas}
                          </p>
                          {item.erro && (
                            <p className="mt-2 text-sm text-negative">Erro: {item.erro}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Bloco>
            )}
            <Bloco titulo="Nova importação">
              <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Competência</Label>
                    <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                      Reconhecida pela data da planilha
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Se a planilha tiver um ano inteiro, cada linha entra no mês e ano da própria
                      data do NIBO.
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    onDragEnter={(e) => {
                      e.preventDefault();
                      setArrastando(true);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                      setArrastando(true);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setArrastando(false);
                      }
                    }}
                    onDrop={aoSoltar}
                    className={cn(
                      "flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors hover:border-info hover:bg-info-soft/40",
                      arquivos.length > 0 && "border-info bg-info-soft/30",
                      arrastando && "border-info bg-info-soft/60 ring-2 ring-info/20",
                    )}
                  >
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      multiple
                      className="hidden"
                      onChange={(e) => selecionarArquivos(Array.from(e.target.files ?? []))}
                    />
                    <FileSpreadsheet className="h-8 w-8 text-info" />
                    <p className="mt-3 text-sm font-medium">
                      {nomesArquivos || "Arraste e solte as planilhas do NIBO aqui"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Excel (.xlsx, .xls) ou CSV · colunas reconhecidas automaticamente
                    </p>
                  </label>

                  {processando && (
                    <p className="mt-3 text-sm text-muted-foreground">Lendo arquivo...</p>
                  )}

                  {erros.map((e) => (
                    <p
                      key={e}
                      className="mt-3 flex items-start gap-2 rounded-lg bg-negative-soft px-3 py-2 text-sm text-negative"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {e}
                    </p>
                  ))}
                  {avisos.map((a) => (
                    <p
                      key={a}
                      className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {a}
                    </p>
                  ))}
                </div>
              </div>
            </Bloco>

            {previaAtiva.length > 0 && (
              <Bloco
                titulo="Conferência antes de importar"
                acoes={
                  <Button size="sm" onClick={() => importar.mutate()} disabled={importar.isPending}>
                    <Upload className="mr-2 h-4 w-4" />
                    {importar.isPending ? "Importando..." : `Importar ${previaAtiva.length}`}
                  </Button>
                }
              >
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                  <Resumo rotulo="Linhas válidas" valor={String(previaAtiva.length)} />
                  <Resumo rotulo="Recebidas" valor={brl(totalRecebidas)} />
                  <Resumo rotulo="Pagas" valor={brl(totalPagas)} />
                  <Resumo rotulo="Saldo" valor={brl(totalPrevia)} />
                  <Resumo rotulo="Competências" valor={`${competenciasPrevia.length} mês(es)`} />
                  <Resumo
                    rotulo="Sem categoria"
                    valor={String(semCategoria)}
                    alerta={semCategoria > 0}
                  />
                </div>
                {deteccao && (
                  <div className="mt-3 rounded-lg border bg-info-soft px-4 py-3 text-sm text-info">
                    <p className="font-semibold">
                      Detectado como {rotuloDeteccao(deteccao)} - {deteccao.confianca}% de confianca
                    </p>
                    <p className="mt-1 text-xs">
                      {modoTitulos
                        ? "Esses registros serao salvos como titulos futuros e usados no Fluxo de Caixa, sem entrar no DRE."
                        : "Esses registros serao salvos como lancamentos realizados e usados no DRE."}
                    </p>
                  </div>
                )}
                {competenciasPrevia.length > 0 && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    Período detectado: {meses[Number(competenciasPrevia[0]?.slice(5, 7)) - 1]}/
                    {competenciasPrevia[0]?.slice(0, 4)} até{" "}
                    {meses[Number(competenciasPrevia.at(-1)?.slice(5, 7)) - 1]}/
                    {competenciasPrevia.at(-1)?.slice(0, 4)}
                    {anosPrevia.length > 1 ? ` · ${anosPrevia.length} anos` : ""}
                  </p>
                )}
                {duplicadas > 0 && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    {duplicadas} lançamento(s) já existem no sistema e serão ignorados.
                  </p>
                )}
                <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="h-3.5 w-3.5 text-positive" />
                  Lançamentos já existentes são detectados pela chave única e ignorados
                  automaticamente.
                </p>

                <div className="-mx-5 mt-4 max-h-96 overflow-auto border-t">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                      <tr className="border-b text-xs normal-case tracking-wide text-muted-foreground">
                        <th className="px-5 py-2 text-left font-medium">Data</th>
                        <th className="px-3 py-2 text-left font-medium">Competência</th>
                        <th className="px-3 py-2 text-left font-medium">Descrição</th>
                        <th className="px-3 py-2 text-left font-medium">Pessoa</th>
                        <th className="px-3 py-2 text-left font-medium">Categoria NIBO</th>
                        <th className="px-5 py-2 text-right font-medium">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previaAtiva.slice(0, 200).map((l) => (
                        <tr key={l.hash} className="border-b">
                          <td className="px-5 py-2 text-muted-foreground">
                            {dataBR(dataPrevia(l))}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {meses[Number(l.competencia.slice(5, 7)) - 1]}/
                            {l.competencia.slice(0, 4)}
                          </td>
                          <td className="max-w-[260px] truncate px-3 py-2">{l.descricao || "—"}</td>
                          <td className="max-w-[180px] truncate px-3 py-2 text-muted-foreground">
                            {l.pessoa || "—"}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {l.categoria_nibo || (
                              <span className="text-warning">Sem categoria</span>
                            )}
                          </td>
                          <td
                            className={cn(
                              "tabular px-5 py-2 text-right font-medium",
                              valorAssinadoPrevia(l, modoTitulos) < 0
                                ? "text-negative"
                                : "text-positive",
                            )}
                          >
                            {brl(valorAssinadoPrevia(l, modoTitulos))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Bloco>
            )}

            <Bloco
              titulo="Histórico de importações"
              acoes={
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={limparImportacoesPorTipo.isPending || importacoes.length === 0}
                    >
                      <Trash2 className="h-4 w-4" />
                      Excluir por tipo
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Excluir dados importados?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Escolha se deseja remover todas as contas pagas ou recebidas importadas
                        desta empresa.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-2 py-2">
                      <Label htmlFor="tipo-limpeza-importacao">Tipo de conta</Label>
                      <Select
                        value={tipoLimpeza}
                        onValueChange={(valor) => setTipoLimpeza(valor as TipoLimpezaImportacao)}
                      >
                        <SelectTrigger id="tipo-limpeza-importacao">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="paga">Contas pagas</SelectItem>
                          <SelectItem value="recebida">Contas recebidas</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        Esta ação apaga os lançamentos e títulos vinculados ao histórico de
                        importações do tipo selecionado.
                      </p>
                    </div>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        disabled={limparImportacoesPorTipo.isPending}
                        onClick={() => limparImportacoesPorTipo.mutate(tipoLimpeza)}
                      >
                        {limparImportacoesPorTipo.isPending
                          ? "Excluindo..."
                          : `Excluir ${rotuloTipoLimpeza(tipoLimpeza).toLowerCase()}`}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              }
            >
              {importacoes.length === 0 ? (
                <SemDados mensagem="Nenhuma importação registrada para esta empresa." />
              ) : (
                <div className="-mx-5 -mb-5 overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-xs normal-case tracking-wide text-muted-foreground">
                        <th className="px-5 py-2 text-left font-medium">Arquivo</th>
                        <th className="px-3 py-2 text-left font-medium">Competência</th>
                        <th className="px-3 py-2 text-right font-medium">Importados</th>
                        <th className="px-3 py-2 text-right font-medium">Duplicados</th>
                        <th className="px-5 py-2 text-left font-medium">Status</th>
                        <th className="px-5 py-2 text-right font-medium">Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importacoes.map((i) => (
                        <tr key={i.id as string} className="border-b">
                          <td className="max-w-[240px] truncate px-5 py-2">
                            {i.arquivo_nome as string}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {meses[Number(String(i.competencia).slice(5, 7)) - 1]}/
                            {String(i.competencia).slice(0, 4)}
                          </td>
                          <td className="tabular px-3 py-2 text-right">
                            {Number(i.total_registros ?? 0)}
                          </td>
                          <td className="tabular px-3 py-2 text-right text-muted-foreground">
                            {Number(i.duplicados ?? 0)}
                          </td>
                          <td className="px-5 py-2">
                            <span
                              className={cn(
                                "rounded px-2 py-0.5 text-xs font-medium",
                                i.status === "concluida"
                                  ? "bg-positive-soft text-positive"
                                  : "bg-warning-soft text-warning",
                              )}
                            >
                              {i.status === "concluida" ? "Concluída" : String(i.status)}
                            </span>
                          </td>
                          <td className="px-5 py-2 text-right">
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-muted-foreground hover:bg-negative-soft hover:text-negative"
                                  disabled={excluirImportacao.isPending}
                                  title="Excluir dados desta importação"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Excluir esta importação?</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    Isso vai apagar os lançamentos importados de "
                                    {String(i.arquivo_nome)}" e remover essa linha do histórico. As
                                    outras importações permanecem intactas.
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                  <AlertDialogAction
                                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                    disabled={excluindoId === String(i.id)}
                                    onClick={() => excluirImportacao.mutate(String(i.id))}
                                  >
                                    {excluindoId === String(i.id) ? "Excluindo..." : "Excluir"}
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Bloco>
          </>
        )}
      </main>
    </>
  );
}

function Resumo({ rotulo, valor, alerta }: { rotulo: string; valor: string; alerta?: boolean }) {
  return (
    <div className={cn("rounded-lg border px-4 py-3", alerta && "border-warning bg-warning-soft")}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="tabular mt-1 text-base font-semibold">{valor}</p>
    </div>
  );
}

function rotuloTipoLimpeza(tipo: TipoLimpezaImportacao) {
  return tipo === "paga" ? "Contas pagas" : "Contas recebidas";
}

function valorAssinadoPrevia(linha: LinhaImportada | TituloImportado, modoTitulos: boolean) {
  if (!modoTitulos) return linha.valor;
  return linha.tipo === "paga" ? -Math.abs(linha.valor) : Math.abs(linha.valor);
}

function dataPrevia(linha: LinhaImportada | TituloImportado) {
  return "vencimento" in linha ? linha.vencimento : linha.data_efetiva;
}

function detectarImportacaoInteligente(nomeArquivo: string, resultado: ResultadoParse) {
  const contexto = normalizarTexto(`${nomeArquivo} ${resultado.colunas.join(" ")}`);
  const pagarScore = pontuar(contexto, [
    "contas a pagar",
    "pagar",
    "pagamento",
    "pagamentos",
    "fornecedor",
    "fornecedores",
    "despesa",
    "saidas",
  ]);
  const receberScore = pontuar(contexto, [
    "contas a receber",
    "receber",
    "recebimento",
    "recebimentos",
    "cliente",
    "clientes",
    "receita",
    "entradas",
  ]);
  const futuroScore = pontuar(contexto, [
    "vencimento",
    "data de vencimento",
    "em aberto",
    "a vencer",
    "vencido",
    "pendente",
    "previsto",
  ]);
  const realizadoScore = pontuar(contexto, [
    "contas pagas",
    "contas recebidas",
    "pagas",
    "recebidas",
    "data de pagamento",
    "data de recebimento",
    "pago",
    "paga",
    "recebido",
    "recebida",
    "liquidado",
    "baixado",
    "conciliado",
  ]);
  const temRealizadoForte = pontuar(contexto, [
    "contas pagas",
    "contas recebidas",
    "pagas",
    "recebidas",
    "data de pagamento",
    "data de recebimento",
    "pago",
    "recebido",
    "liquidado",
    "baixado",
    "conciliado",
  ]);
  const temTituloForte = pontuar(contexto, [
    "contas a pagar",
    "contas a receber",
    "em aberto",
    "a vencer",
    "pendente",
    "previsto",
    "previsao",
    "previsão",
  ]);
  const hoje = new Date().toISOString().slice(0, 10);
  const futuras = resultado.titulos.filter((titulo) => titulo.vencimento > hoje).length;
  const proporcaoFutura = resultado.titulos.length ? futuras / resultado.titulos.length : 0;
  const natureza =
    pagarScore > receberScore + 1
      ? "pagar"
      : receberScore > pagarScore + 1
        ? "receber"
        : pagarScore > 0 && receberScore > 0
          ? "misto"
          : "indefinido";
  const modoTitulos =
    temRealizadoForte === 0 &&
    (temTituloForte > 0 ||
      (proporcaoFutura >= 0.35 && futuroScore > realizadoScore) ||
      (contexto.includes("vencimento") && realizadoScore < 2 && futuroScore > realizadoScore));
  const tipo: DeteccaoImportacao["tipo"] = !modoTitulos
    ? "realizado"
    : natureza === "pagar"
      ? "titulos_pagar"
      : natureza === "receber"
        ? "titulos_receber"
        : "titulos_misto";
  const confianca = Math.min(
    98,
    55 +
      futuroScore * 6 +
      Math.round(proporcaoFutura * 20) +
      Math.abs(pagarScore - receberScore) * 4,
  );
  const deteccao: DeteccaoImportacao = {
    tipo,
    confianca: modoTitulos ? Math.max(70, confianca) : Math.max(55, 70 + realizadoScore * 5),
    natureza,
    modo: modoTitulos ? "titulos" : "realizado",
    motivos: [],
  };

  return {
    deteccao,
    titulos: resultado.titulos.map((titulo) => tituloComTipoDetectado(titulo, deteccao.tipo)),
  };
}

function tituloComTipoDetectado(
  titulo: TituloImportado,
  tipoDetectado: DeteccaoImportacao["tipo"],
): TituloImportado {
  const tipo =
    tipoDetectado === "titulos_pagar"
      ? "paga"
      : tipoDetectado === "titulos_receber"
        ? "recebida"
        : titulo.tipo;

  return {
    ...titulo,
    tipo,
    valor: Math.abs(titulo.valor),
    status: statusDoTituloDetectado(titulo.status, tipo),
    hash: titulo.tipo === tipo ? titulo.hash : `${tipo}|${titulo.hash}`,
  };
}

function statusDoTituloDetectado(status: string, tipo: TituloImportado["tipo"]) {
  if (tipo === "recebida" && status === "pago") return "recebido";
  if (tipo === "paga" && status === "recebido") return "pago";
  return status;
}

function consolidarDeteccoes(deteccoes: DeteccaoImportacao[]): DeteccaoImportacao {
  if (!deteccoes.length) {
    return {
      tipo: "realizado",
      confianca: 0,
      natureza: "indefinido",
      modo: "realizado",
      motivos: [],
    };
  }

  const algumaTitulo = deteccoes.some((item) => item.modo === "titulos");
  const naturezas = new Set(
    deteccoes.map((item) => item.natureza).filter((item) => item !== "indefinido"),
  );
  const natureza =
    naturezas.size > 1
      ? "misto"
      : (([...naturezas][0] as DeteccaoImportacao["natureza"] | undefined) ?? "indefinido");
  const tipo: DeteccaoImportacao["tipo"] = !algumaTitulo
    ? "realizado"
    : natureza === "pagar"
      ? "titulos_pagar"
      : natureza === "receber"
        ? "titulos_receber"
        : "titulos_misto";

  return {
    tipo,
    confianca: Math.round(
      deteccoes.reduce((total, item) => total + item.confianca, 0) / deteccoes.length,
    ),
    natureza,
    modo: algumaTitulo ? "titulos" : "realizado",
    motivos: [],
  };
}

function rotuloDeteccao(deteccao: DeteccaoImportacao) {
  if (deteccao.tipo === "titulos_pagar") return "Contas a Pagar futuras";
  if (deteccao.tipo === "titulos_receber") return "Contas a Receber futuras";
  if (deteccao.tipo === "titulos_misto") return "Contas a Pagar/Receber futuras";
  return "Lancamentos realizados";
}

function pontuar(contexto: string, termos: string[]) {
  return termos.reduce(
    (total, termo) => total + (contexto.includes(normalizarTexto(termo)) ? 1 : 0),
    0,
  );
}

function normalizarTexto(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
