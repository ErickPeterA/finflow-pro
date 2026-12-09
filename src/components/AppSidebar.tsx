import { Link, useRouterState } from "@tanstack/react-router";
import {
  ChevronDown,
  FolderKanban,
  LayoutDashboard,
  Upload,
  Table2,
  TrendingUp,
  Factory,
  Receipt,
  LineChart,
  Scale,
  ListChecks,
  FileText,
  ShieldCheck,
  Menu,
  Wallet,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ClipboardList,
  History,
} from "lucide-react";
import { useApp } from "@/lib/app-context";
import { cn } from "@/lib/utils";
import { useMeuCargo, usePerfilProjetoAtual } from "@/lib/data";

const itensProjeto = [
  { to: "/home", label: "Home", icon: LayoutDashboard },
  { to: "/importacao", label: "Importação Nibo", icon: Upload },
  { to: "/dre", label: "DRE Gerencial", icon: Table2 },
  { to: "/receitas", label: "Receitas", icon: TrendingUp },
  { to: "/custos", label: "Custos", icon: Factory },
  { to: "/despesas", label: "Despesas", icon: Receipt },
  { to: "/analises", label: "Análises", icon: LineChart },
  { to: "/ponto-equilibrio", label: "Ponto de equilíbrio", icon: Scale },
  { to: "/fluxo-caixa", label: "Fluxo de caixa", icon: Wallet },
  { to: "/auditoria-financeira", label: "Auditoria financeira", icon: ShieldCheck },
  { to: "/solicitacoes-pagamento", label: "Solicitações de pagamento", icon: ClipboardList },
  { to: "/plano-acao", label: "Plano de ação", icon: ListChecks },
  { to: "/relatorios", label: "Relatórios", icon: FileText },
  { to: "/log", label: "Log de atividades", icon: History },
] as const;

const itensEntrada = [{ to: "/projetos", label: "Projetos", icon: FolderKanban }] as const;

const itemGerenciamento = {
  to: "/gerenciamento",
  label: "Gerenciamento",
  icon: Menu,
} as const;

const itemConfiguracao = {
  to: "/configuracao",
  label: "Configuração",
  icon: Settings,
} as const;

const subItensGerenciamento = [
  { label: "Criar login", aba: "criar-login" },
  { label: "Gerenciar usuários", aba: "gerenciar-usuarios" },
  { label: "Atrelar usuários", aba: "atrelar-usuarios" },
] as const;

const rotasRestritasUsuarioExterno = new Set([
  "/importacao",
  "/ponto-equilibrio",
  "/auditoria-financeira",
  "/relatorios",
]);

export function AppSidebar({ colapsado, onToggle }: { colapsado: boolean; onToggle: () => void }) {
  const { empresaId } = useApp();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const abaGerenciamento = useRouterState({
    select: (s) => String((s.location.search as { aba?: unknown }).aba ?? "criar-login"),
  });
  const { data: cargo } = useMeuCargo();
  const { data: perfilProjeto } = usePerfilProjetoAtual(empresaId);
  const estaNoProjeto =
    pathname !== "/projetos" && pathname !== "/gerenciamento" && pathname !== "/configuracao";
  const usuarioExterno = cargo !== "admin" && perfilProjeto === "externo";
  const itensBase = estaNoProjeto
    ? itensProjeto.filter((item) => !usuarioExterno || !rotasRestritasUsuarioExterno.has(item.to))
    : itensEntrada;
  const itensVisiveis =
    cargo === "admin" && !estaNoProjeto
      ? [...itensBase, itemGerenciamento, itemConfiguracao]
      : itensBase;
  const gerenciamentoAberto = cargo === "admin" && pathname === "/gerenciamento";

  return (
    <aside
      className={cn(
        "sticky top-0 z-30 flex h-screen shrink-0 flex-col bg-sidebar text-sidebar-foreground transition-[width] duration-200",
        colapsado ? "w-16" : "w-64",
      )}
    >
      <div className="mx-auto my-3 flex h-16 items-center justify-center">
        <img
          src="/logobranca.png"
          alt="VG Resultados"
          className={cn(
            "block object-contain transition-[width,height] duration-200",
            colapsado ? "h-auto w-12" : "h-16 w-28",
          )}
        />
      </div>

      <nav className="sidebar-scroll flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {itensVisiveis.map((item) => {
          const ativo = pathname === item.to || pathname.startsWith(item.to + "/");
          return (
            <div key={item.to}>
              <Link
                to={item.to}
                title={item.label}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors",
                  ativo
                    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_3px_0_0_0_var(--sidebar-primary)]"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <item.icon className="h-[18px] w-[18px] shrink-0" />
                {!colapsado && (
                  <>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.to === "/gerenciamento" && (
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 shrink-0 transition-transform",
                          gerenciamentoAberto && "rotate-180",
                        )}
                      />
                    )}
                  </>
                )}
              </Link>

              {item.to === "/gerenciamento" && gerenciamentoAberto && !colapsado && (
                <div className="mt-1 space-y-1 border-l border-sidebar-border/70 pl-5">
                  {subItensGerenciamento.map((subItem) => {
                    const subAtivo = abaGerenciamento === subItem.aba;
                    return (
                      <Link
                        key={subItem.aba}
                        to="/gerenciamento"
                        search={{ aba: subItem.aba }}
                        className={cn(
                          "block rounded-md px-3 py-2 text-xs transition-colors",
                          subAtivo
                            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                            : "text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                        )}
                      >
                        {subItem.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <button
        onClick={onToggle}
        className="m-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/60"
      >
        {colapsado ? (
          <PanelLeftOpen className="h-[18px] w-[18px]" />
        ) : (
          <>
            <PanelLeftClose className="h-[18px] w-[18px]" />
            <span>Recolher menu</span>
          </>
        )}
      </button>
    </aside>
  );
}
