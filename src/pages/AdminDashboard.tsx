import React, { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp,
  ShoppingBag,
  DollarSign,
  ArrowUpRight,
  Clock,
  CheckCircle2,
  Package,
  Globe,
  Store,
  AlertTriangle,
  RefreshCcw,
  Calculator,
  ShoppingCart,
  Users,
  Calendar,
  CreditCard,
  Wallet,
  Filter,
  FileBarChart2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { motion } from 'motion/react';
import {
  PeriodPreset,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  getLocalDateStr,
  getPeriodRange,
  extractLocalDateStr,
  isDateInRange,
} from '../utils/formatters';

type ChannelFilter = 'all' | 'pdv' | 'online';

type PaymentBreakdownItem = {
  nome: string;
  tipo: string;
  total: number;
  count: number;
};

type RecentSaleItem = {
  id: string;
  canal: 'Online' | 'PDV';
  cliente: string;
  valor: number;
  status: string;
  statusLabel: string;
  pagamento: string;
  created_at: string;
};

type ChartBucket = {
  label: string;
  online: number;
  balcao: number;
};

type DashboardData = {
  periodLabel: string;
  // Faturamento vendido no período
  totalPeriodo: number;
  onlinePeriodo: number;
  balcaoPeriodo: number;
  qtdVendasPeriodo: number;
  ticketMedioPeriodo: number;

  // Acumulado mês atual (referência rápida)
  totalMesAtual: number;
  onlineMesAtual: number;
  balcaoMesAtual: number;

  // Fluxo realizado no período (Regime de Caixa)
  jaRecebidoPeriodo: number;
  recebidoPdvImediato: number;
  recebidoOnline: number;
  recebidoBaixasContas: number;
  despesasPagasPeriodo: number;
  saldoRealizadoPeriodo: number;

  // Contas em aberto (Histórico completo)
  aReceberTotalPendente: number;
  aReceberCartoesConciliar: number;
  aReceberCartoesQtd: number;
  aReceberFiadoOutros: number;
  aReceberFiadoQtd: number;
  aPagarEmAbertoTotal: number;
  aPagarVencidas: number;
  aPagarVencidasQtd: number;

  // Operações
  pedidosOnlinePendentes: number;
  pedidosOnlinePagos: number;
  caixaAberto: boolean;
  saldoCaixaInicial: number;
  totalVendasCaixa: number;
  vendasDinheiroCaixa: number;
  suprimentosCaixa: number;
  sangriasCaixa: number;
  esperadoGavetaCaixa: number;

  // Quebra por forma de pagamento
  paymentBreakdown: PaymentBreakdownItem[];

  // Estoque crítico
  produtosCriticos: { name: string; stock: number; unit: string }[];

  // Últimas vendas
  ultimosPedidosOnline: RecentSaleItem[];
  ultimasVendasPdv: RecentSaleItem[];

  // Gráfico
  chartTitle: string;
  chartBuckets: ChartBucket[];
};

const STATUS_COLORS: Record<string, string> = {
  pending: 'text-yellow-500 bg-yellow-500/10 border-yellow-500/20',
  confirmed: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
  preparing: 'text-orange-400 bg-orange-500/10 border-orange-500/20',
  processing: 'text-orange-400 bg-orange-500/10 border-orange-500/20',
  ready: 'text-purple-400 bg-purple-500/10 border-purple-500/20',
  shipped: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
  delivered: 'text-green-400 bg-green-500/10 border-green-500/20',
  canceled: 'text-red-400 bg-red-500/10 border-red-500/20',
  concluida: 'text-green-400 bg-green-500/10 border-green-500/20',
};

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  preparing: 'Preparando',
  processing: 'Em Preparo',
  ready: 'Pronto',
  shipped: 'Em Rota',
  delivered: 'Entregue',
  canceled: 'Cancelado',
  paid: 'Pago',
  concluida: 'Concluída',
};

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<PeriodPreset>('today');
  const [channel, setChannel] = useState<ChannelFilter>('all');
  const [customStart, setCustomStart] = useState<string>(() => getLocalDateStr(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [customEnd, setCustomEnd] = useState<string>(() => getLocalDateStr());
  const [recentTab, setRecentTab] = useState<'online' | 'pdv'>('online');

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const todayStr = getLocalDateStr();
      const range = getPeriodRange(period, customStart, customEnd);
      const monthRange = getPeriodRange('this_month');

      // Gráfico: quando o filtro for Hoje ou Ontem, busca os últimos 7 dias para contexto visual
      const use7dChart = period === 'today' || period === 'yesterday';
      const chartRange = use7dChart ? getPeriodRange('last_7_days') : range;

      const queryStartISO = chartRange.startISO < range.startISO ? chartRange.startISO : range.startISO;
      const effectiveStartISO = monthRange.startISO < queryStartISO ? monthRange.startISO : queryStartISO;
      const effectiveEndISO = monthRange.endISO > range.endISO ? monthRange.endISO : range.endISO;

      const [
        ordersRes,
        vendasRes,
        caixaRes,
        produtosRes,
        contasReceberRes,
        contasPagarRes,
        ultimosOrdersRes,
        ultimasVendasRes,
      ] = await Promise.all([
        supabase
          .from('orders')
          .select('id, customer_name, payment_status, payment_method, final_amount, order_status, created_at')
          .gte('created_at', effectiveStartISO)
          .lte('created_at', effectiveEndISO)
          .limit(2000),
        supabase
          .from('vendas')
          .select('id, valor_total, desconto, valor_final, status, created_at, customers:cliente_id(name), pagamentos_venda(valor, status_recebimento, formas_pagamento(nome, tipo, recebimento_imediato))')
          .eq('status', 'concluida')
          .gte('created_at', effectiveStartISO)
          .lte('created_at', effectiveEndISO)
          .limit(2000),
        supabase
          .from('caixas')
          .select('id, saldo_inicial, status, data_abertura')
          .eq('status', 'aberto')
          .order('created_at', { ascending: false })
          .limit(1),
        supabase
          .from('products')
          .select('name, stock, unit')
          .eq('is_available', true)
          .lte('stock', 6)
          .order('stock', { ascending: true })
          .limit(8),
        supabase
          .from('contas_receber')
          .select('id, valor, valor_pago, status, categoria, venda_id, vencimento, data_recebimento')
          .limit(2000),
        supabase
          .from('contas_pagar')
          .select('id, valor, valor_pago, status, vencimento, data_pagamento')
          .limit(2000),
        supabase
          .from('orders')
          .select('id, customer_name, final_amount, order_status, payment_status, payment_method, created_at')
          .order('created_at', { ascending: false })
          .limit(6),
        supabase
          .from('vendas')
          .select('id, valor_final, status, created_at, customers:cliente_id(name), pagamentos_venda(valor, formas_pagamento(nome))')
          .eq('status', 'concluida')
          .order('created_at', { ascending: false })
          .limit(6),
      ]);

      const allOrders = ordersRes.data || [];
      const allVendas = vendasRes.data || [];
      const allReceivables = contasReceberRes.data || [];
      const allPayables = contasPagarRes.data || [];

      // ─── Período filtrado ────────────────────────────────────────────
      const ordersNoPeriodo = allOrders.filter((o: any) =>
        isDateInRange(o.created_at, range.startDate, range.endDate)
      );
      const vendasNoPeriodo = allVendas.filter((v: any) =>
        isDateInRange(v.created_at, range.startDate, range.endDate)
      );

      const paidOrdersPeriodo = ordersNoPeriodo.filter((o: any) => o.payment_status === 'paid');
      const rawOnlinePeriodo = paidOrdersPeriodo.reduce((s: number, o: any) => s + Number(o.final_amount || 0), 0);
      const rawBalcaoPeriodo = vendasNoPeriodo.reduce((s: number, v: any) => s + Number(v.valor_final || 0), 0);

      const onlinePeriodo = channel === 'pdv' ? 0 : rawOnlinePeriodo;
      const balcaoPeriodo = channel === 'online' ? 0 : rawBalcaoPeriodo;
      const totalPeriodo = onlinePeriodo + balcaoPeriodo;

      const qtdVendasPeriodo =
        (channel === 'online' ? 0 : vendasNoPeriodo.length) +
        (channel === 'pdv' ? 0 : paidOrdersPeriodo.length);
      const ticketMedioPeriodo = qtdVendasPeriodo > 0 ? totalPeriodo / qtdVendasPeriodo : 0;

      // ─── Mês Atual (referência fixa) ─────────────────────────────────
      const ordersMes = allOrders.filter(
        (o: any) => o.payment_status === 'paid' && isDateInRange(o.created_at, monthRange.startDate, monthRange.endDate)
      );
      const vendasMes = allVendas.filter((v: any) =>
        isDateInRange(v.created_at, monthRange.startDate, monthRange.endDate)
      );
      const onlineMesAtual = ordersMes.reduce((s: number, o: any) => s + Number(o.final_amount || 0), 0);
      const balcaoMesAtual = vendasMes.reduce((s: number, v: any) => s + Number(v.valor_final || 0), 0);
      const totalMesAtual = onlineMesAtual + balcaoMesAtual;

      // ─── Quebra por Forma de Pagamento + Recebimento Imediato ────────
      const receivableVendaIds = new Set(
        allReceivables.filter((r: any) => r.venda_id).map((r: any) => r.venda_id)
      );

      const payMap: Record<string, PaymentBreakdownItem> = {};
      let recebidoPdvImediato = 0;

      if (channel !== 'online') {
        vendasNoPeriodo.forEach((v: any) => {
          const pgts = v.pagamentos_venda || [];
          if (pgts.length === 0) {
            const key = 'PDV Sem Detalhe';
            if (!payMap[key]) payMap[key] = { nome: key, tipo: 'outros', total: 0, count: 0 };
            payMap[key].total += Number(v.valor_final || 0);
            payMap[key].count += 1;
            recebidoPdvImediato += Number(v.valor_final || 0);
            return;
          }
          pgts.forEach((p: any) => {
            const nome = p.formas_pagamento?.nome || 'Outros';
            const tipo = p.formas_pagamento?.tipo || 'outros';
            const val = Number(p.valor || 0);
            if (!payMap[nome]) payMap[nome] = { nome, tipo, total: 0, count: 0 };
            payMap[nome].total += val;
            payMap[nome].count += 1;

            const isImmediate =
              p.formas_pagamento?.recebimento_imediato === true ||
              (!receivableVendaIds.has(v.id) && p.status_recebimento === 'recebido');
            if (isImmediate) {
              recebidoPdvImediato += val;
            }
          });
        });
      }

      if (channel !== 'pdv') {
        paidOrdersPeriodo.forEach((o: any) => {
          const rawMethod = (o.payment_method || 'online').toLowerCase();
          const label = rawMethod.includes('pix')
            ? 'Online · Pix'
            : rawMethod.includes('card') || rawMethod.includes('credit')
            ? 'Online · Cartão'
            : 'Loja Online';
          if (!payMap[label]) payMap[label] = { nome: label, tipo: 'online', total: 0, count: 0 };
          payMap[label].total += Number(o.final_amount || 0);
          payMap[label].count += 1;
        });
      }

      const paymentBreakdown = Object.values(payMap).sort((a, b) => b.total - a.total);

      // ─── Fluxo Realizado no Período ──────────────────────────────────
      const recebidoOnline = channel === 'pdv' ? 0 : rawOnlinePeriodo;
      const recebidoBaixasContas = allReceivables
        .filter((r: any) => r.status === 'pago' && r.data_recebimento && isDateInRange(r.data_recebimento, range.startDate, range.endDate))
        .reduce((s: number, r: any) => s + Number(r.valor_pago ?? r.valor ?? 0), 0);

      const jaRecebidoPeriodo = recebidoPdvImediato + recebidoOnline + recebidoBaixasContas;

      const despesasPagasPeriodo = allPayables
        .filter((p: any) => p.status === 'pago' && p.data_pagamento && isDateInRange(p.data_pagamento, range.startDate, range.endDate))
        .reduce((s: number, p: any) => s + Number(p.valor_pago ?? p.valor ?? 0), 0);

      const saldoRealizadoPeriodo = jaRecebidoPeriodo - despesasPagasPeriodo;

      // ─── Contas em Aberto (Desdobrado para não gerar ambiguidade) ───
      const receivablesPendentes = allReceivables.filter((r: any) => r.status !== 'pago' && r.status !== 'cancelado');
      const cartoesConciliarList = receivablesPendentes.filter(
        (r: any) => Boolean(r.venda_id) || r.categoria === 'venda_balcao'
      );
      const fiadoOutrosList = receivablesPendentes.filter(
        (r: any) => !r.venda_id && r.categoria !== 'venda_balcao'
      );

      const aReceberCartoesConciliar = cartoesConciliarList.reduce((s: number, r: any) => s + Number(r.valor || 0), 0);
      const aReceberFiadoOutros = fiadoOutrosList.reduce((s: number, r: any) => s + Number(r.valor || 0), 0);
      const aReceberTotalPendente = aReceberCartoesConciliar + aReceberFiadoOutros;

      const payablesPendentes = allPayables.filter((p: any) => p.status !== 'pago' && p.status !== 'cancelado');
      const payablesVencidas = payablesPendentes.filter((p: any) => extractLocalDateStr(p.vencimento) < todayStr);
      const aPagarEmAbertoTotal = payablesPendentes.reduce((s: number, p: any) => s + Number(p.valor || 0), 0);
      const aPagarVencidas = payablesVencidas.reduce((s: number, p: any) => s + Number(p.valor || 0), 0);

      // ─── Operacional: Pedidos Online + Caixa Aberto ──────────────────
      const pedidosOnlinePendentes = ordersNoPeriodo.filter((o: any) =>
        ['pending', 'confirmed', 'preparing', 'processing', 'ready', 'shipped'].includes(o.order_status)
      ).length;
      const pedidosOnlinePagos = paidOrdersPeriodo.length;

      const caixaAberto = !!(caixaRes.data && caixaRes.data.length > 0);
      const saldoCaixaInicial = caixaAberto ? Number(caixaRes.data![0].saldo_inicial || 0) : 0;
      let totalVendasCaixa = 0;
      let vendasDinheiroCaixa = 0;
      let suprimentosCaixa = 0;
      let sangriasCaixa = 0;

      if (caixaAberto) {
        const caixaId = caixaRes.data![0].id;
        const { data: cxVendas } = await supabase
          .from('vendas')
          .select('valor_final, pagamentos_venda(valor, formas_pagamento(tipo))')
          .eq('caixa_id', caixaId)
          .eq('status', 'concluida');

        (cxVendas || []).forEach((v: any) => {
          totalVendasCaixa += Number(v.valor_final || 0);
          (v.pagamentos_venda || []).forEach((p: any) => {
            if (p.formas_pagamento?.tipo === 'dinheiro') {
              vendasDinheiroCaixa += Number(p.valor || 0);
            }
          });
        });

        try {
          const { data: cxMovs } = await supabase
            .from('movimentacoes_caixa')
            .select('tipo, valor')
            .eq('caixa_id', caixaId);
          (cxMovs || []).forEach((m: any) => {
            if (m.tipo === 'suprimento') suprimentosCaixa += Number(m.valor || 0);
            if (m.tipo === 'sangria') sangriasCaixa += Number(m.valor || 0);
          });
        } catch (_) {}
      }

      const esperadoGavetaCaixa = saldoCaixaInicial + vendasDinheiroCaixa + suprimentosCaixa - sangriasCaixa;

      // ─── Gráfico Dinâmico ────────────────────────────────────────────
      const startObj = new Date(`${chartRange.startDate}T12:00:00`);
      const endObj = new Date(`${chartRange.endDate}T12:00:00`);
      const diffDays = Math.max(1, Math.round((endObj.getTime() - startObj.getTime()) / (1000 * 60 * 60 * 24)) + 1);

      const chartOrdersPaid = allOrders.filter((o: any) => o.payment_status === 'paid');
      let chartBuckets: ChartBucket[] = [];
      let chartTitle = `Faturamento — ${chartRange.label}`;

      if (diffDays <= 35) {
        const daysCount = Math.min(diffDays, 35);
        chartBuckets = Array.from({ length: daysCount }).map((_, idx) => {
          const d = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() + idx);
          const dayKey = getLocalDateStr(d);
          const label = daysCount <= 7
            ? d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' }).replace('.', '')
            : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

          const online = channel === 'pdv' ? 0 : chartOrdersPaid
            .filter((o: any) => extractLocalDateStr(o.created_at) === dayKey)
            .reduce((s: number, o: any) => s + Number(o.final_amount || 0), 0);

          const balcao = channel === 'online' ? 0 : allVendas
            .filter((v: any) => extractLocalDateStr(v.created_at) === dayKey)
            .reduce((s: number, v: any) => s + Number(v.valor_final || 0), 0);

          return { label, online, balcao };
        });
      } else {
        // Agrupamento mensal (Ano Atual / Tudo)
        const monthMap: Record<string, { label: string; online: number; balcao: number }> = {};
        const addBucket = (dateIso: string, onlineAdd: number, balcaoAdd: number) => {
          const localStr = extractLocalDateStr(dateIso);
          if (!localStr || !isDateInRange(dateIso, chartRange.startDate, chartRange.endDate)) return;
          const ym = localStr.slice(0, 7);
          if (!monthMap[ym]) {
            const [y, m] = ym.split('-').map(Number);
            const lbl = new Date(y, m - 1, 15).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', '');
            monthMap[ym] = { label: lbl, online: 0, balcao: 0 };
          }
          monthMap[ym].online += onlineAdd;
          monthMap[ym].balcao += balcaoAdd;
        };

        if (channel !== 'pdv') {
          chartOrdersPaid.forEach((o: any) => addBucket(o.created_at, Number(o.final_amount || 0), 0));
        }
        if (channel !== 'online') {
          allVendas.forEach((v: any) => addBucket(v.created_at, 0, Number(v.valor_final || 0)));
        }

        chartBuckets = Object.keys(monthMap)
          .sort()
          .slice(-12)
          .map(k => monthMap[k]);
        chartTitle = `Evolução Mensal — ${chartRange.label}`;
      }

      // ─── Últimas vendas para exibição ────────────────────────────────
      const ultimosPedidosOnline: RecentSaleItem[] = (ultimosOrdersRes.data || []).map((o: any) => ({
        id: o.id,
        canal: 'Online',
        cliente: o.customer_name || 'Cliente Online',
        valor: Number(o.final_amount || 0),
        status: o.order_status,
        statusLabel: STATUS_LABELS[o.order_status] || o.order_status,
        pagamento: o.payment_status === 'paid' ? 'Pago' : 'Aguardando',
        created_at: o.created_at,
      }));

      const ultimasVendasPdv: RecentSaleItem[] = (ultimasVendasRes.data || []).map((v: any) => {
        const pgNames = (v.pagamentos_venda || [])
          .map((p: any) => p.formas_pagamento?.nome)
          .filter(Boolean)
          .join(', ');
        return {
          id: v.id,
          canal: 'PDV',
          cliente: v.customers?.name || 'Consumidor Final',
          valor: Number(v.valor_final || 0),
          status: v.status,
          statusLabel: STATUS_LABELS[v.status] || v.status,
          pagamento: pgNames || 'PDV',
          created_at: v.created_at,
        };
      });

      setData({
        periodLabel: range.label,
        totalPeriodo,
        onlinePeriodo,
        balcaoPeriodo,
        qtdVendasPeriodo,
        ticketMedioPeriodo,
        totalMesAtual,
        onlineMesAtual,
        balcaoMesAtual,
        jaRecebidoPeriodo,
        recebidoPdvImediato,
        recebidoOnline,
        recebidoBaixasContas,
        despesasPagasPeriodo,
        saldoRealizadoPeriodo,
        aReceberTotalPendente,
        aReceberCartoesConciliar,
        aReceberCartoesQtd: cartoesConciliarList.length,
        aReceberFiadoOutros,
        aReceberFiadoQtd: fiadoOutrosList.length,
        aPagarEmAbertoTotal,
        aPagarVencidas,
        aPagarVencidasQtd: payablesVencidas.length,
        pedidosOnlinePendentes,
        pedidosOnlinePagos,
        caixaAberto,
        saldoCaixaInicial,
        totalVendasCaixa,
        vendasDinheiroCaixa,
        suprimentosCaixa,
        sangriasCaixa,
        esperadoGavetaCaixa,
        paymentBreakdown,
        produtosCriticos: (produtosRes.data || []).map((p: any) => ({
          name: p.name,
          stock: Number(p.stock || 0),
          unit: p.unit || 'un',
        })),
        ultimosPedidosOnline,
        ultimasVendasPdv,
        chartTitle,
        chartBuckets,
      });
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Dashboard fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [period, channel, customStart, customEnd]);

  useEffect(() => {
    fetchAll();

    const ch1 = supabase
      .channel('dashboard_realtime_v2')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vendas' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'caixas' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contas_receber' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contas_pagar' }, fetchAll)
      .subscribe();

    return () => {
      supabase.removeChannel(ch1);
    };
  }, [fetchAll]);

  if (loading && !data) {
    return (
      <div className="p-8 space-y-6 animate-pulse">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array(4).fill(0).map((_, i) => <div key={i} className="h-36 bg-white/5 rounded-3xl" />)}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 h-72 bg-white/5 rounded-3xl" />
          <div className="h-72 bg-white/5 rounded-3xl" />
        </div>
      </div>
    );
  }

  const d = data!;
  const chartMax = Math.max(...d.chartBuckets.map(c => c.online + c.balcao), 100);
  const paymentMax = Math.max(...d.paymentBreakdown.map(p => p.total), 1);

  const periodOptions: { id: PeriodPreset; label: string }[] = [
    { id: 'today', label: 'Hoje' },
    { id: 'yesterday', label: 'Ontem' },
    { id: 'last_7_days', label: '7 Dias' },
    { id: 'this_month', label: 'Este Mês' },
    { id: 'last_month', label: 'Mês Passado' },
    { id: 'last_30_days', label: '30 Dias' },
    { id: 'this_year', label: 'Este Ano' },
    { id: 'custom', label: 'Personalizado' },
  ];

  return (
    <div className="p-4 md:p-8 space-y-6">
      {/* ── Header ─────────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold text-white">Painel Geral 🐟</h1>
          <p className="text-gray-400 mt-1 text-sm">
            Visão consolidada · Loja Física + Online ·{' '}
            <span className="text-gray-500">
              Atualizado às {lastUpdated.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => navigate('/admin/financeiro?tab=sales')}
            className="flex items-center gap-2 px-4 py-2.5 bg-gold-500/10 border border-gold-500/30 rounded-xl text-xs text-gold-400 hover:bg-gold-500 hover:text-ink-950 transition-all font-bold uppercase tracking-wider cursor-pointer"
          >
            <FileBarChart2 className="w-4 h-4" />
            Relatórios & Conciliação
          </button>
          <button
            onClick={fetchAll}
            disabled={loading}
            className="flex items-center gap-2 px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-xs text-gray-300 hover:text-white hover:bg-white/10 transition-all font-bold uppercase tracking-widest cursor-pointer"
          >
            <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* ── Barra de Filtros ───────────────────────────────────── */}
      <div className="bg-ink-900 border border-white/10 rounded-3xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 shadow-xl">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-gray-500 uppercase font-black tracking-widest mr-1.5 flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-gold-500" /> Período:
          </span>
          {periodOptions.map(opt => (
            <button
              key={opt.id}
              onClick={() => setPeriod(opt.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                period === opt.id
                  ? 'bg-gold-500 text-ink-950 shadow-md shadow-gold-500/15'
                  : 'bg-ink-950 border border-white/5 text-gray-400 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {period === 'custom' && (
            <div className="flex items-center gap-2 bg-ink-950 p-1.5 rounded-xl border border-white/10">
              <input
                type="date"
                value={customStart}
                onChange={e => setCustomStart(e.target.value)}
                className="bg-transparent text-xs font-bold text-white px-2 py-0.5 focus:outline-none"
                style={{ colorScheme: 'dark' }}
              />
              <span className="text-gray-500 text-xs">até</span>
              <input
                type="date"
                value={customEnd}
                onChange={e => setCustomEnd(e.target.value)}
                className="bg-transparent text-xs font-bold text-white px-2 py-0.5 focus:outline-none"
                style={{ colorScheme: 'dark' }}
              />
            </div>
          )}

          <div className="flex items-center gap-1 bg-ink-950 p-1 rounded-xl border border-white/10">
            <span className="text-[9px] text-gray-500 uppercase font-black tracking-widest px-2 flex items-center gap-1">
              <Filter className="w-3 h-3 text-gold-500" /> Canal:
            </span>
            {[
              { id: 'all', label: 'Todos' },
              { id: 'pdv', label: 'Balcão (PDV)' },
              { id: 'online', label: 'Online' },
            ].map(ch => (
              <button
                key={ch.id}
                onClick={() => setChannel(ch.id as ChannelFilter)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  channel === ch.id
                    ? 'bg-white/15 text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {ch.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Linha 1: 4 KPIs Executivos Sem Ambiguidade ─────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Faturamento Vendido no Período */}
        <motion.div
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 }}
          className="bg-gradient-to-br from-gold-500/15 to-gold-500/5 border border-gold-500/30 rounded-3xl p-5 shadow-xl relative overflow-hidden"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] text-gold-400 font-black uppercase tracking-widest">
                Faturamento Vendido · {d.periodLabel}
              </p>
              <p className="text-3xl font-display font-black text-white mt-1 tabular-nums">
                {formatBRL(d.totalPeriodo)}
              </p>
            </div>
            <div className="p-2.5 bg-gold-500/15 rounded-2xl shrink-0">
              <DollarSign className="w-5 h-5 text-gold-400" />
            </div>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-[11px] font-bold">
            <span className="flex items-center gap-1.5 text-gray-300">
              <span className="w-2 h-2 rounded-full bg-gold-400" />
              Balcão: {formatBRL(d.balcaoPeriodo)}
            </span>
            <span className="flex items-center gap-1.5 text-gray-300">
              <span className="w-2 h-2 rounded-full bg-blue-400" />
              Online: {formatBRL(d.onlinePeriodo)}
            </span>
          </div>

          <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between text-[10px] text-gray-400">
            <span>{d.qtdVendasPeriodo} venda(s) · Ticket {formatBRL(d.ticketMedioPeriodo)}</span>
            <span className="text-gold-400 font-bold" title="Soma de todas as vendas do mês corrente">
              Mês: {formatBRL(d.totalMesAtual)}
            </span>
          </div>
        </motion.div>

        {/* KPI 2: Já Recebido no Período (Entrou em Caixa) */}
        <motion.div
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
          className="bg-ink-900 border border-emerald-500/20 rounded-3xl p-5 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] text-emerald-400 font-black uppercase tracking-widest">
                Já Recebido (Caixa) · {d.periodLabel}
              </p>
              <p className="text-3xl font-display font-black text-emerald-400 mt-1 tabular-nums">
                {formatBRL(d.jaRecebidoPeriodo)}
              </p>
            </div>
            <div className="p-2.5 bg-emerald-500/10 rounded-2xl shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            </div>
          </div>

          <div className="mt-3 space-y-1 text-[11px] text-gray-400">
            <div className="flex justify-between">
              <span>PDV Imediato (Dinheiro/Pix):</span>
              <span className="text-gray-200 font-bold">{formatBRL(d.recebidoPdvImediato)}</span>
            </div>
            <div className="flex justify-between">
              <span>Online Pago + Baixas Receber:</span>
              <span className="text-gray-200 font-bold">{formatBRL(d.recebidoOnline + d.recebidoBaixasContas)}</span>
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-white/5 flex justify-between items-center text-[10px]">
            <span className="text-gray-500">Entradas efetivadas no caixa</span>
            <button
              onClick={() => navigate('/admin/financeiro?tab=ledger')}
              className="text-emerald-400 hover:underline font-bold cursor-pointer"
            >
              Ver Livro Caixa →
            </button>
          </div>
        </motion.div>

        {/* KPI 3: A Receber em Aberto (Total Geral + Origem clara) */}
        <motion.div
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          className="bg-ink-900 border border-amber-500/20 rounded-3xl p-5 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] text-amber-400 font-black uppercase tracking-widest">
                A Receber / Em Aberto (Total)
              </p>
              <p className="text-3xl font-display font-black text-amber-400 mt-1 tabular-nums">
                {formatBRL(d.aReceberTotalPendente)}
              </p>
            </div>
            <div className="p-2.5 bg-amber-500/10 rounded-2xl shrink-0">
              <Wallet className="w-5 h-5 text-amber-400" />
            </div>
          </div>

          <div className="mt-3 space-y-1 text-[11px] text-gray-400">
            <div className="flex justify-between">
              <span>Cartões/PDV a conciliar ({d.aReceberCartoesQtd}):</span>
              <span className="text-amber-200 font-bold">{formatBRL(d.aReceberCartoesConciliar)}</span>
            </div>
            <div className="flex justify-between">
              <span>Fiado / Outros em aberto ({d.aReceberFiadoQtd}):</span>
              <span className="text-gray-200 font-bold">{formatBRL(d.aReceberFiadoOutros)}</span>
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-white/5 flex justify-between items-center text-[10px]">
            <span className="text-gray-500">Acumulado histórico pendente</span>
            <button
              onClick={() => navigate('/admin/financeiro?tab=sales')}
              className="text-amber-400 hover:underline font-bold cursor-pointer"
            >
              Conciliar no Financeiro →
            </button>
          </div>
        </motion.div>

        {/* KPI 4: Despesas & Saldo Líquido Realizado */}
        <motion.div
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}
          className="bg-ink-900 border border-white/10 rounded-3xl p-5 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] text-gray-400 font-black uppercase tracking-widest">
                Saldo Realizado · {d.periodLabel}
              </p>
              <p className={`text-3xl font-display font-black mt-1 tabular-nums ${d.saldoRealizadoPeriodo >= 0 ? 'text-white' : 'text-red-400'}`}>
                {formatBRL(d.saldoRealizadoPeriodo)}
              </p>
            </div>
            <div className="p-2.5 bg-white/5 rounded-2xl shrink-0">
              <TrendingUp className="w-5 h-5 text-gold-400" />
            </div>
          </div>

          <div className="mt-3 space-y-1 text-[11px] text-gray-400">
            <div className="flex justify-between">
              <span>Despesas pagas no período:</span>
              <span className="text-red-400 font-bold">- {formatBRL(d.despesasPagasPeriodo)}</span>
            </div>
            <div className="flex justify-between">
              <span>A pagar vencidas ({d.aPagarVencidasQtd}):</span>
              <span className={d.aPagarVencidas > 0 ? 'text-red-400 font-bold' : 'text-gray-300 font-bold'}>
                {formatBRL(d.aPagarVencidas)}
              </span>
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-white/5 flex justify-between items-center text-[10px]">
            <span className="text-gray-500">Total a pagar: {formatBRL(d.aPagarEmAbertoTotal)}</span>
            <button
              onClick={() => navigate('/admin/financeiro?tab=payables')}
              className="text-gold-400 hover:underline font-bold cursor-pointer"
            >
              Ver Contas →
            </button>
          </div>
        </motion.div>
      </div>

      {/* ── Linha 2: Gráfico + Quebra Pagamentos + Status Operacional ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Gráfico + Formas de Pagamento (2 colunas) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Gráfico de Faturamento */}
          <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
                <TrendingUp className="text-gold-500 w-5 h-5" /> {d.chartTitle}
              </h3>
              <div className="flex items-center gap-4 text-[10px] font-black uppercase">
                <span className="flex items-center gap-1.5 text-blue-400">
                  <div className="w-2.5 h-2.5 rounded-sm bg-blue-400" /> Online
                </span>
                <span className="flex items-center gap-1.5 text-gold-400">
                  <div className="w-2.5 h-2.5 rounded-sm bg-gold-400" /> Balcão
                </span>
              </div>
            </div>

            {d.chartBuckets.length === 0 ? (
              <div className="h-52 flex items-center justify-center text-gray-500 text-sm italic">
                Sem faturamento registrado neste intervalo.
              </div>
            ) : (
              <div className="h-56 flex items-end gap-1.5 px-1 overflow-x-auto pb-1">
                {d.chartBuckets.map((bucket, i) => {
                  const onlinePct = (bucket.online / chartMax) * 100;
                  const balcaoPct = (bucket.balcao / chartMax) * 100;
                  const total = bucket.online + bucket.balcao;
                  return (
                    <div key={i} className="flex-1 min-w-[26px] flex flex-col items-center gap-1 group relative">
                      {/* Tooltip */}
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity bg-ink-950 border border-white/15 text-[10px] font-bold px-2.5 py-1.5 rounded-xl text-center whitespace-nowrap text-white z-20 pointer-events-none shadow-2xl absolute -top-2 -translate-y-full">
                        <div className="text-gold-400">{formatBRL(total)}</div>
                        {bucket.online > 0 && <div className="text-blue-400">Online: {formatBRL(bucket.online)}</div>}
                        {bucket.balcao > 0 && <div className="text-gold-300">Balcão: {formatBRL(bucket.balcao)}</div>}
                      </div>
                      {/* Stacked bars */}
                      <div className="w-full flex flex-col justify-end gap-0.5" style={{ height: '175px' }}>
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${onlinePct}%` }}
                          transition={{ delay: Math.min(i * 0.03, 0.4), duration: 0.6, ease: 'easeOut' }}
                          className="w-full bg-blue-400/75 rounded-t-md min-h-[1px]"
                        />
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${balcaoPct}%` }}
                          transition={{ delay: Math.min(i * 0.03 + 0.05, 0.45), duration: 0.6, ease: 'easeOut' }}
                          className="w-full bg-gold-400/85 rounded-b-sm min-h-[2px]"
                        />
                      </div>
                      <span className="text-[9px] text-gray-500 font-black uppercase truncate max-w-full">
                        {bucket.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Vendas por Forma de Pagamento */}
          <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
                <CreditCard className="text-gold-500 w-5 h-5" /> Vendas por Forma de Pagamento ({d.periodLabel})
              </h3>
              <button
                onClick={() => navigate('/admin/financeiro?tab=sales')}
                className="text-[10px] text-gold-400 hover:underline font-black uppercase tracking-widest cursor-pointer"
              >
                Detalhar e Conciliar →
              </button>
            </div>

            {d.paymentBreakdown.length === 0 ? (
              <p className="text-gray-500 text-xs italic py-4">Nenhuma venda registrada no período e canal selecionados.</p>
            ) : (
              <div className="space-y-3">
                {d.paymentBreakdown.map((item, idx) => {
                  const pct = d.totalPeriodo > 0 ? (item.total / d.totalPeriodo) * 100 : 0;
                  const barPct = (item.total / paymentMax) * 100;
                  return (
                    <div key={idx} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">{item.nome}</span>
                          <span className="text-[10px] text-gray-500">({item.count} {item.count === 1 ? 'pgto' : 'pgtos'})</span>
                        </div>
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="text-[11px] text-gray-400 font-mono">{pct.toFixed(1).replace('.', ',')}%</span>
                          <span className="font-black text-gold-400">{formatBRL(item.total)}</span>
                        </div>
                      </div>
                      <div className="h-2 bg-ink-950 rounded-full overflow-hidden border border-white/5">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            item.tipo === 'online'
                              ? 'bg-blue-400'
                              : item.tipo === 'dinheiro' || item.tipo === 'pix'
                              ? 'bg-emerald-400'
                              : 'bg-gold-500'
                          }`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Status Operacional (1 coluna) */}
        <div className="space-y-4">
          {/* Caixa PDV */}
          <div className={`rounded-3xl p-5 border shadow-xl ${d.caixaAberto ? 'bg-green-500/5 border-green-500/20' : 'bg-ink-900 border-white/10'}`}>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-xl ${d.caixaAberto ? 'bg-green-500/10' : 'bg-gray-500/10'}`}>
                  <Calculator className={`w-5 h-5 ${d.caixaAberto ? 'text-green-400' : 'text-gray-500'}`} />
                </div>
                <div>
                  <p className="text-xs font-black text-white uppercase tracking-wide">Caixa PDV</p>
                  <span className={`text-[9px] font-black uppercase ${d.caixaAberto ? 'text-green-400' : 'text-gray-500'}`}>
                    {d.caixaAberto ? '● Aberto' : '○ Fechado'}
                  </span>
                </div>
              </div>
              <button
                onClick={() => navigate('/admin/financeiro?tab=caixas')}
                className="text-[10px] text-gray-400 hover:text-gold-400 font-bold cursor-pointer"
              >
                Turnos →
              </button>
            </div>
            {d.caixaAberto && (
              <div className="space-y-1.5 text-xs pt-2 border-t border-white/5">
                <div className="flex justify-between">
                  <span className="text-gray-400">Fundo inicial:</span>
                  <span className="text-gray-200 font-bold">{formatBRL(d.saldoCaixaInicial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Vendas no turno (total):</span>
                  <span className="text-green-400 font-bold">{formatBRL(d.totalVendasCaixa)}</span>
                </div>
                {(d.suprimentosCaixa > 0 || d.sangriasCaixa > 0) && (
                  <div className="flex justify-between text-[11px]">
                    <span className="text-gray-500">Supr. / Sangrias:</span>
                    <span className="text-gray-300 font-bold">
                      +{formatBRL(d.suprimentosCaixa)} / -{formatBRL(d.sangriasCaixa)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-1 border-t border-white/5">
                  <span className="text-gray-400">Esperado na gaveta (espécie):</span>
                  <span className="text-gold-400 font-black">{formatBRL(d.esperadoGavetaCaixa)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Pedidos Online */}
          <div className="bg-ink-900 border border-white/10 rounded-3xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-500/10 rounded-xl">
                  <Globe className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                  <p className="text-xs font-black text-white uppercase tracking-wide">Loja Online</p>
                  <p className="text-[10px] text-gray-500">{d.periodLabel}</p>
                </div>
              </div>
              <button
                onClick={() => navigate('/admin/pedidos')}
                className="text-[10px] text-blue-400 hover:underline font-bold cursor-pointer"
              >
                Pedidos →
              </button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-400">Pedidos pagos:</span>
                <span className="text-green-400 font-bold">{d.pedidosOnlinePagos}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Em andamento:</span>
                <span className="text-yellow-400 font-bold">{d.pedidosOnlinePendentes}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Faturado no período:</span>
                <span className="text-white font-bold">{formatBRL(d.onlinePeriodo)}</span>
              </div>
              <div className="flex justify-between text-[11px] pt-1 border-t border-white/5">
                <span className="text-gray-500">Online no Mês:</span>
                <span className="text-blue-300 font-bold">{formatBRL(d.onlineMesAtual)}</span>
              </div>
            </div>
          </div>

          {/* Estoque Crítico */}
          {d.produtosCriticos.length > 0 && (
            <div className="bg-red-500/5 border border-red-500/20 rounded-3xl p-5">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-red-500/10 rounded-xl">
                    <AlertTriangle className="w-5 h-5 text-red-400" />
                  </div>
                  <p className="text-xs font-black text-red-400 uppercase tracking-wide">Estoque Crítico</p>
                </div>
                <button
                  onClick={() => navigate('/admin/produtos')}
                  className="text-[10px] text-red-400 hover:underline font-bold cursor-pointer"
                >
                  Ver todos →
                </button>
              </div>
              <div className="space-y-1.5">
                {d.produtosCriticos.slice(0, 4).map((p, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span className="text-gray-300 truncate pr-2">{p.name.trim()}</span>
                    <span className="text-red-400 font-black shrink-0">
                      {p.stock} {p.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Linha 3: Últimas Vendas (Online / PDV) + Atalhos ───── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Últimas Vendas */}
        <div className="lg:col-span-2 bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2">
              <ShoppingCart className="text-blue-400 w-5 h-5" />
              <h3 className="text-base font-display font-bold text-white">Últimas Movimentações</h3>
              <div className="flex bg-ink-950 border border-white/10 rounded-xl p-0.5 ml-2">
                <button
                  onClick={() => setRecentTab('online')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    recentTab === 'online' ? 'bg-blue-500 text-white' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Loja Online
                </button>
                <button
                  onClick={() => setRecentTab('pdv')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    recentTab === 'pdv' ? 'bg-gold-500 text-ink-950' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Balcão PDV
                </button>
              </div>
            </div>

            <button
              onClick={() => navigate(recentTab === 'online' ? '/admin/pedidos' : '/admin/financeiro?tab=sales')}
              className="text-[10px] text-gray-400 hover:text-gold-400 font-black uppercase tracking-widest transition-colors flex items-center gap-1 cursor-pointer"
            >
              Ver todos <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-2">
            {(recentTab === 'online' ? d.ultimosPedidosOnline : d.ultimasVendasPdv).length === 0 ? (
              <p className="text-gray-600 italic text-sm text-center py-8">
                Nenhuma venda {recentTab === 'online' ? 'online' : 'de balcão'} registrada ainda.
              </p>
            ) : (
              (recentTab === 'online' ? d.ultimosPedidosOnline : d.ultimasVendasPdv).map((item) => (
                <div key={item.id} className="flex items-center justify-between bg-white/3 hover:bg-white/5 border border-white/5 rounded-2xl px-4 py-3 transition-all">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      item.canal === 'Online' ? 'bg-blue-500/10 text-blue-400' : 'bg-gold-500/10 text-gold-400'
                    }`}>
                      {item.canal === 'Online' ? <ShoppingBag className="w-4 h-4" /> : <Store className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{item.cliente}</p>
                      <p className="text-[10px] text-gray-500 truncate">
                        {formatDateTimeBR(item.created_at)} · {item.pagamento}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${STATUS_COLORS[item.status] || 'text-gray-400 bg-white/5 border-white/10'}`}>
                      {item.statusLabel}
                    </span>
                    <span className="text-xs font-black text-white tabular-nums">{formatBRL(item.valor)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Atalhos Rápidos */}
        <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl">
          <h3 className="text-base font-display font-bold text-white mb-5 flex items-center gap-2">
            ⚡ Atalhos Rápidos
          </h3>
          <div className="space-y-3">
            {[
              { label: 'PDV / Caixa', sub: 'Abrir o caixa de vendas', onClick: () => navigate('/admin/pdv'), icon: Calculator, color: 'gold' },
              { label: 'Fluxo & Livro Caixa', sub: 'Extrato completo e DRE', onClick: () => navigate('/admin/financeiro?tab=ledger'), icon: TrendingUp, color: 'green' },
              { label: 'Vendas & Conciliação', sub: 'Baixar cartões e conferir vendas', onClick: () => navigate('/admin/financeiro?tab=sales'), icon: CreditCard, color: 'amber' },
              { label: 'Gerenciar Pedidos', sub: 'Ver pedidos online', onClick: () => navigate('/admin/pedidos'), icon: ShoppingCart, color: 'blue' },
              { label: 'Estoque', sub: 'Ajustes e transferências', onClick: () => navigate('/admin/estoque'), icon: Package, color: 'purple' },
              { label: 'Clientes', sub: 'Base de clientes', onClick: () => navigate('/admin/clientes'), icon: Users, color: 'pink' },
              { label: 'Ver Vitrine', sub: 'Como o cliente vê', onClick: () => window.open('/', '_blank'), icon: Store, color: 'gray' },
            ].map((item, i) => {
              const colorMap: Record<string, string> = {
                gold: 'bg-gold-500/10 text-gold-500 group-hover:bg-gold-500 group-hover:text-ink-950',
                blue: 'bg-blue-500/10 text-blue-400 group-hover:bg-blue-500 group-hover:text-white',
                purple: 'bg-purple-500/10 text-purple-400 group-hover:bg-purple-500 group-hover:text-white',
                green: 'bg-green-500/10 text-green-400 group-hover:bg-green-500 group-hover:text-white',
                pink: 'bg-pink-500/10 text-pink-400 group-hover:bg-pink-500 group-hover:text-white',
                amber: 'bg-amber-500/10 text-amber-500 group-hover:bg-amber-500 group-hover:text-ink-950',
                gray: 'bg-white/5 text-gray-400 group-hover:bg-white/20 group-hover:text-white',
              };
              return (
                <button
                  key={i}
                  onClick={item.onClick}
                  className="w-full flex items-center justify-between p-3 bg-white/3 hover:bg-white/5 rounded-2xl border border-white/5 hover:border-white/10 transition-all text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-xl transition-all ${colorMap[item.color]}`}>
                      <item.icon className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-white">{item.label}</p>
                      <p className="text-[10px] text-gray-500">{item.sub}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-gray-600 group-hover:text-white transition-colors" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
