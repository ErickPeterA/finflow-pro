import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronsUpDown,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { TopBar } from "@/components/TopBar";
import { Bloco, SemDados, SemEmpresa } from "@/components/ui-blocos";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useApp } from "@/lib/app-context";
import { filtrarLancamentosPorCentroCusto } from "@/lib/centro-custo";
import {
  useEmpresaAtual,
  useFluxoChecklistPagamentos,
  useFluxoContasBancarias,
  useFluxoSaldosBancarios,
  useFluxoTitulosNibo,
  useFluxoTitulosPagarVencidos,
  useFluxoTitulosReceberVencidos,
  useNiboSyncHistorico,
  type FluxoContaBancaria,
  type FluxoTituloNibo,
  type StatusChecklistFluxo,
} from "@/lib/data";
import { mutateFinancialData } from "@/lib/financial-mutations.functions";
import { importarManual } from "@/lib/importacao/importer.functions";
import { brl, competenciaDate, dataBR } from "@/lib/format";
import { parseArquivoNibo, type TituloImportado } from "@/lib/nibo";
import { sincronizarFluxoNiboApi } from "@/integrations/nibo/api.functions";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/fluxo-caixa")({
  head: () => ({
    meta: [
      { title: "Fluxo de Caixa | Ecossistema Financeiro BPO" },
      {
        name: "description",
        content: "Projecao semanal de entradas, saidas e saldos a partir dos lancamentos NIBO.",
      },
      { property: "og:title", content: "Fluxo de Caixa | Ecossistema Financeiro BPO" },
      {
        property: "og:description",
        content: "Caixa projetado com saldos manuais, checklist e exportacao para clientes.",
      },
    ],
  }),
  component: FluxoCaixaPage,
});

type PeriodoFluxo = "semana_atual" | "proximos_7" | "proximos_15" | "proximos_30" | "personalizado";
type TipoFiltro = "todos" | "recebimentos" | "pagamentos";

type LinhaFluxo = {
  id: string;
  origem: "titulo" | "manual";
  titulo?: FluxoTituloNibo;
  tituloIds: string[];
  dataProjetada: string;
  vencimento: string;
  nome: string;
  descricao: string;
  subdescricao: string;
  categoria: string;
  identificadorNibo: string;
  centrosCusto: CentroCustoFluxo[];
  recebimento: number;
  pagamento: number;
  saldoProjetado: number;
};

type CentroCustoFluxo = {
  nome: string;
  valor: number;
};

type TituloFluxoConsolidado = FluxoTituloNibo & {
  centrosCusto: CentroCustoFluxo[];
  tituloIds: string[];
};

function consolidarTitulosPorAgendamento(titulos: TituloImportado[]) {
  const consolidados = new Map<string, TituloImportado>();

  for (const titulo of titulos) {
    const agendamento = titulo.agendamento_id?.trim();
    const identidade = agendamento
      ? `agendamento|${normalizar(agendamento)}`
      : [
          "conta",
          titulo.tipo,
          titulo.vencimento,
          normalizar(titulo.pessoa ?? ""),
          normalizar(titulo.descricao ?? ""),
          normalizar(titulo.categoria_nibo ?? ""),
        ].join("|");
    const chave = `${titulo.tipo}|${identidade}`;
    const atual = consolidados.get(chave);
    if (!atual) {
      consolidados.set(chave, {
        ...titulo,
        valor: Math.abs(titulo.valor),
        hash: `titulo|consolidado|${identidade}|tipo:${titulo.tipo}`,
      });
      continue;
    }

    const centros = new Set(
      [atual.centro_custo, titulo.centro_custo]
        .flatMap((centro) => centro.split(" • "))
        .map((centro) => centro.trim())
        .filter(Boolean),
    );
    atual.valor = Math.round((atual.valor + Math.abs(titulo.valor)) * 100) / 100;
    atual.centro_custo = [...centros].join(" • ");
  }

  return [...consolidados.values()];
}

function consolidarTitulosParaExibicao(titulos: FluxoTituloNibo[]) {
  const consolidados = new Map<string, TituloFluxoConsolidado>();

  for (const titulo of titulos) {
    const manual = titulo.external_source === "manual_fluxo_caixa";
    const chave = manual
      ? `manual|${titulo.id}`
      : [
          titulo.tipo,
          titulo.vencimento.slice(0, 10),
          normalizar(titulo.pessoa ?? ""),
          normalizar(titulo.descricao ?? ""),
          normalizar(titulo.categoria_nibo ?? ""),
        ].join("|");
    const atual = consolidados.get(chave);
    if (!atual) {
      const valor = Math.abs(Number(titulo.valor) || 0);
      consolidados.set(chave, {
        ...titulo,
        valor,
        centrosCusto: [{ nome: titulo.centro_custo?.trim() || "Sem centro de custo", valor }],
        tituloIds: [titulo.id],
      });
      continue;
    }

    const centros = new Set(
      [atual.centro_custo ?? "", titulo.centro_custo ?? ""]
        .flatMap((centro) => centro.split(" • "))
        .map((centro) => centro.trim())
        .filter(Boolean),
    );
    atual.valor =
      Math.round((Number(atual.valor) + Math.abs(Number(titulo.valor) || 0)) * 100) / 100;
    adicionarValorCentroCusto(
      atual.centrosCusto,
      titulo.centro_custo?.trim() || "Sem centro de custo",
      Math.abs(Number(titulo.valor) || 0),
    );
    atual.centro_custo = [...centros].join(" • ");
    atual.tituloIds.push(titulo.id);
  }

  return [...consolidados.values()];
}

type FormularioLancamentoManual = {
  vencimento: string;
  nome: string;
  descricao: string;
  tipo: "recebida" | "paga";
  valor: string;
};

type FormularioEdicaoTitulo = FormularioLancamentoManual & {
  ids: string[];
  categoria: string;
  centrosCusto: CentroCustoFluxo[];
  origemNibo: boolean;
};

type BancoPreConfigurado = {
  id: string;
  nome: string;
  imagemUrl: string | undefined;
};

const bancosPreConfigurados: BancoPreConfigurado[] = [
  {
    id: "conta-simples",
    nome: "Conta Simples",
    imagemUrl: "/contasimples.png",
  },
  {
    id: "sicredi",
    nome: "Sicredi",
    imagemUrl: "/sicredi.jpg",
  },
  {
    id: "pagbank",
    nome: "PagBank",
    imagemUrl: "/pagbank.png",
  },
  {
    id: "bradesco",
    nome: "Bradesco",
    imagemUrl: "/bradesco.jpg",
  },
  {
    id: "itau",
    nome: "Itau",
    imagemUrl: "/itau.png",
  },
  {
    id: "banco-do-brasil",
    nome: "Banco do Brasil",
    imagemUrl: "/bancobrasil.jpg",
  },
  {
    id: "nubank",
    nome: "Nubank",
    imagemUrl: "/nubank.png",
  },
  {
    id: "banrisul",
    nome: "Banrisul",
    imagemUrl: "/banrisul.jpg",
  },
  {
    id: "inter",
    nome: "Inter Empresas",
    imagemUrl: "/inter.png",
  },
  {
    id: "santander",
    nome: "Santander",
    imagemUrl: "/santander.png",
  },
  {
    id: "caixa-eletronica",
    nome: "Caixa Eletrônica",
    imagemUrl: "/caixa.jpg",
  },
  {
    id: "ton",
    nome: "Ton",
    imagemUrl: "/ton.png",
  },
  {
    id: "c6bank",
    nome: "C6 Bank",
    imagemUrl: "/c6bank.jpg",
  },
  {
    id: "inifity-pay",
    nome: "Infinity Pay",
    imagemUrl: "/infiniti.png",
  },
  {
    id: "picpay",
    nome: "PicPay",
    imagemUrl: "/picpay.png",
  },
];

function FluxoCaixaPage() {
  const queryClient = useQueryClient();
  const mutateData = useServerFn(mutateFinancialData);
  const importarServidor = useServerFn(importarManual);
  const sincronizarFluxoNiboServidor = useServerFn(sincronizarFluxoNiboApi);
  const { empresaId, centroCusto, ano, mes } = useApp();
  const { data: empresa } = useEmpresaAtual(empresaId);
  const hoje = hojeISO();
  const semana = semanaAtual(hoje);
  const [periodo, setPeriodo] = useState<PeriodoFluxo>("semana_atual");
  const [inicioPersonalizado, setInicioPersonalizado] = useState(semana.inicio);
  const [fimPersonalizado, setFimPersonalizado] = useState(semana.fim);
  const [tipoFiltro, setTipoFiltro] = useState<TipoFiltro>("todos");
  const [busca, setBusca] = useState("");
  const [contasSelecionadas, setContasSelecionadas] = useState<string[]>([]);
  const [contasRestauradas, setContasRestauradas] = useState(false);
  const [saldosEditados, setSaldosEditados] = useState<Record<string, string>>({});
  const [saldosPendentes, setSaldosPendentes] = useState<Record<string, true>>({});
  const [saldosSalvando, setSaldosSalvando] = useState<Record<string, true>>({});
  const [seletorBancosAberto, setSeletorBancosAberto] = useState(false);
  const [outroBancoAberto, setOutroBancoAberto] = useState(false);
  const [nomeOutroBanco, setNomeOutroBanco] = useState("");
  const [lancamentoManualAberto, setLancamentoManualAberto] = useState(false);
  const [lancamentoManual, setLancamentoManual] = useState<FormularioLancamentoManual>(() =>
    criarFormularioLancamentoManual(hoje),
  );
  const [tituloEmEdicao, setTituloEmEdicao] = useState<FormularioEdicaoTitulo | null>(null);
  const lateralFluxoRef = useRef<HTMLElement | null>(null);
  const inputImportacaoFluxoRef = useRef<HTMLInputElement | null>(null);
  const saldosPersistidosRef = useRef<Record<string, number>>({});
  const [alturaLateralFluxo, setAlturaLateralFluxo] = useState(0);
  const [arquivosFluxo, setArquivosFluxo] = useState<File[]>([]);
  const [titulosImportacaoFluxo, setTitulosImportacaoFluxo] = useState<TituloImportado[]>([]);
  const [lendoImportacaoFluxo, setLendoImportacaoFluxo] = useState(false);
  const [arrastandoImportacaoFluxo, setArrastandoImportacaoFluxo] = useState(false);
  const [exclusaoFluxoAberta, setExclusaoFluxoAberta] = useState(false);
  const [historicoAberto, setHistoricoAberto] = useState(false);
  const [titulosSelecionados, setTitulosSelecionados] = useState<string[]>([]);
  const [portalImpressaoPronto, setPortalImpressaoPronto] = useState(false);

  const range = useMemo(
    () => rangePeriodo(periodo, hoje, inicioPersonalizado, fimPersonalizado),
    [periodo, hoje, inicioPersonalizado, fimPersonalizado],
  );
  const { data: titulos = [], isLoading: carregandoTitulos } = useFluxoTitulosNibo(
    empresaId,
    range.inicio,
    range.fim,
  );
  const { data: titulosVencidos = [] } = useFluxoTitulosReceberVencidos(empresaId, hoje);
  const { data: titulosPagarVencidos = [] } = useFluxoTitulosPagarVencidos(empresaId, hoje);
  const { data: contas = [], isLoading: carregandoContas } = useFluxoContasBancarias(empresaId);
  const { data: saldos = [] } = useFluxoSaldosBancarios(empresaId);
  const { data: checklist = [] } = useFluxoChecklistPagamentos(empresaId);
  const { data: historicoSync = [], isLoading: carregandoHistorico } =
    useNiboSyncHistorico(empresaId);
  const carregando = carregandoTitulos || carregandoContas;

  useEffect(() => setPortalImpressaoPronto(true), []);

  const importarTitulosFluxo = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      if (!titulosImportacaoFluxo.length)
        throw new Error("Selecione uma planilha de contas a pagar ou a receber.");
      return importarServidor({
        data: {
          empresaId,
          arquivoNome: arquivosFluxo.map((arquivo) => arquivo.name).join(", ") || "arquivo",
          modo: "titulos",
          titulos: titulosImportacaoFluxo,
        },
      });
    },
    onSuccess: ({ inseridos, ignorados }) => {
      toast.success(
        `${inseridos} título(s) em aberto importado(s).${ignorados ? ` ${ignorados} duplicado(s) ignorado(s).` : ""}`,
      );
      setArquivosFluxo([]);
      setTitulosImportacaoFluxo([]);
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos"] });
      queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Falha ao importar títulos."),
  });

  const sincronizarTitulosNibo = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      return sincronizarFluxoNiboServidor({ data: { empresaId } });
    },
    onSuccess: async (resultado) => {
      const pagas = resultado.pagas;
      const recebidas = resultado.recebidas;
      const novas = (pagas?.novas ?? 0) + (recebidas?.novas ?? 0);
      const removidas = (pagas?.removidas ?? 0) + (recebidas?.removidas ?? 0);
      if (resultado.status === "success") {
        if (novas > 0) {
          toast.success(
            `${novas} conta(s) a pagar ou a receber encontrada(s) e adicionada(s).${removidas ? ` ${removidas} conta(s) encerrada(s) removida(s).` : ""}`,
          );
        } else {
          toast.info(
            `Nenhuma conta nova encontrada.${removidas ? ` ${removidas} conta(s) encerrada(s) removida(s).` : ""}`,
          );
        }
      } else {
        toast.warning(`Sincronizacao parcial: ${resultado.erros.join(" | ")}`);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-checklist-pagamentos"] }),
        queryClient.invalidateQueries({ queryKey: ["nibo-sync-historico", empresaId] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Falha ao sincronizar com o Nibo."),
  });

  const excluirTitulosFluxo = useMutation({
    mutationFn: async (filtro: { ids?: string[]; tipo?: "paga" | "recebida" }) => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      return mutateData({
        data: { action: "deleteFluxoTitulos", empresaId, ...filtro },
      });
    },
    onSuccess: async () => {
      toast.success("Títulos excluídos do Fluxo de Caixa.");
      setTitulosSelecionados([]);
      setExclusaoFluxoAberta(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos"] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-checklist-pagamentos"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir os títulos."),
  });

  const salvarSaldoConta = useMutation({
    mutationFn: async ({ contaId, saldo }: { contaId: string; saldo: number }) => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      return mutateData({
        data: { action: "saveSaldos", empresaId, saldos: [{ contaId, saldo }] },
      });
    },
    onSuccess: async (_, { contaId, saldo }) => {
      saldosPersistidosRef.current[contaId] = saldo;
      if (empresaId) removerSaldoPendenteFluxo(empresaId, contaId);
      setSaldosPendentes((atuais) => {
        const proximos = { ...atuais };
        delete proximos[contaId];
        return proximos;
      });
      await queryClient.invalidateQueries({ queryKey: ["fluxo-saldos-bancarios", empresaId] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar o saldo."),
  });

  const criarOutroBanco = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      const nome = nomeOutroBanco.trim();
      if (!nome) throw new Error("Informe o nome do banco ou da conta.");

      const existente = contasPorNome.get(normalizar(nome));
      if (existente) return existente;

      return mutateData({
        data: { action: "createConta", empresaId, nome, imagemUrl: null },
      });
    },
    onSuccess: async (conta) => {
      if (conta?.["id"]) {
        const contaId = String(conta["id"]);
        setContasSelecionadas((atuais) => [...new Set([...atuais, contaId])]);
        setSaldosEditados((atuais) => ({
          ...atuais,
          [contaId]: atuais[contaId] ?? formatarCampoMonetario(0),
        }));
      }
      setNomeOutroBanco("");
      setOutroBancoAberto(false);
      await queryClient.invalidateQueries({
        queryKey: ["fluxo-contas-bancarias", empresaId],
      });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Nao foi possivel criar o banco."),
  });

  async function selecionarPlanilhasFluxo(files: File[]) {
    const validos = files.filter((file) => /\.(xlsx|xls|csv)$/i.test(file.name));
    setArquivosFluxo(validos);
    setTitulosImportacaoFluxo([]);
    if (!validos.length) {
      if (files.length) toast.error("Use apenas planilhas Excel ou CSV do NIBO.");
      return;
    }

    setLendoImportacaoFluxo(true);
    try {
      const resultados = await Promise.all(
        validos.map(async (file) => ({
          file,
          resultado: await parseArquivoNibo(file, competenciaDate(ano, mes)),
        })),
      );
      const erros = resultados.flatMap(({ file, resultado }) =>
        resultado.erros.map((erro) => `${file.name}: ${erro}`),
      );
      const titulos = consolidarTitulosPorAgendamento(
        resultados.flatMap(({ resultado }) =>
          resultado.titulos
            .filter(
              (titulo) =>
                titulo.tipo === "paga" ||
                !["pago", "recebido", "cancelado"].includes(titulo.status),
            )
            .map((titulo) =>
              titulo.tipo === "paga"
                ? {
                    ...titulo,
                    status: titulo.vencimento < hoje ? "vencido" : "aberto",
                  }
                : titulo,
            ),
        ),
      ).map((titulo) => ({
        ...titulo,
        hash: `fluxo_caixa|${titulo.hash}`,
        external_source: "fluxo_caixa",
      }));
      setTitulosImportacaoFluxo(titulos);
      if (erros.length) toast.error(erros[0]);
      else if (titulos.length)
        toast.success(`${titulos.length} título(s) em aberto pronto(s) para importar.`);
      else if (!erros.length) toast.error("A planilha não possui títulos em aberto para importar.");
    } catch {
      toast.error("Não foi possível ler a planilha. Verifique se é uma exportação do NIBO.");
    } finally {
      setLendoImportacaoFluxo(false);
    }
  }

  const saldosPorConta = useMemo(
    () => new Map(saldos.map((saldo) => [saldo.conta_id, saldo])),
    [saldos],
  );
  const contasPorNome = useMemo(
    () => new Map(contas.map((conta) => [normalizar(conta.nome), conta])),
    [contas],
  );
  const bancosDisponiveis = useMemo(() => {
    const preConfigurados = new Set(bancosPreConfigurados.map((banco) => normalizar(banco.nome)));
    const personalizados = contas
      .filter((conta) => !preConfigurados.has(normalizar(conta.nome)))
      .map((conta) => ({
        id: `personalizado-${conta.id}`,
        nome: conta.nome,
        imagemUrl: conta.imagem_url ?? undefined,
      }));
    return [...bancosPreConfigurados, ...personalizados];
  }, [contas]);
  const checklistPorTitulo = useMemo(
    () => new Map(checklist.map((item) => [item.titulo_id, item])),
    [checklist],
  );

  useEffect(() => {
    setContasSelecionadas([]);
    setContasRestauradas(false);
    setSaldosEditados({});
    setSaldosPendentes({});
    setSaldosSalvando({});
    saldosPersistidosRef.current = {};
  }, [empresaId]);

  useEffect(() => {
    const saldosLocais = empresaId ? lerSaldosPendentesFluxo(empresaId) : {};
    setSaldosEditados((atuais) => {
      const proximos = { ...atuais };
      for (const conta of contas) {
        const saldoPersistido = Number(saldosPorConta.get(conta.id)?.saldo ?? 0);
        saldosPersistidosRef.current[conta.id] = saldoPersistido;
        const saldoLocal = saldosLocais[conta.id];
        proximos[conta.id] = formatarCampoMonetario(saldoLocal ?? saldoPersistido);
      }
      return proximos;
    });
    const pendentesLocais = contas.filter((conta) => {
      const saldoLocal = saldosLocais[conta.id];
      const saldoPersistido = Number(saldosPorConta.get(conta.id)?.saldo ?? 0);
      return saldoLocal !== undefined && saldoLocal !== saldoPersistido;
    });
    if (pendentesLocais.length) {
      setSaldosPendentes((atuais) => ({
        ...atuais,
        ...Object.fromEntries(pendentesLocais.map((conta) => [conta.id, true as const])),
      }));
    }
  }, [contas, empresaId, saldosPorConta]);

  useEffect(() => {
    if (contasRestauradas || !empresaId || contas.length === 0) return;
    const contasDisponiveis = new Set(contas.map((conta) => conta.id));
    const salvas = lerContasSelecionadasFluxo(empresaId);
    const comSaldo = saldos
      .filter((saldo) => contasDisponiveis.has(saldo.conta_id) && Number(saldo.saldo) !== 0)
      .map((saldo) => saldo.conta_id);
    const selecionadas = salvas
      ? salvas.filter((contaId) => contasDisponiveis.has(contaId))
      : comSaldo;

    setContasSelecionadas([...new Set(selecionadas)]);
    setContasRestauradas(true);
  }, [contas, contasRestauradas, empresaId, saldos]);

  useEffect(() => {
    if (!empresaId || !contasRestauradas) return;
    salvarContasSelecionadasFluxo(empresaId, contasSelecionadas);
  }, [contasRestauradas, contasSelecionadas, empresaId]);

  useEffect(() => {
    if (!empresaId) return;
    const idsPendentes = Object.keys(saldosPendentes).filter((contaId) =>
      contasSelecionadas.includes(contaId),
    );
    if (idsPendentes.length === 0) return;

    const linhasSaldo = idsPendentes
      .map((contaId) => ({
        empresa_id: empresaId,
        conta_id: contaId,
        saldo: numeroDoCampo(saldosEditados[contaId] ?? "0"),
      }))
      .filter((linha) => saldosPersistidosRef.current[linha.conta_id] !== linha.saldo);

    if (linhasSaldo.length === 0) {
      setSaldosPendentes((atuais) => {
        const proximos = { ...atuais };
        for (const id of idsPendentes) delete proximos[id];
        return proximos;
      });
      return;
    }

    const timeout = window.setTimeout(async () => {
      const ids = linhasSaldo.map((linha) => linha.conta_id);
      setSaldosSalvando((atuais) => ({
        ...atuais,
        ...Object.fromEntries(ids.map((id) => [id, true])),
      }));

      try {
        await mutateData({
          data: {
            action: "saveSaldos",
            empresaId,
            saldos: linhasSaldo.map((linha) => ({ contaId: linha.conta_id, saldo: linha.saldo })),
          },
        });
      } catch {
        toast.error("Nao foi possivel salvar os saldos automaticamente.");
        setSaldosSalvando((atuais) => {
          const proximos = { ...atuais };
          for (const id of ids) delete proximos[id];
          return proximos;
        });
        return;
      }

      for (const linha of linhasSaldo) {
        saldosPersistidosRef.current[linha.conta_id] = linha.saldo;
        removerSaldoPendenteFluxo(empresaId, linha.conta_id);
      }
      setSaldosPendentes((atuais) => {
        const proximos = { ...atuais };
        for (const id of ids) delete proximos[id];
        return proximos;
      });
      setSaldosSalvando((atuais) => {
        const proximos = { ...atuais };
        for (const id of ids) delete proximos[id];
        return proximos;
      });
      await queryClient.invalidateQueries({ queryKey: ["fluxo-saldos-bancarios", empresaId] });
    }, 800);

    return () => window.clearTimeout(timeout);
  }, [contasSelecionadas, empresaId, queryClient, saldosEditados, saldosPendentes]);

  useEffect(() => {
    const lateral = lateralFluxoRef.current;
    if (!lateral) return;

    const atualizarAltura = () => {
      setAlturaLateralFluxo(Math.ceil(lateral.getBoundingClientRect().height));
    };

    atualizarAltura();
    window.addEventListener("resize", atualizarAltura);

    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", atualizarAltura);
    }

    const observer = new ResizeObserver(atualizarAltura);
    observer.observe(lateral);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", atualizarAltura);
    };
  }, [carregando, empresaId]);

  const saldoDisponivel = useMemo(
    () =>
      contasSelecionadas.reduce(
        (total, contaId) => total + numeroDoCampo(saldosEditados[contaId] ?? "0"),
        0,
      ),
    [contasSelecionadas, saldosEditados],
  );
  const contasExibidas = useMemo(
    () =>
      contasSelecionadas
        .map((contaId) => contas.find((conta) => conta.id === contaId))
        .filter((conta): conta is FluxoContaBancaria => !!conta),
    [contas, contasSelecionadas],
  );

  const linhas = useMemo(() => {
    const textoBusca = normalizar(busca);
    const titulosCentro = consolidarTitulosParaExibicao(
      filtrarLancamentosPorCentroCusto(titulos, centroCusto),
    );
    const linhasTitulos: LinhaFluxo[] = titulosCentro.map((titulo) => {
      const tipoTitulo = tipoProjetadoTitulo(titulo);
      const valor = Math.abs(Number(titulo.valor) || 0);
      const vencimento = titulo.vencimento.slice(0, 10);

      return {
        id: titulo.id,
        origem: titulo.external_source === "manual_fluxo_caixa" ? "manual" : "titulo",
        titulo,
        tituloIds: titulo.tituloIds,
        dataProjetada: vencimento,
        vencimento,
        nome: titulo.pessoa?.trim() || "Sem nome",
        descricao: formatarDescricao(titulo.descricao),
        subdescricao: titulo.centro_custo?.trim()
          ? `Centros: ${titulo.centro_custo.trim()}`
          : titulo.categoria_nibo?.trim() || "Nao classificado",
        categoria: titulo.categoria_nibo?.trim() || "Nao classificado",
        identificadorNibo: titulo.external_id || titulo.hash || titulo.id,
        centrosCusto: titulo.centrosCusto,
        recebimento: tipoTitulo === "recebida" ? valor : 0,
        pagamento: tipoTitulo === "paga" ? valor : 0,
        saldoProjetado: 0,
      };
    });
    const base = linhasTitulos
      .filter((linha) => linha.dataProjetada >= range.inicio && linha.dataProjetada <= range.fim)
      .filter((linha) => {
        if (tipoFiltro === "recebimentos") return linha.recebimento > 0;
        if (tipoFiltro === "pagamentos") return linha.pagamento > 0;
        return true;
      })
      .filter((linha) => {
        if (!textoBusca) return true;
        return normalizar(`${linha.nome} ${linha.descricao}`).includes(textoBusca);
      })
      .sort((a, b) => {
        const data = a.dataProjetada.localeCompare(b.dataProjetada);
        if (data !== 0) return data;
        const vencimento = a.vencimento.localeCompare(b.vencimento);
        if (vencimento !== 0) return vencimento;
        return a.id.localeCompare(b.id);
      });

    let saldo = saldoDisponivel;
    return base.map((linha) => {
      saldo += linha.recebimento - linha.pagamento;
      return { ...linha, saldoProjetado: saldo };
    });
  }, [busca, centroCusto, range, saldoDisponivel, tipoFiltro, titulos]);

  const resumo = useMemo(() => resumirFluxo(linhas, saldoDisponivel), [linhas, saldoDisponivel]);
  const alertas = useMemo(() => calcularAlertas(linhas), [linhas]);
  const serieSaldo = useMemo(
    () => montarSerieSaldo(linhas, saldoDisponivel, range.inicio, range.fim),
    [linhas, range.fim, range.inicio, saldoDisponivel],
  );
  const inadimplentes = useMemo(
    () => montarInadimplentes(filtrarLancamentosPorCentroCusto(titulosVencidos, centroCusto), hoje),
    [centroCusto, titulosVencidos, hoje],
  );
  const pagamentosAtrasados = useMemo(
    () =>
      montarPagamentosAtrasados(
        filtrarLancamentosPorCentroCusto(titulosPagarVencidos, centroCusto),
        hoje,
      ),
    [centroCusto, titulosPagarVencidos, hoje],
  );
  const periodoLabel = labelPeriodo(range.inicio, range.fim);
  const estiloAlturaProjecao = alturaLateralFluxo
    ? ({ "--altura-projecao": `${alturaLateralFluxo}px` } as CSSProperties)
    : undefined;
  const dataPadraoLancamentoManual =
    hoje >= range.inicio && hoje <= range.fim ? hoje : range.inicio;

  const criarLancamentoManual = useMutation({
    mutationFn: async () => {
      if (!empresaId) throw new Error("Selecione uma empresa.");
      const vencimento = lancamentoManual.vencimento;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) {
        throw new Error("Informe o vencimento.");
      }

      const nome = lancamentoManual.nome.trim();
      if (!nome) throw new Error("Informe o nome.");

      const valor = Math.abs(numeroDoCampo(lancamentoManual.valor));
      if (valor <= 0) throw new Error("Informe um valor maior que zero.");

      const descricao =
        lancamentoManual.descricao.trim() ||
        (lancamentoManual.tipo === "paga" ? "Conta a pagar manual" : "Conta a receber manual");
      const criadoEm = new Date().toISOString();
      const externalId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      await mutateData({
        data: {
          action: "createTituloManual",
          empresaId,
          titulo: {
            tipo: lancamentoManual.tipo,
            vencimento,
            competencia: competenciaDoVencimento(vencimento),
            descricao: descricao.slice(0, 500),
            categoria:
              lancamentoManual.tipo === "paga"
                ? "Manual - Contas a pagar"
                : "Manual - Contas a receber",
            pessoa: nome.slice(0, 180),
            valor,
            hash: `manual|${empresaId}|${externalId}`,
            externalId,
            payload: { origem: "manual_fluxo_caixa", criado_em: criadoEm },
          },
        },
      });
    },
    onSuccess: async () => {
      toast.success("Lancamento manual incluido.");
      setLancamentoManualAberto(false);
      setLancamentoManual(criarFormularioLancamentoManual(dataPadraoLancamentoManual));
      await queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo", empresaId] });
      await queryClient.invalidateQueries({
        queryKey: ["fluxo-titulos-pagar-vencidos", empresaId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["fluxo-titulos-receber-vencidos", empresaId],
      });
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : "Nao foi possivel incluir o lancamento."),
  });

  const editarTituloFluxo = useMutation({
    mutationFn: async () => {
      if (!empresaId || !tituloEmEdicao) throw new Error("Selecione um titulo.");
      const valor = Math.abs(numeroDoCampo(tituloEmEdicao.valor));
      if (valor <= 0) throw new Error("Informe um valor maior que zero.");
      return mutateData({
        data: {
          action: "updateFluxoTitulo",
          empresaId,
          ids: tituloEmEdicao.ids,
          titulo: {
            tipo: tituloEmEdicao.tipo,
            vencimento: tituloEmEdicao.vencimento,
            pessoa: tituloEmEdicao.nome,
            descricao: tituloEmEdicao.descricao,
            categoria: tituloEmEdicao.categoria,
            valor,
          },
        },
      });
    },
    onSuccess: async () => {
      toast.success("Lancamento atualizado.");
      setTituloEmEdicao(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-nibo", empresaId] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-pagar-vencidos", empresaId] }),
        queryClient.invalidateQueries({ queryKey: ["fluxo-titulos-receber-vencidos", empresaId] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Nao foi possivel editar o lancamento."),
  });

  function abrirEdicaoTitulo(linha: LinhaFluxo) {
    setTituloEmEdicao({
      ids: linha.tituloIds,
      vencimento: linha.vencimento,
      nome: linha.nome,
      descricao: linha.titulo?.descricao?.trim() || linha.descricao,
      categoria: linha.categoria === "Nao classificado" ? "" : linha.categoria,
      tipo: linha.recebimento > 0 ? "recebida" : "paga",
      valor: formatarCampoMonetario(String(linha.recebimento || linha.pagamento)),
      centrosCusto: linha.centrosCusto,
      origemNibo: linha.titulo?.external_source !== "manual_fluxo_caixa",
    });
  }

  function atualizarTituloEmEdicao<K extends keyof FormularioEdicaoTitulo>(
    campo: K,
    valor: FormularioEdicaoTitulo[K],
  ) {
    setTituloEmEdicao((atual) => (atual ? { ...atual, [campo]: valor } : atual));
  }

  function abrirLancamentoManual(aberto: boolean) {
    setLancamentoManualAberto(aberto);
    if (aberto) {
      setLancamentoManual(criarFormularioLancamentoManual(dataPadraoLancamentoManual));
    }
  }

  function atualizarLancamentoManual<K extends keyof FormularioLancamentoManual>(
    campo: K,
    valor: FormularioLancamentoManual[K],
  ) {
    setLancamentoManual((atual) => ({ ...atual, [campo]: valor }));
  }

  function alterarPeriodo(novoPeriodo: PeriodoFluxo) {
    if (novoPeriodo === "personalizado" && periodo !== "personalizado") {
      setInicioPersonalizado(range.inicio);
      setFimPersonalizado(range.fim);
    }
    setPeriodo(novoPeriodo);
  }

  function alterarInicioPersonalizado(novoInicio: string) {
    if (!novoInicio) return;
    setInicioPersonalizado(novoInicio);
    if (novoInicio > fimPersonalizado) setFimPersonalizado(novoInicio);
  }

  function alterarFimPersonalizado(novoFim: string) {
    if (!novoFim) return;
    setFimPersonalizado(novoFim);
    if (novoFim < inicioPersonalizado) setInicioPersonalizado(novoFim);
  }

  async function selecionarBanco(banco: BancoPreConfigurado) {
    if (!empresaId) return;
    const existente = contasPorNome.get(normalizar(banco.nome));
    if (existente) {
      setContasSelecionadas((atuais) =>
        atuais.includes(existente.id)
          ? atuais.filter((id) => id !== existente.id)
          : [...atuais, existente.id],
      );
      return;
    }

    const data = await mutateData({
      data: { action: "createConta", empresaId, nome: banco.nome, imagemUrl: banco.imagemUrl },
    });
    if (data?.["id"]) {
      const contaId = String(data["id"]);
      setContasSelecionadas((atuais) => [...new Set([...atuais, contaId])]);
      setSaldosEditados((atuais) => ({ ...atuais, [contaId]: formatarCampoMonetario(0) }));
    }
    await queryClient.invalidateQueries({ queryKey: ["fluxo-contas-bancarias", empresaId] });
  }

  function atualizarSaldoConta(contaId: string, valor: string) {
    const valorFormatado = formatarDigitacaoMonetaria(valor);
    setSaldosEditados((atuais) => ({
      ...atuais,
      [contaId]: valorFormatado,
    }));
    if (empresaId) salvarSaldoPendenteFluxo(empresaId, contaId, numeroDoCampo(valorFormatado));
    setSaldosPendentes((atuais) => ({ ...atuais, [contaId]: true }));
  }

  function confirmarSaldoConta(contaId: string) {
    const saldo = numeroDoCampo(saldosEditados[contaId] ?? "0");
    setSaldosEditados((atuais) => ({
      ...atuais,
      [contaId]: formatarCampoMonetario(saldo),
    }));
    if (saldosPersistidosRef.current[contaId] !== saldo) {
      salvarSaldoConta.mutate({ contaId, saldo });
    }
  }

  function imprimirFluxoCaixa() {
    const tituloAnterior = document.title;
    const limparImpressao = () => {
      document.body.classList.remove("print-fluxo-caixa");
      document.title = tituloAnterior;
      window.removeEventListener("afterprint", limparImpressao);
    };

    document.title = `Fluxo de Caixa - ${empresa?.nome ?? "Empresa"} - ${periodoLabel}`;
    document.body.classList.add("print-fluxo-caixa");
    window.addEventListener("afterprint", limparImpressao);
    window.print();
  }

  return (
    <>
      <TopBar
        titulo="Fluxo de Caixa"
        descricao={`${empresa?.nome ?? "Selecione uma empresa"} - projecao ${periodoLabel}`}
        mostrarFiltrosData={false}
      />
      <main className="space-y-5 p-6">
        {!empresaId ? (
          <SemEmpresa />
        ) : carregando ? (
          <SemDados mensagem="Carregando fluxo de caixa..." />
        ) : (
          <>
            <div className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <SeletorBancos
                  aberto={seletorBancosAberto}
                  bancos={bancosDisponiveis}
                  contasPorNome={contasPorNome}
                  contasSelecionadas={contasSelecionadas}
                  onAberto={setSeletorBancosAberto}
                  onSelecionar={selecionarBanco}
                  onOutro={() => {
                    setSeletorBancosAberto(false);
                    setOutroBancoAberto(true);
                  }}
                />
                <Dialog open={outroBancoAberto} onOpenChange={setOutroBancoAberto}>
                  <DialogContent className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle>Adicionar outro banco</DialogTitle>
                    </DialogHeader>
                    <form
                      className="space-y-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        criarOutroBanco.mutate();
                      }}
                    >
                      <div className="space-y-1.5">
                        <Label htmlFor="nome-outro-banco">Nome do banco ou da conta</Label>
                        <Input
                          id="nome-outro-banco"
                          value={nomeOutroBanco}
                          onChange={(event) => setNomeOutroBanco(event.target.value)}
                          placeholder="Ex.: Sicredi de Pelotas"
                          maxLength={160}
                          autoFocus
                        />
                      </div>
                      <DialogFooter>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setOutroBancoAberto(false)}
                        >
                          Cancelar
                        </Button>
                        <Button
                          type="submit"
                          disabled={criarOutroBanco.isPending || !nomeOutroBanco.trim()}
                        >
                          {criarOutroBanco.isPending && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          )}
                          Adicionar
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => sincronizarTitulosNibo.mutate()}
                    disabled={sincronizarTitulosNibo.isPending}
                  >
                    <RefreshCw
                      className={cn("h-4 w-4", sincronizarTitulosNibo.isPending && "animate-spin")}
                    />
                    {sincronizarTitulosNibo.isPending ? "Sincronizando..." : "Sincronizar NIBO"}
                  </Button>
                  <input
                    ref={inputImportacaoFluxoRef}
                    className="sr-only"
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    multiple
                    onChange={(event) => {
                      selecionarPlanilhasFluxo(Array.from(event.target.files ?? []));
                      event.target.value = "";
                    }}
                  />
                  <Button
                    size="sm"
                    variant={arrastandoImportacaoFluxo ? "default" : "outline"}
                    className="min-w-44"
                    onClick={() => inputImportacaoFluxoRef.current?.click()}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setArrastandoImportacaoFluxo(true);
                    }}
                    onDragLeave={() => setArrastandoImportacaoFluxo(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setArrastandoImportacaoFluxo(false);
                      selecionarPlanilhasFluxo(Array.from(event.dataTransfer.files));
                    }}
                    disabled={lendoImportacaoFluxo || importarTitulosFluxo.isPending}
                  >
                    {lendoImportacaoFluxo ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )}
                    {lendoImportacaoFluxo
                      ? "Lendo planilha..."
                      : arrastandoImportacaoFluxo
                        ? "Solte para importar"
                        : "Importar NIBO"}
                  </Button>
                  {titulosImportacaoFluxo.length > 0 && (
                    <Button
                      size="sm"
                      onClick={() => importarTitulosFluxo.mutate()}
                      disabled={importarTitulosFluxo.isPending}
                    >
                      {importarTitulosFluxo.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="h-4 w-4" />
                      )}
                      Confirmar {titulosImportacaoFluxo.length}
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {contasExibidas.map((conta) => (
                  <CardConta
                    key={conta.id}
                    conta={conta}
                    valor={saldosEditados[conta.id] ?? "0"}
                    selecionada={contasSelecionadas.includes(conta.id)}
                    atualizadoEm={saldosPorConta.get(conta.id)?.informado_em}
                    salvando={!!saldosSalvando[conta.id]}
                    onSelecionar={(checked) =>
                      setContasSelecionadas((atuais) =>
                        checked
                          ? [...new Set([...atuais, conta.id])]
                          : atuais.filter((id) => id !== conta.id),
                      )
                    }
                    onValor={(valor) => atualizarSaldoConta(conta.id, valor)}
                    onConfirmar={() => confirmarSaldoConta(conta.id)}
                  />
                ))}
                <KpiFluxo
                  titulo="Saldo total disponivel"
                  valor={saldoDisponivel}
                  icone={Wallet}
                  tom="positivo"
                />
                <KpiFluxo
                  titulo="Saldo projetado do periodo"
                  valor={resumo.saldoFinal}
                  icone={ClipboardCheck}
                  tom={resumo.saldoFinal >= saldoDisponivel ? "positivo" : "negativo"}
                />
              </div>
            </div>

            <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-h-0 xl:h-[var(--altura-projecao)]" style={estiloAlturaProjecao}>
                <Bloco
                  titulo="Projeção de Fluxo de Caixa"
                  className="flex h-full min-h-0 flex-col overflow-hidden [&>div:first-child]:shrink-0 [&>div:last-child]:flex [&>div:last-child]:min-h-0 [&>div:last-child]:flex-1 [&>div:last-child]:flex-col"
                  acoes={
                    <div className="flex flex-wrap items-center gap-2">
                      <Dialog open={lancamentoManualAberto} onOpenChange={abrirLancamentoManual}>
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm">
                            <Plus className="h-4 w-4" />
                            Lancamento manual
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-xl">
                          <DialogHeader>
                            <DialogTitle>Lancamento manual</DialogTitle>
                          </DialogHeader>
                          <form
                            className="space-y-4"
                            onSubmit={(event) => {
                              event.preventDefault();
                              criarLancamentoManual.mutate();
                            }}
                          >
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="space-y-1.5">
                                <Label htmlFor="manual-vencimento">Vencimento</Label>
                                <Input
                                  id="manual-vencimento"
                                  type="date"
                                  value={lancamentoManual.vencimento}
                                  onChange={(event) =>
                                    atualizarLancamentoManual("vencimento", event.target.value)
                                  }
                                  required
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor="manual-tipo">Tipo</Label>
                                <Select
                                  value={lancamentoManual.tipo}
                                  onValueChange={(valor) =>
                                    atualizarLancamentoManual(
                                      "tipo",
                                      valor as FormularioLancamentoManual["tipo"],
                                    )
                                  }
                                >
                                  <SelectTrigger id="manual-tipo">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="paga">Pagamento</SelectItem>
                                    <SelectItem value="recebida">Recebimento</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor="manual-nome">Nome</Label>
                                <Input
                                  id="manual-nome"
                                  value={lancamentoManual.nome}
                                  onChange={(event) =>
                                    atualizarLancamentoManual("nome", event.target.value)
                                  }
                                  maxLength={180}
                                  autoFocus
                                  required
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor="manual-valor">Valor</Label>
                                <Input
                                  id="manual-valor"
                                  value={lancamentoManual.valor}
                                  onChange={(event) =>
                                    atualizarLancamentoManual("valor", event.target.value)
                                  }
                                  onBlur={() =>
                                    atualizarLancamentoManual(
                                      "valor",
                                      formatarCampoMonetario(lancamentoManual.valor),
                                    )
                                  }
                                  inputMode="decimal"
                                  className="tabular"
                                  required
                                />
                              </div>
                              <div className="space-y-1.5 sm:col-span-2">
                                <Label htmlFor="manual-descricao">Descricao</Label>
                                <Input
                                  id="manual-descricao"
                                  value={lancamentoManual.descricao}
                                  onChange={(event) =>
                                    atualizarLancamentoManual("descricao", event.target.value)
                                  }
                                  maxLength={500}
                                />
                              </div>
                            </div>
                            <DialogFooter>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setLancamentoManualAberto(false)}
                              >
                                Cancelar
                              </Button>
                              <Button
                                type="submit"
                                disabled={
                                  criarLancamentoManual.isPending ||
                                  !lancamentoManual.nome.trim() ||
                                  numeroDoCampo(lancamentoManual.valor) <= 0
                                }
                              >
                                {criarLancamentoManual.isPending ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Plus className="h-4 w-4" />
                                )}
                                Incluir
                              </Button>
                            </DialogFooter>
                          </form>
                        </DialogContent>
                      </Dialog>
                      <Dialog
                        open={tituloEmEdicao !== null}
                        onOpenChange={(aberto) => {
                          if (!aberto) setTituloEmEdicao(null);
                        }}
                      >
                        <DialogContent className="max-w-xl">
                          <DialogHeader>
                            <DialogTitle>Editar lancamento</DialogTitle>
                          </DialogHeader>
                          {tituloEmEdicao && (
                            <form
                              className="space-y-4"
                              onSubmit={(event) => {
                                event.preventDefault();
                                editarTituloFluxo.mutate();
                              }}
                            >
                              {tituloEmEdicao.origemNibo && (
                                <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-muted-foreground">
                                  Este titulo veio do Nibo. Uma nova sincronizacao pode substituir
                                  os campos editados pelos dados atuais do Nibo.
                                </div>
                              )}
                              <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                  <Label htmlFor="edicao-vencimento">Vencimento</Label>
                                  <Input
                                    id="edicao-vencimento"
                                    type="date"
                                    value={tituloEmEdicao.vencimento}
                                    onChange={(event) =>
                                      atualizarTituloEmEdicao("vencimento", event.target.value)
                                    }
                                    required
                                  />
                                </div>
                                <div className="space-y-1.5">
                                  <Label htmlFor="edicao-tipo">Tipo</Label>
                                  <Select
                                    value={tituloEmEdicao.tipo}
                                    onValueChange={(valor) =>
                                      atualizarTituloEmEdicao(
                                        "tipo",
                                        valor as FormularioEdicaoTitulo["tipo"],
                                      )
                                    }
                                  >
                                    <SelectTrigger id="edicao-tipo">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="paga">Pagamento</SelectItem>
                                      <SelectItem value="recebida">Recebimento</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                                <div className="space-y-1.5">
                                  <Label htmlFor="edicao-nome">Nome</Label>
                                  <Input
                                    id="edicao-nome"
                                    value={tituloEmEdicao.nome}
                                    onChange={(event) =>
                                      atualizarTituloEmEdicao("nome", event.target.value)
                                    }
                                    maxLength={180}
                                    required
                                  />
                                </div>
                                <div className="space-y-1.5">
                                  <Label htmlFor="edicao-valor">Valor total</Label>
                                  <Input
                                    id="edicao-valor"
                                    value={tituloEmEdicao.valor}
                                    onChange={(event) =>
                                      atualizarTituloEmEdicao("valor", event.target.value)
                                    }
                                    onBlur={() =>
                                      atualizarTituloEmEdicao(
                                        "valor",
                                        formatarCampoMonetario(tituloEmEdicao.valor),
                                      )
                                    }
                                    inputMode="decimal"
                                    className="tabular"
                                    required
                                  />
                                </div>
                                <div className="space-y-1.5 sm:col-span-2">
                                  <Label htmlFor="edicao-descricao">Descricao</Label>
                                  <Input
                                    id="edicao-descricao"
                                    value={tituloEmEdicao.descricao}
                                    onChange={(event) =>
                                      atualizarTituloEmEdicao("descricao", event.target.value)
                                    }
                                    maxLength={500}
                                  />
                                </div>
                                <div className="space-y-1.5 sm:col-span-2">
                                  <Label htmlFor="edicao-categoria">Categoria</Label>
                                  <Input
                                    id="edicao-categoria"
                                    value={tituloEmEdicao.categoria}
                                    onChange={(event) =>
                                      atualizarTituloEmEdicao("categoria", event.target.value)
                                    }
                                    maxLength={240}
                                  />
                                </div>
                              </div>
                              <div className="rounded-md bg-muted/40 px-3 py-2 text-xs">
                                <p className="font-medium">Centros de custo preservados</p>
                                {tituloEmEdicao.centrosCusto.map((centro) => (
                                  <div
                                    key={centro.nome}
                                    className="mt-1 flex justify-between gap-3 text-muted-foreground"
                                  >
                                    <span>{centro.nome}</span>
                                    <span className="tabular">{brl(centro.valor)}</span>
                                  </div>
                                ))}
                              </div>
                              <DialogFooter>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => setTituloEmEdicao(null)}
                                >
                                  Cancelar
                                </Button>
                                <Button
                                  type="submit"
                                  disabled={
                                    editarTituloFluxo.isPending ||
                                    !tituloEmEdicao.nome.trim() ||
                                    numeroDoCampo(tituloEmEdicao.valor) <= 0
                                  }
                                >
                                  {editarTituloFluxo.isPending ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Pencil className="h-4 w-4" />
                                  )}
                                  Salvar alteracoes
                                </Button>
                              </DialogFooter>
                            </form>
                          )}
                        </DialogContent>
                      </Dialog>
                      <Button variant="outline" size="sm" onClick={imprimirFluxoCaixa}>
                        <Printer className="h-4 w-4" />
                        PDF
                      </Button>
                      <Dialog open={historicoAberto} onOpenChange={setHistoricoAberto}>
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm">
                            <Download className="h-4 w-4" />
                            Histórico
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-3xl">
                          <DialogHeader>
                            <DialogTitle>Histórico de sincronizações Nibo</DialogTitle>
                          </DialogHeader>
                          <p className="text-sm text-muted-foreground">
                            Mostra quando a API foi consultada e até qual data os dados foram
                            conferidos.
                          </p>
                          <div className="max-h-[60vh] overflow-y-auto rounded-md border">
                            {carregandoHistorico ? (
                              <div className="flex justify-center p-8">
                                <Loader2 className="h-5 w-5 animate-spin" />
                              </div>
                            ) : historicoSync.length === 0 ? (
                              <p className="p-8 text-center text-sm text-muted-foreground">
                                Nenhuma sincronização registrada.
                              </p>
                            ) : (
                              <table className="w-full text-xs">
                                <thead className="sticky top-0 bg-card">
                                  <tr className="border-b text-muted-foreground">
                                    <th className="p-3 text-left">Sincronização</th>
                                    <th className="p-3 text-left">Tipo</th>
                                    <th className="p-3 text-left">Período consultado</th>
                                    <th className="p-3 text-right">Registros</th>
                                    <th className="p-3 text-right">Status</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {historicoSync.map((item) => (
                                    <tr key={item.id} className="border-b last:border-0">
                                      <td className="p-3">
                                        {dataHoraBR(item.finished_at ?? item.started_at)}
                                      </td>
                                      <td className="p-3">
                                        {item.tipo === "paga"
                                          ? "Contas a pagar"
                                          : "Contas a receber"}
                                      </td>
                                      <td className="p-3 tabular">
                                        {dataBR(item.periodo_inicio)} até {dataBR(item.periodo_fim)}
                                      </td>
                                      <td className="p-3 text-right tabular">
                                        {item.registros_encontrados}
                                      </td>
                                      <td className="p-3 text-right">
                                        <span
                                          className={cn(
                                            "rounded-full px-2 py-1 font-medium",
                                            item.status === "success"
                                              ? "bg-positive-soft text-positive"
                                              : item.status === "failed"
                                                ? "bg-negative-soft text-negative"
                                                : "bg-warning-soft text-warning",
                                          )}
                                        >
                                          {item.status === "success"
                                            ? "Concluída"
                                            : item.status === "failed"
                                              ? "Falhou"
                                              : "Em andamento"}
                                        </span>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                        </DialogContent>
                      </Dialog>
                      <Dialog open={exclusaoFluxoAberta} onOpenChange={setExclusaoFluxoAberta}>
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm">
                            <Trash2 className="h-4 w-4" />
                            Excluir
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl">
                          <DialogHeader>
                            <DialogTitle>Excluir títulos do Fluxo de Caixa</DialogTitle>
                          </DialogHeader>
                          <p className="text-sm text-muted-foreground">
                            Selecione títulos deste período ou apague integralmente um grupo. Essa
                            ação remove somente do FinFlow, não altera o Nibo e não remove
                            lançamentos do DRE.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={excluirTitulosFluxo.isPending}
                              onClick={() => excluirTitulosFluxo.mutate({ tipo: "paga" })}
                            >
                              Excluir tudo a pagar
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={excluirTitulosFluxo.isPending}
                              onClick={() => excluirTitulosFluxo.mutate({ tipo: "recebida" })}
                            >
                              Excluir tudo a receber
                            </Button>
                          </div>
                          <div className="flex items-center justify-between border-b pb-2 text-sm">
                            <span>{titulosSelecionados.length} selecionado(s)</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setTitulosSelecionados(
                                  titulosSelecionados.length === titulos.length
                                    ? []
                                    : titulos.map((titulo) => titulo.id),
                                )
                              }
                            >
                              {titulosSelecionados.length === titulos.length
                                ? "Limpar seleção"
                                : "Selecionar todos"}
                            </Button>
                          </div>
                          <div className="max-h-72 space-y-1 overflow-y-auto">
                            {titulos.length === 0 ? (
                              <p className="py-6 text-center text-sm text-muted-foreground">
                                Nenhum título no período selecionado.
                              </p>
                            ) : (
                              titulos.map((titulo) => (
                                <label
                                  key={titulo.id}
                                  className="flex cursor-pointer items-center gap-3 rounded-md border p-2 text-sm hover:bg-muted/40"
                                >
                                  <Checkbox
                                    checked={titulosSelecionados.includes(titulo.id)}
                                    onCheckedChange={(checked) =>
                                      setTitulosSelecionados((atuais) =>
                                        checked
                                          ? [...new Set([...atuais, titulo.id])]
                                          : atuais.filter((id) => id !== titulo.id),
                                      )
                                    }
                                  />
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium">
                                      {titulo.pessoa || titulo.descricao || "Sem nome"}
                                    </span>
                                    <span className="block truncate text-xs text-muted-foreground">
                                      {dataBR(titulo.vencimento)} · {titulo.descricao}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      "font-medium tabular",
                                      titulo.tipo === "paga" ? "text-negative" : "text-positive",
                                    )}
                                  >
                                    {brl(Math.abs(Number(titulo.valor) || 0))}
                                  </span>
                                </label>
                              ))
                            )}
                          </div>
                          <DialogFooter>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setExclusaoFluxoAberta(false)}
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              disabled={
                                excluirTitulosFluxo.isPending || titulosSelecionados.length === 0
                              }
                              onClick={() =>
                                excluirTitulosFluxo.mutate({ ids: titulosSelecionados })
                              }
                            >
                              {excluirTitulosFluxo.isPending && (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              )}
                              Excluir selecionados
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </div>
                  }
                >
                  <div className="mb-4 grid shrink-0 gap-3 border-b pb-4 sm:grid-cols-2 lg:grid-cols-5">
                    <CampoSelect label="Periodo" value={periodo} onValue={alterarPeriodo}>
                      <SelectItem value="semana_atual">Semana atual</SelectItem>
                      <SelectItem value="proximos_7">Proximos 7 dias</SelectItem>
                      <SelectItem value="proximos_15">Proximos 15 dias</SelectItem>
                      <SelectItem value="proximos_30">Proximos 30 dias</SelectItem>
                      <SelectItem value="personalizado">Personalizado</SelectItem>
                    </CampoSelect>
                    {periodo === "personalizado" && (
                      <>
                        <CampoInput
                          label="Data inicial"
                          type="date"
                          value={inicioPersonalizado}
                          onChange={alterarInicioPersonalizado}
                        />
                        <CampoInput
                          label="Data final"
                          type="date"
                          value={fimPersonalizado}
                          onChange={alterarFimPersonalizado}
                        />
                      </>
                    )}
                    <CampoSelect label="Tipo" value={tipoFiltro} onValue={setTipoFiltro}>
                      <SelectItem value="todos">Todos</SelectItem>
                      <SelectItem value="recebimentos">Recebimentos</SelectItem>
                      <SelectItem value="pagamentos">Pagamentos</SelectItem>
                    </CampoSelect>
                    <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                      <Label className="text-xs font-medium text-muted-foreground">Busca</Label>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          value={busca}
                          onChange={(event) => setBusca(event.target.value)}
                          placeholder="Nome ou descricao"
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {linhas.length === 0 ? (
                    <SemDados mensagem="Nenhum lancamento encontrado para o periodo e filtros atuais." />
                  ) : (
                    <div className="-mx-5 -mb-5 min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
                      <table className="w-full min-w-[760px] text-xs">
                        <thead>
                          <tr className="sticky top-0 z-10 border-b bg-muted/80 text-[10px] normal-case text-muted-foreground backdrop-blur">
                            <th className="px-3 py-1.5 text-left font-medium">Vencimento</th>
                            <th className="px-2 py-1.5 text-left font-medium">Nome</th>
                            <th className="px-2 py-1.5 text-left font-medium">Descricao</th>
                            <th className="px-2 py-1.5 text-right font-medium">Receb.</th>
                            <th className="px-2 py-1.5 text-right font-medium">Pag.</th>
                            <th className="px-3 py-1.5 text-right font-medium">Saldo</th>
                            <th className="w-20 px-2 py-1.5">
                              <span className="sr-only">Acoes</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {linhas.map((linha) => (
                            <tr key={linha.id} className="border-b hover:bg-muted/30">
                              <td className="tabular px-3 py-1.5 text-muted-foreground">
                                {dataBR(linha.vencimento)}
                              </td>
                              <td className="max-w-40 px-2 py-1.5">
                                <span className="block truncate font-medium">{linha.nome}</span>
                              </td>
                              <td className="max-w-52 px-2 py-1.5">
                                <Popover>
                                  <PopoverTrigger asChild>
                                    <button
                                      type="button"
                                      className="block w-full truncate text-left hover:text-primary hover:underline"
                                      aria-label={`Ver centros de custo de ${linha.descricao}`}
                                    >
                                      {linha.descricao}
                                    </button>
                                  </PopoverTrigger>
                                  <PopoverContent align="start" className="w-72 p-0">
                                    <div className="border-b px-3 py-2">
                                      <p className="text-xs font-semibold">Centros de custo</p>
                                      <p className="truncate text-[11px] text-muted-foreground">
                                        {linha.descricao}
                                      </p>
                                    </div>
                                    <div className="max-h-52 overflow-y-auto py-1">
                                      {linha.centrosCusto.map((centro) => (
                                        <div
                                          key={centro.nome}
                                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                                        >
                                          <span className="min-w-0 truncate font-medium">
                                            {centro.nome}
                                          </span>
                                          <span className="shrink-0 tabular text-muted-foreground">
                                            {brl(centro.valor)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </PopoverContent>
                                </Popover>
                                <span className="block truncate text-[10px] text-muted-foreground">
                                  {linha.subdescricao}
                                </span>
                              </td>
                              <td className="tabular px-2 py-1.5 text-right font-medium text-positive">
                                {linha.recebimento ? brl(linha.recebimento) : "-"}
                              </td>
                              <td className="tabular px-2 py-1.5 text-right font-medium text-negative">
                                {linha.pagamento ? brl(linha.pagamento) : "-"}
                              </td>
                              <td
                                className={cn(
                                  "tabular px-3 py-1.5 text-right font-semibold",
                                  linha.saldoProjetado < 0 ? "text-negative" : "text-info",
                                )}
                              >
                                {brl(linha.saldoProjetado)}
                              </td>
                              <td className="px-2 py-1 text-right">
                                <div className="flex items-center justify-end">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    onClick={() => abrirEdicaoTitulo(linha)}
                                    aria-label={`Editar lancamento ${linha.nome}`}
                                    title="Editar lancamento"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-negative hover:bg-negative-soft hover:text-negative"
                                    disabled={excluirTitulosFluxo.isPending}
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          `Excluir o lancamento de ${linha.nome} somente do FinFlow? Nenhum dado será excluído do Nibo.`,
                                        )
                                      ) {
                                        excluirTitulosFluxo.mutate({ ids: linha.tituloIds });
                                      }
                                    }}
                                    aria-label={`Excluir lancamento ${linha.nome}`}
                                    title="Excluir somente do FinFlow"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="bg-card px-3 py-2 text-[11px] text-muted-foreground">
                        Mostrando {linhas.length} lancamentos - recalculo automatico por vencimento.
                      </div>
                    </div>
                  )}
                </Bloco>
              </div>

              <aside ref={lateralFluxoRef} className="space-y-4 self-start">
                <ResumoPeriodo resumo={resumo} />
                <PanoramaAtrasos
                  titulo="Panorama de inadimplentes"
                  nomeColuna="Cliente"
                  vazio="Nao ha recebimentos vencidos."
                  totalRotulo="Total em atraso"
                  itens={inadimplentes}
                />
                <PanoramaAtrasos
                  titulo="Pagamentos em atraso"
                  nomeColuna="Fornecedor"
                  vazio="Nao ha pagamentos vencidos."
                  totalRotulo="Total vencido"
                  itens={pagamentosAtrasados}
                />
                <Bloco titulo="Alertas automaticos">
                  <dl className="space-y-3 text-sm">
                    <ItemAlerta
                      rotulo="Menor saldo projetado"
                      valor={`${brl(alertas.menorSaldo)} em ${dataBR(alertas.dataMenorSaldo)}`}
                      destaque={alertas.menorSaldo < 0}
                    />
                    <ItemAlerta
                      rotulo="Primeiro dia negativo"
                      valor={
                        alertas.primeiroNegativo
                          ? dataBR(alertas.primeiroNegativo)
                          : "Nao identificado"
                      }
                      destaque={!!alertas.primeiroNegativo}
                    />
                    <ItemAlerta
                      rotulo="Maior pagamento"
                      valor={
                        alertas.maiorPagamento
                          ? `${alertas.maiorPagamento.descricao} - ${brl(alertas.maiorPagamento.pagamento)}`
                          : "Sem pagamentos"
                      }
                    />
                    <ItemAlerta
                      rotulo="Maior concentracao"
                      valor={
                        alertas.diaMaiorPagamento
                          ? `${dataBR(alertas.diaMaiorPagamento.data)} - ${brl(alertas.diaMaiorPagamento.total)}`
                          : "Sem saidas"
                      }
                    />
                    <ItemAlerta
                      rotulo="Necessidade de caixa"
                      valor={brl(alertas.necessidadeCaixa)}
                      destaque={alertas.necessidadeCaixa > 0}
                    />
                  </dl>
                </Bloco>
              </aside>
            </div>

            <div>
              <Bloco titulo="Evolucao do saldo projetado" className="overflow-hidden">
                <div className="h-[420px] min-h-[360px] min-w-0 xl:h-[calc(100vh-340px)]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={serieSaldo}
                      margin={{ top: 28, right: 16, left: 0, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="saldoProjetado" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0%" stopColor="var(--info)" stopOpacity={0.32} />
                          <stop offset="100%" stopColor="var(--info)" stopOpacity={0.04} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--border)"
                      />
                      <XAxis dataKey="data" tickLine={false} axisLine={false} fontSize={12} />
                      <YAxis
                        tickFormatter={(v) => brl(Number(v), true)}
                        tickLine={false}
                        axisLine={false}
                        fontSize={12}
                        width={86}
                      />
                      <Tooltip
                        formatter={(v) => brl(Number(v))}
                        cursor={{ stroke: "var(--info)", strokeOpacity: 0.2 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="saldo"
                        fill="url(#saldoProjetado)"
                        stroke="var(--info)"
                        strokeWidth={2}
                      />
                      <Line
                        type="monotone"
                        dataKey="saldo"
                        stroke="var(--info)"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      >
                        <LabelList
                          dataKey="label"
                          position="top"
                          fontSize={11}
                          fill="var(--foreground)"
                        />
                      </Line>
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Bloco>
            </div>
          </>
        )}
      </main>
      {portalImpressaoPronto &&
        empresaId &&
        !carregando &&
        createPortal(
          <RelatorioFluxoCaixaPrint
            empresa={empresa?.nome ?? "Empresa"}
            periodo={periodoLabel}
            bancos={contasExibidas.map((conta) => ({
              id: conta.id,
              nome: conta.nome,
              saldo: numeroDoCampo(saldosEditados[conta.id] ?? "0"),
            }))}
            linhas={linhas}
            resumo={resumo}
            inadimplentes={inadimplentes}
            pagamentosAtrasados={pagamentosAtrasados}
          />,
          document.body,
        )}
    </>
  );
}

function SeletorBancos({
  aberto,
  bancos,
  contasPorNome,
  contasSelecionadas,
  onAberto,
  onSelecionar,
  onOutro,
}: {
  aberto: boolean;
  bancos: BancoPreConfigurado[];
  contasPorNome: Map<string, FluxoContaBancaria>;
  contasSelecionadas: string[];
  onAberto: (aberto: boolean) => void;
  onSelecionar: (banco: BancoPreConfigurado) => void;
  onOutro: () => void;
}) {
  const selecionados = bancos.filter((banco) => {
    const conta = contasPorNome.get(normalizar(banco.nome));
    return conta ? contasSelecionadas.includes(conta.id) : false;
  });

  return (
    <div className="space-y-1">
      <Popover open={aberto} onOpenChange={onAberto}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={aberto}
            className="h-9 min-w-[260px] justify-between"
          >
            <span className="truncate">
              {selecionados.length
                ? `${selecionados.length} banco(s) selecionado(s)`
                : "Selecionar bancos"}
            </span>
            <ChevronsUpDown className="h-4 w-4 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[320px] p-0">
          <Command>
            <CommandInput placeholder="Buscar banco..." />
            <CommandList>
              <CommandEmpty>Nenhum banco encontrado.</CommandEmpty>
              <CommandGroup>
                {bancos.map((banco) => {
                  const conta = contasPorNome.get(normalizar(banco.nome));
                  const selecionado = conta ? contasSelecionadas.includes(conta.id) : false;

                  return (
                    <CommandItem
                      key={banco.id}
                      value={banco.nome}
                      onSelect={() => onSelecionar(banco)}
                    >
                      <BancoImagem nome={banco.nome} imagemUrl={banco.imagemUrl} />
                      <span className="min-w-0 flex-1 truncate">{banco.nome}</span>
                      <Check className={cn("h-4 w-4", selecionado ? "opacity-100" : "opacity-0")} />
                    </CommandItem>
                  );
                })}
                <CommandItem value="outro banco personalizado" onSelect={onOutro}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted">
                    <Plus className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 font-medium">Outro banco...</span>
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function CardConta({
  conta,
  valor,
  selecionada,
  atualizadoEm,
  salvando,
  onSelecionar,
  onValor,
  onConfirmar,
}: {
  conta: FluxoContaBancaria;
  valor: string;
  selecionada: boolean;
  atualizadoEm: string | undefined;
  salvando: boolean;
  onSelecionar: (checked: boolean) => void;
  onValor: (valor: string) => void;
  onConfirmar: () => void;
}) {
  return (
    <div
      className={cn(
        "w-full rounded-lg border bg-card p-2.5 shadow-card sm:w-[230px]",
        selecionada ? "border-info/35" : "opacity-75",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <BancoImagem
          nome={conta.nome}
          imagemUrl={imagemBancoLocal(conta.nome, conta.imagem_url)}
          compacto
        />
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Checkbox
            checked={selecionada}
            onCheckedChange={(checked) => onSelecionar(checked === true)}
          />
          Usar
        </label>
      </div>
      <p className="mt-2 text-[10px] font-medium normal-case text-muted-foreground">
        Saldo informado manualmente
      </p>
      <p className="mt-0.5 truncate text-sm font-semibold">{conta.nome}</p>
      <Input
        value={valor}
        onChange={(event) => onValor(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
        onBlur={onConfirmar}
        inputMode="numeric"
        className="tabular mt-2 h-8 text-base font-semibold text-positive"
      />
      <p className="mt-1.5 truncate text-[10px] text-muted-foreground">
        {salvando
          ? "Salvando..."
          : atualizadoEm
            ? `Atualizado em ${dataHoraBR(atualizadoEm)}`
            : "Ainda nao salvo"}
      </p>
    </div>
  );
}

function BancoImagem({
  nome,
  imagemUrl,
  compacto = false,
}: {
  nome: string;
  imagemUrl: string | null | undefined;
  compacto?: boolean;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted font-semibold text-muted-foreground",
        compacto ? "size-7 text-[9px]" : "size-9 text-[11px]",
      )}
    >
      {imagemUrl ? (
        <img src={imagemUrl} alt="" className="h-full w-full object-contain p-1" />
      ) : (
        iniciaisBanco(nome)
      )}
    </span>
  );
}

function imagemBancoLocal(nome: string, fallback?: string | null) {
  return (
    bancosPreConfigurados.find((banco) => normalizar(banco.nome) === normalizar(nome))?.imagemUrl ??
    fallback
  );
}

function KpiFluxo({
  titulo,
  valor,
  icone: Icone,
  tom,
}: {
  titulo: string;
  valor: number;
  icone: LucideIcon;
  tom: "positivo" | "negativo";
}) {
  return (
    <div className="w-full rounded-lg border bg-card p-2.5 shadow-card sm:w-[230px]">
      <span
        className={cn(
          "grid size-7 place-items-center rounded-md",
          tom === "positivo" ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative",
        )}
      >
        <Icone className="h-3.5 w-3.5" />
      </span>
      <p className="mt-2 text-[10px] font-medium normal-case text-muted-foreground">{titulo}</p>
      <p
        className={cn(
          "tabular mt-1.5 text-xl font-semibold",
          tom === "positivo" ? "text-positive" : "text-negative",
        )}
      >
        {brl(valor)}
      </p>
    </div>
  );
}

function CampoInput({
  label,
  value,
  type,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  type: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Input
        type={type}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-9"
      />
    </div>
  );
}

function CampoSelect<T extends string>({
  label,
  value,
  onValue,
  children,
}: {
  label: string;
  value: T;
  onValue: (value: T) => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={(valor) => onValue(valor as T)}>
        <SelectTrigger className="h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}

function RelatorioFluxoCaixaPrint({
  empresa,
  periodo,
  bancos,
  linhas,
  resumo,
  inadimplentes,
  pagamentosAtrasados,
}: {
  empresa: string;
  periodo: string;
  bancos: { id: string; nome: string; saldo: number }[];
  linhas: LinhaFluxo[];
  resumo: ReturnType<typeof resumirFluxo>;
  inadimplentes: ItemAtraso[];
  pagamentosAtrasados: ItemAtraso[];
}) {
  return (
    <section className="fluxo-print-root" aria-hidden="true">
      <article className="fluxo-print-page fluxo-print-lancamentos">
        <header className="fluxo-print-header">
          <div>
            <p className="fluxo-print-kicker">Fluxo de Caixa</p>
            <h1>{empresa}</h1>
          </div>
          <div className="fluxo-print-periodo">
            <span>Período apresentado</span>
            <strong>{periodo}</strong>
          </div>
        </header>

        <div className="fluxo-print-bancos">
          <div className="fluxo-print-bancos-titulo">
            <span>Bancos considerados</span>
            <strong>{bancos.length} selecionado(s)</strong>
          </div>
          <div className="fluxo-print-bancos-lista">
            {bancos.length ? (
              bancos.map((banco) => (
                <div key={banco.id} className="fluxo-print-banco">
                  <span>{banco.nome}</span>
                  <strong>{brl(banco.saldo)}</strong>
                </div>
              ))
            ) : (
              <div className="fluxo-print-banco">
                <span>Nenhum banco selecionado</span>
                <strong>{brl(0)}</strong>
              </div>
            )}
          </div>
        </div>

        <table className="fluxo-print-table fluxo-print-table-lancamentos">
          <thead>
            <tr>
              <th>Vencimento</th>
              <th>Nome</th>
              <th>Descrição</th>
              <th className="numero">Recebimento</th>
              <th className="numero">Pagamento</th>
              <th className="numero">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((linha) => (
              <tr key={linha.id}>
                <td className="data">{dataBR(linha.vencimento)}</td>
                <td className="nome">{linha.nome}</td>
                <td>
                  <strong>{linha.descricao}</strong>
                </td>
                <td className="numero positivo">
                  {linha.recebimento ? brl(linha.recebimento) : "—"}
                </td>
                <td className="numero negativo">{linha.pagamento ? brl(linha.pagamento) : "—"}</td>
                <td className={`numero saldo ${linha.saldoProjetado < 0 ? "negativo" : ""}`}>
                  {brl(linha.saldoProjetado)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {linhas.length === 0 && <p className="fluxo-print-vazio">Nenhum lançamento no período.</p>}
      </article>

      <article className="fluxo-print-page fluxo-print-paineis">
        <header className="fluxo-print-header fluxo-print-header-secundario">
          <div>
            <p className="fluxo-print-kicker">Complemento do relatório</p>
            <h1>Resumo e títulos em atraso</h1>
          </div>
          <div className="fluxo-print-periodo">
            <span>Período do fluxo</span>
            <strong>{periodo}</strong>
            <small>{empresa}</small>
          </div>
        </header>

        <div className="fluxo-print-grid-resumo">
          <section className="fluxo-print-card">
            <h2>Resumo do período</h2>
            <dl className="fluxo-print-dl">
              <div>
                <dt>Entradas previstas</dt>
                <dd className="fluxo-print-positivo">{brl(resumo.recebimentos)}</dd>
              </div>
              <div>
                <dt>Saídas previstas</dt>
                <dd className="fluxo-print-negativo">{brl(resumo.pagamentos)}</dd>
              </div>
              <div>
                <dt>Variação líquida</dt>
                <dd
                  className={
                    resumo.variacaoLiquida < 0 ? "fluxo-print-negativo" : "fluxo-print-positivo"
                  }
                >
                  {brl(resumo.variacaoLiquida)}
                </dd>
              </div>
              <div>
                <dt>Saldo final projetado</dt>
                <dd
                  className={
                    resumo.saldoFinal < 0 ? "fluxo-print-negativo" : "fluxo-print-positivo"
                  }
                >
                  {brl(resumo.saldoFinal)}
                </dd>
              </div>
            </dl>
          </section>
        </div>

        <TabelaAtrasosPrint
          titulo="Panorama de inadimplentes"
          nomeColuna="Cliente"
          totalRotulo="Total em atraso"
          itens={inadimplentes}
        />
        <TabelaAtrasosPrint
          titulo="Pagamentos em atraso"
          nomeColuna="Fornecedor"
          totalRotulo="Total vencido"
          itens={pagamentosAtrasados}
        />
      </article>
    </section>
  );
}

function TabelaAtrasosPrint({
  titulo,
  nomeColuna,
  totalRotulo,
  itens,
}: {
  titulo: string;
  nomeColuna: string;
  totalRotulo: string;
  itens: ItemAtraso[];
}) {
  const total = itens.reduce((soma, item) => soma + item.valor, 0);
  return (
    <section className="fluxo-print-card fluxo-print-atrasos">
      <div className="fluxo-print-card-title">
        <h2>{titulo}</h2>
        <strong>{itens.length} título(s)</strong>
      </div>
      {itens.length ? (
        <table className="fluxo-print-table">
          <thead>
            <tr>
              <th>{nomeColuna}</th>
              <th className="numero">Dias</th>
              <th className="numero">Valor</th>
              <th className="numero">Status</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((item) => (
              <tr key={item.id}>
                <td>{item.nome}</td>
                <td className="numero">{item.dias}</td>
                <td className="numero">{brl(item.valor)}</td>
                <td className="numero status">{item.status}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>{totalRotulo}</td>
              <td className="numero fluxo-print-negativo">{brl(total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      ) : (
        <p className="fluxo-print-vazio">Nenhum título em atraso.</p>
      )}
    </section>
  );
}

function ResumoPeriodo({ resumo }: { resumo: ReturnType<typeof resumirFluxo> }) {
  return (
    <Bloco titulo="Resumo do periodo">
      <dl className="space-y-3 text-sm">
        <LinhaResumo rotulo="Entradas previstas" valor={resumo.recebimentos} tom="positivo" />
        <LinhaResumo rotulo="Saidas previstas" valor={resumo.pagamentos} tom="negativo" />
        <LinhaResumo
          rotulo="Variacao liquida"
          valor={resumo.variacaoLiquida}
          tom={resumo.variacaoLiquida >= 0 ? "positivo" : "negativo"}
        />
        <LinhaResumo
          rotulo="Saldo final projetado"
          valor={resumo.saldoFinal}
          tom={resumo.saldoFinal >= 0 ? "positivo" : "negativo"}
        />
      </dl>
    </Bloco>
  );
}

function LinhaResumo({
  rotulo,
  valor,
  tom,
}: {
  rotulo: string;
  valor: number;
  tom: "positivo" | "negativo";
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b pb-2 last:border-0">
      <dt className="text-muted-foreground">{rotulo}</dt>
      <dd
        className={cn(
          "tabular font-semibold",
          tom === "positivo" ? "text-positive" : "text-negative",
        )}
      >
        {brl(valor)}
      </dd>
    </div>
  );
}

type ItemAtraso = {
  id: string;
  nome: string;
  dias: number;
  valor: number;
  status: string;
};

function PanoramaAtrasos({
  titulo,
  nomeColuna,
  vazio,
  totalRotulo,
  itens,
}: {
  titulo: string;
  nomeColuna: string;
  vazio: string;
  totalRotulo: string;
  itens: ItemAtraso[];
}) {
  const total = itens.reduce((s, item) => s + item.valor, 0);
  return (
    <Bloco titulo={titulo}>
      {itens.length === 0 ? (
        <SemDados mensagem={vazio} />
      ) : (
        <div className="space-y-3">
          <div className="max-h-48 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
                <tr>
                  <th className="pb-2 text-left font-medium">{nomeColuna}</th>
                  <th className="pb-2 text-right font-medium">Dias</th>
                  <th className="pb-2 text-right font-medium">Valor</th>
                  <th className="pb-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((item) => (
                  <tr key={item.id} className="border-t">
                    <td className="max-w-28 truncate py-2 font-medium">{item.nome}</td>
                    <td className="tabular py-2 text-right">{item.dias}</td>
                    <td className="tabular py-2 text-right">{brl(item.valor, true)}</td>
                    <td className="py-2 text-right">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          item.status === "Critico"
                            ? "bg-negative-soft text-negative"
                            : item.status === "Alto"
                              ? "bg-warning-soft text-warning"
                              : "bg-info-soft text-info",
                        )}
                      >
                        {item.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t pt-3 text-sm">
            <span className="font-medium">{totalRotulo}</span>
            <span className="tabular font-semibold text-negative">{brl(total)}</span>
          </div>
        </div>
      )}
    </Bloco>
  );
}

function ItemAlerta({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string;
  valor: string;
  destaque?: boolean;
}) {
  return (
    <div className="flex items-start gap-3 border-b pb-3 last:border-0">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg",
          destaque ? "bg-negative-soft text-negative" : "bg-info-soft text-info",
        )}
      >
        {destaque ? <AlertTriangle className="h-4 w-4" /> : <CalendarDays className="h-4 w-4" />}
      </span>
      <div className="min-w-0">
        <dt className="text-xs font-medium normal-case tracking-wide text-muted-foreground">
          {rotulo}
        </dt>
        <dd className="mt-1 break-words font-medium">{valor}</dd>
      </div>
    </div>
  );
}

function resumirFluxo(linhas: LinhaFluxo[], saldoInicial: number) {
  const recebimentos = linhas.reduce((s, linha) => s + linha.recebimento, 0);
  const pagamentos = linhas.reduce((s, linha) => s + linha.pagamento, 0);
  const variacaoLiquida = recebimentos - pagamentos;
  return {
    recebimentos,
    pagamentos,
    variacaoLiquida,
    saldoFinal: saldoInicial + variacaoLiquida,
  };
}

function calcularAlertas(linhas: LinhaFluxo[]) {
  const menor = linhas.reduce<LinhaFluxo | null>(
    (atual, linha) => (!atual || linha.saldoProjetado < atual.saldoProjetado ? linha : atual),
    null,
  );
  const primeiroNegativo = linhas.find((linha) => linha.saldoProjetado < 0);
  const maiorPagamento = linhas
    .filter((linha) => linha.pagamento > 0)
    .sort((a, b) => b.pagamento - a.pagamento)[0];
  const pagamentosPorDia = new Map<string, number>();
  for (const linha of linhas) {
    if (!linha.pagamento) continue;
    pagamentosPorDia.set(
      linha.dataProjetada,
      (pagamentosPorDia.get(linha.dataProjetada) ?? 0) + linha.pagamento,
    );
  }
  const diaMaiorPagamento = [...pagamentosPorDia.entries()]
    .map(([data, total]) => ({ data, total }))
    .sort((a, b) => b.total - a.total)[0];
  const menorSaldo = menor?.saldoProjetado ?? 0;

  return {
    menorSaldo,
    dataMenorSaldo: menor?.dataProjetada ?? "",
    primeiroNegativo: primeiroNegativo?.dataProjetada ?? null,
    maiorPagamento,
    diaMaiorPagamento,
    necessidadeCaixa: Math.max(0, -menorSaldo),
  };
}

function montarSerieSaldo(linhas: LinhaFluxo[], saldoInicial: number, inicio: string, fim: string) {
  const mapa = new Map<string, number>();
  for (const linha of linhas) {
    mapa.set(linha.dataProjetada, linha.saldoProjetado);
  }

  const serie = [
    { data: dataBR(inicio).slice(0, 5), saldo: saldoInicial, label: brl(saldoInicial, true) },
  ];
  let cursor = inicio;
  let ultimoSaldo = saldoInicial;
  while (cursor <= fim) {
    ultimoSaldo = mapa.get(cursor) ?? ultimoSaldo;
    serie.push({
      data: dataBR(cursor).slice(0, 5),
      saldo: ultimoSaldo,
      label: mapa.has(cursor) ? brl(ultimoSaldo, true) : "",
    });
    cursor = somarDias(cursor, 1);
  }
  return serie;
}

function montarInadimplentes(titulosVencidos: FluxoTituloNibo[], hoje: string) {
  return titulosVencidos
    .map((titulo) => {
      const dias = diferencaDias(titulo.vencimento.slice(0, 10), hoje);
      return {
        id: titulo.id,
        nome: titulo.pessoa?.trim() || "Sem cliente",
        dias,
        valor: Math.abs(Number(titulo.valor) || 0),
        status: dias > 30 ? "Critico" : dias > 15 ? "Alto" : "Atencao",
      };
    })
    .sort((a, b) => b.dias - a.dias)
    .slice(0, 8);
}

function montarPagamentosAtrasados(titulosVencidos: FluxoTituloNibo[], hoje: string): ItemAtraso[] {
  return titulosVencidos
    .map((titulo) => {
      const dias = diferencaDias(titulo.vencimento.slice(0, 10), hoje);
      return {
        id: titulo.id,
        nome: titulo.pessoa?.trim() || titulo.descricao?.trim() || "Sem fornecedor",
        dias,
        valor: Math.abs(Number(titulo.valor) || 0),
        status: dias > 30 ? "Critico" : dias > 15 ? "Alto" : "Atencao",
      };
    })
    .sort((a, b) => b.dias - a.dias)
    .slice(0, 8);
}

function tipoProjetadoTitulo(titulo: FluxoTituloNibo) {
  // A API ja informa a natureza pelo endpoint debit/credit. Nao deixe o nome
  // da categoria inverter uma conta a receber classificada em grupo de custo.
  if (titulo.external_source === "nibo_api_fluxo") return titulo.tipo;
  // Títulos negativos já foram classificados como contas a pagar durante a
  // leitura. Não permita que texto ou categoria mudem essa natureza depois.
  if (titulo.tipo === "paga") return "paga";

  const texto = normalizar(
    `${titulo.descricao ?? ""} ${titulo.categoria_nibo ?? ""} ${titulo.pessoa ?? ""} ${titulo.status ?? ""} ${titulo.hash ?? ""}`,
  );
  const codigoCategoria = titulo.categoria_nibo?.match(/\d+/)?.[0] ?? "";
  if (/(^|[| ])recebida($|[| ])/.test(texto)) return "recebida";
  if (/(^|[| ])paga($|[| ])/.test(texto)) return "paga";
  if (codigoCategoria.startsWith("1")) return "recebida";
  if (["2", "3", "4", "5"].some((prefixo) => codigoCategoria.startsWith(prefixo))) {
    return "paga";
  }
  if (/recebido|recebida/.test(texto)) return "recebida";
  if (/pago|paga/.test(texto)) return "paga";

  const pontosReceber = pontuarTexto(texto, [
    "contas a receber",
    "receber",
    "recebido",
    "recebida",
    "recebimento",
    "recebimentos",
    "receita",
    "entrada",
    "entradas",
    "cliente",
    "clientes",
    "sacado",
    "tomador",
    "devedor",
    "venda",
  ]);
  const pontosPagar = pontuarTexto(texto, [
    "contas a pagar",
    "pagar",
    "pago",
    "paga",
    "pagamento",
    "pagamentos",
    "despesa",
    "saida",
    "saidas",
    "fornecedor",
    "fornecedores",
    "boleto",
  ]);

  if (titulo.tipo === "paga" && pontosReceber > pontosPagar + 1) return "recebida";
  if (titulo.tipo === "recebida" && pontosPagar > pontosReceber + 1) return "paga";
  return titulo.tipo;
}

function pontuarTexto(texto: string, termos: string[]) {
  return termos.reduce((total, termo) => total + (texto.includes(normalizar(termo)) ? 1 : 0), 0);
}

function statusChecklistLinha(
  linha: LinhaFluxo,
  checklistPorTitulo: Map<string | null, { status: StatusChecklistFluxo }>,
) {
  return checklistPorTitulo.get(linha.id)?.status ?? "nao_selecionado";
}

function labelStatus(status?: StatusChecklistFluxo) {
  if (status === "identificado_pago") return "Identificado como pago";
  if (status === "selecionado_pagamento") return "Selecionado para pagamento";
  return "Nao selecionado";
}

function rangePeriodo(
  periodo: PeriodoFluxo,
  hoje: string,
  inicioCustom: string,
  fimCustom: string,
) {
  if (periodo === "personalizado") return normalizarRange(inicioCustom, fimCustom);
  if (periodo === "proximos_7") return { inicio: hoje, fim: somarDias(hoje, 6) };
  if (periodo === "proximos_15") return { inicio: hoje, fim: somarDias(hoje, 14) };
  if (periodo === "proximos_30") return { inicio: hoje, fim: somarDias(hoje, 29) };
  return semanaAtual(hoje);
}

function normalizarRange(inicio: string, fim: string) {
  if (!inicio || !fim) return semanaAtual(hojeISO());
  return inicio <= fim ? { inicio, fim } : { inicio: fim, fim: inicio };
}

function semanaAtual(iso: string) {
  const data = dataLocal(iso);
  const dia = data.getDay();
  const segundaOffset = dia === 0 ? -6 : 1 - dia;
  const inicio = addDays(data, segundaOffset);
  const fim = addDays(inicio, 6);
  return { inicio: toISODate(inicio), fim: toISODate(fim) };
}

function hojeISO() {
  return toISODate(new Date());
}

function somarDias(iso: string, dias: number) {
  return toISODate(addDays(dataLocal(iso), dias));
}

function addDays(data: Date, dias: number) {
  const nova = new Date(data);
  nova.setDate(nova.getDate() + dias);
  return nova;
}

function dataLocal(iso: string) {
  const [ano, mes, dia] = iso.split("-").map(Number);
  return new Date(ano ?? 2000, (mes ?? 1) - 1, dia ?? 1);
}

function toISODate(data: Date) {
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}-${String(data.getDate()).padStart(2, "0")}`;
}

function diferencaDias(inicio: string, fim: string) {
  const ms = dataLocal(fim).getTime() - dataLocal(inicio).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

function numeroDoCampo(valor: string) {
  const normalizado = String(valor)
    .replace(/[^\d,.-]/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : 0;
}

function formatarCampoMonetario(valor: string | number) {
  return brl(typeof valor === "number" ? valor : numeroDoCampo(valor));
}

function formatarDigitacaoMonetaria(valor: string) {
  const digitos = valor.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const centavos = Number(digitos || "0");
  return brl(centavos / 100);
}

function iniciaisBanco(nome: string) {
  return nome
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase())
    .join("");
}

function normalizar(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function adicionarValorCentroCusto(centros: CentroCustoFluxo[], nome: string, valor: number) {
  const centroExistente = centros.find((centro) => centro.nome === nome);
  if (centroExistente) {
    centroExistente.valor = Math.round((centroExistente.valor + valor) * 100) / 100;
    return;
  }
  centros.push({ nome, valor });
}

function formatarDescricao(texto?: string | null) {
  return (texto?.trim() || "Sem descricao").toUpperCase();
}

function labelPeriodo(inicio: string, fim: string) {
  return `${dataBR(inicio)} a ${dataBR(fim)}`;
}

function criarFormularioLancamentoManual(vencimento: string): FormularioLancamentoManual {
  return {
    vencimento,
    nome: "",
    descricao: "",
    tipo: "paga",
    valor: "",
  };
}

function competenciaDoVencimento(vencimento: string) {
  return `${vencimento.slice(0, 7)}-01`;
}

function chaveContasSelecionadasFluxo(empresaId: string) {
  return `vg.fluxo.contasSelecionadas.${empresaId}`;
}

function lerContasSelecionadasFluxo(empresaId: string) {
  const salvo = localStorage.getItem(chaveContasSelecionadasFluxo(empresaId));
  if (!salvo) return null;

  try {
    const parsed = JSON.parse(salvo);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string" && !!item);
    }
  } catch {
    return null;
  }

  return null;
}

function salvarContasSelecionadasFluxo(empresaId: string, contasSelecionadas: string[]) {
  localStorage.setItem(
    chaveContasSelecionadasFluxo(empresaId),
    JSON.stringify([...new Set(contasSelecionadas)]),
  );
}

function chaveSaldosPendentesFluxo(empresaId: string) {
  return `fluxo-caixa:saldos-pendentes:${empresaId}`;
}

function lerSaldosPendentesFluxo(empresaId: string): Record<string, number> {
  try {
    const salvo = localStorage.getItem(chaveSaldosPendentesFluxo(empresaId));
    if (!salvo) return {};
    const parsed = JSON.parse(salvo) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entrada): entrada is [string, number] =>
        Number.isFinite(entrada[1]),
      ),
    );
  } catch {
    return {};
  }
}

function salvarSaldoPendenteFluxo(empresaId: string, contaId: string, saldo: number) {
  localStorage.setItem(
    chaveSaldosPendentesFluxo(empresaId),
    JSON.stringify({ ...lerSaldosPendentesFluxo(empresaId), [contaId]: saldo }),
  );
}

function removerSaldoPendenteFluxo(empresaId: string, contaId: string) {
  const saldos = lerSaldosPendentesFluxo(empresaId);
  delete saldos[contaId];
  if (Object.keys(saldos).length) {
    localStorage.setItem(chaveSaldosPendentesFluxo(empresaId), JSON.stringify(saldos));
  } else {
    localStorage.removeItem(chaveSaldosPendentesFluxo(empresaId));
  }
}

function dataHoraBR(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}
