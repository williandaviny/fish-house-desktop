import React, { useState, useEffect, useMemo } from 'react';
import {
  TrendingUp,
  DollarSign,
  Filter,
  CheckCircle2,
  AlertTriangle,
  Plus,
  FileText,
  RefreshCcw,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  Calculator,
  ExternalLink,
  Printer,
  Repeat,
  RotateCcw,
  Search,
  Download,
  Trash2,
  Bell,
  CheckCircle,
  CalendarDays,
  CreditCard,
  BookOpen,
  CheckSquare,
  Square,
  Store,
  Globe,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { motion, AnimatePresence } from 'motion/react';
import { downloadFiscalDocumentBlob, triggerPrintAndDownload } from '../services/fiscal/fiscalService';
import { LiquidationModal } from '../components/financial/LiquidationModal';
import { RecurringExpensesManager } from '../components/financial/RecurringExpensesManager';
import {
  PeriodPreset,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  getLocalDateStr,
  getPeriodRange,
  extractLocalDateStr,
  isDateInRange,
  exportToCSV,
} from '../utils/formatters';
import {
  printExecutiveFinancialReport,
  ReportMode,
  ReportPaymentSummaryRow,
  ReportLedgerRow,
  ReportSaleRow,
  ReportCaixaRow,
} from '../utils/financialReport';

type Company = {
  id: string;
  nome_fantasia: string;
};

type Supplier = {
  id: string;
  razao_social: string;
  nome_fantasia?: string;
};

type AccountsPayable = {
  id: string;
  empresa_id: string;
  descricao: string;
  categoria: string;
  valor: number;
  vencimento: string;
  status: 'pendente' | 'pago' | 'atrasado' | 'cancelado';
  data_pagamento?: string;
  forma_pagamento?: string;
  valor_pago?: number;
  juros_multa?: number;
  desconto?: number;
  documento_numero?: string;
  chave_nfe?: string;
  observacoes?: string;
  recorrente_id?: string;
  fornecedores?: { nome_fantasia: string; razao_social: string };
  empresas?: { nome_fantasia: string };
};

type AccountsReceivable = {
  id: string;
  empresa_id: string;
  venda_id?: string | null;
  descricao: string;
  categoria: string;
  valor: number;
  vencimento: string;
  status: 'pendente' | 'pago' | 'atrasado' | 'cancelado';
  data_recebimento?: string;
  forma_pagamento?: string;
  valor_pago?: number;
  juros_multa?: number;
  desconto?: number;
  observacoes?: string;
  cliente_nome?: string;
  empresas?: { nome_fantasia: string };
};

type CaixaMov = {
  id: string;
  created_at: string;
  caixa_id: string;
  empresa_id?: string;
  tipo: 'suprimento' | 'sangria';
  valor: number;
  motivo: string;
  operador_nome?: string;
};

type CaixaLog = {
  id: string;
  created_at: string;
  data_abertura: string;
  data_fechamento?: string;
  saldo_inicial: number;
  saldo_final?: number;
  status: 'aberto' | 'fechado';
  empresa_id: string;
  empresas?: { nome_fantasia: string };
  total_vendas?: number;
  vendas_dinheiro?: number;
  suprimentos?: number;
  sangrias?: number;
  esperado_dinheiro?: number;
};

type FinancialTab = 'ledger' | 'sales' | 'payables' | 'receivables' | 'recorrentes' | 'caixas' | 'fiscal';

const VALID_TABS: FinancialTab[] = ['ledger', 'sales', 'payables', 'receivables', 'recorrentes', 'caixas', 'fiscal'];

export default function AdminFinancial() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab') as FinancialTab | null;
  const [activeTab, setActiveTabState] = useState<FinancialTab>(
    initialTabParam && VALID_TABS.includes(initialTabParam) ? initialTabParam : 'ledger'
  );

  const setActiveTab = (tab: FinancialTab) => {
    setActiveTabState(tab);
    setSearchParams({ tab }, { replace: true });
  };

  useEffect(() => {
    const param = searchParams.get('tab') as FinancialTab | null;
    if (param && VALID_TABS.includes(param) && param !== activeTab) {
      setActiveTabState(param);
    }
  }, [searchParams, activeTab]);

  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  const [payables, setPayables] = useState<AccountsPayable[]>([]);
  const [receivables, setReceivables] = useState<AccountsReceivable[]>([]);
  const [caixas, setCaixas] = useState<CaixaLog[]>([]);
  const [caixaMovs, setCaixaMovs] = useState<CaixaMov[]>([]);
  const [pdvSales, setPdvSales] = useState<any[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<any[]>([]);

  // Fiscal states
  const [vendasFiscal, setVendasFiscal] = useState<any[]>([]);
  const [docsFiscal, setDocsFiscal] = useState<any[]>([]);
  const [tefTransactions, setTefTransactions] = useState<any[]>([]);
  const [loadingFiscal, setLoadingFiscal] = useState(false);
  const [emittingSaleId, setEmittingSaleId] = useState<string | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  // Filtros globais
  const [filterCompany, setFilterCompany] = useState('all');
  const [filterPeriod, setFilterPeriod] = useState<PeriodPreset>('this_month');
  const [filterStatus, setFilterStatus] = useState<'all' | 'vencidas' | 'vence_hoje' | 'a_vencer' | 'pago'>('all');
  const [filterPayMethod, setFilterPayMethod] = useState<string>('all');
  const [customStartDate, setCustomStartDate] = useState(() => getLocalDateStr(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [customEndDate, setCustomEndDate] = useState(() => getLocalDateStr());
  const [searchQuery, setSearchQuery] = useState('');

  // Filtros locais do Livro Caixa e Vendas/Conciliação
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'all' | 'entrada' | 'saida'>('all');
  const [salesChannelFilter, setSalesChannelFilter] = useState<'all' | 'PDV' | 'Online'>('all');
  const [salesConcilFilter, setSalesConcilFilter] = useState<'all' | 'conciliada' | 'pendente' | 'cancelada'>('all');

  // Seleção para conciliação / baixa em lote
  const [selectedReceivableIds, setSelectedReceivableIds] = useState<string[]>([]);
  const [isReconcilingBatch, setIsReconcilingBatch] = useState(false);

  // Liquidation Modal State
  const [activeLiquidation, setActiveLiquidation] = useState<{
    item: AccountsPayable | AccountsReceivable;
    type: 'payable' | 'receivable';
  } | null>(null);

  // Launch Modals
  const [isPayableModalOpen, setIsPayableModalOpen] = useState(false);
  const [isReceivableModalOpen, setIsReceivableModalOpen] = useState(false);

  const [newPayable, setNewPayable] = useState({
    descricao: '',
    categoria: 'aluguel',
    valor: '',
    vencimento: getLocalDateStr(),
    empresa_id: '',
    fornecedor_id: '',
    is_parcelado: false,
    qtd_parcelas: 2,
    tipo_divisao: 'total' as 'total' | 'por_parcela',
    intervalo: 'mensal' as 'mensal' | 'quinzenal' | 'semanal',
  });

  const [newReceivable, setNewReceivable] = useState({
    descricao: '',
    categoria: 'venda_balcao',
    valor: '',
    vencimento: getLocalDateStr(),
    empresa_id: '',
    cliente_nome: '',
  });

  const [isSavingPayable, setIsSavingPayable] = useState(false);
  const [isSavingReceivable, setIsSavingReceivable] = useState(false);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 5000);
  };

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      const [compsRes, supsRes] = await Promise.all([
        supabase.from('empresas').select('id, nome_fantasia'),
        supabase.from('fornecedores').select('id, razao_social, nome_fantasia').order('razao_social'),
      ]);

      const comps = compsRes.data || [];
      setCompanies(comps);
      if (comps.length > 0) {
        setNewPayable(prev => ({ ...prev, empresa_id: prev.empresa_id || comps[0].id }));
        setNewReceivable(prev => ({ ...prev, empresa_id: prev.empresa_id || comps[0].id }));
      }
      setSuppliers(supsRes.data || []);

      await fetchFinancialRecords();
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao carregar dados financeiros: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchFinancialRecords = async () => {
    const [payRes, recRes, cxRes, vendasRes, ordersRes] = await Promise.all([
      supabase
        .from('contas_pagar')
        .select('*, fornecedores(razao_social, nome_fantasia), empresas(nome_fantasia)')
        .order('vencimento', { ascending: true })
        .limit(2000),
      supabase
        .from('contas_receber')
        .select('*, empresas(nome_fantasia)')
        .order('vencimento', { ascending: true })
        .limit(2000),
      supabase
        .from('caixas')
        .select('*, empresas(nome_fantasia)')
        .order('created_at', { ascending: false })
        .limit(60),
      supabase
        .from('vendas')
        .select('id, created_at, caixa_id, empresa_id, valor_total, desconto, acrescimo, valor_final, status, status_fiscal, observacoes, customers:cliente_id(name), empresas(nome_fantasia), pagamentos_venda(id, valor, parcelas, status_recebimento, data_prevista, formas_pagamento(id, nome, tipo, recebimento_imediato, taxa))')
        .order('created_at', { ascending: false })
        .limit(2000),
      supabase
        .from('orders')
        .select('id, created_at, customer_name, payment_method, payment_status, order_status, total_amount, final_amount')
        .order('created_at', { ascending: false })
        .limit(2000),
    ]);

    let movsList: CaixaMov[] = [];
    try {
      const { data: movsData } = await supabase
        .from('movimentacoes_caixa')
        .select('id, created_at, caixa_id, empresa_id, tipo, valor, motivo, operador_nome')
        .order('created_at', { ascending: false })
        .limit(2000);
      movsList = (movsData || []).map((m: any) => ({
        ...m,
        valor: Number(m.valor || 0),
      }));
    } catch (_) {
      movsList = [];
    }

    setPayables(
      (payRes.data || []).map((p: any) => ({
        ...p,
        valor: Number(p.valor || 0),
        valor_pago: p.valor_pago != null ? Number(p.valor_pago) : undefined,
      }))
    );

    setReceivables(
      (recRes.data || []).map((r: any) => ({
        ...r,
        valor: Number(r.valor || 0),
        valor_pago: r.valor_pago != null ? Number(r.valor_pago) : undefined,
      }))
    );

    const salesData = vendasRes.data || [];
    setPdvSales(salesData);
    setOnlineOrders(ordersRes.data || []);
    setCaixaMovs(movsList);

    // Monta visão precisa dos Turnos de Caixa (Dinheiro na gaveta vs Vendas totais)
    const cx = cxRes.data || [];
    const salesTotalsByCaixa: Record<string, { total: number; dinheiro: number }> = {};
    salesData
      .filter((s: any) => s.status === 'concluida' && s.caixa_id)
      .forEach((s: any) => {
        if (!salesTotalsByCaixa[s.caixa_id]) {
          salesTotalsByCaixa[s.caixa_id] = { total: 0, dinheiro: 0 };
        }
        salesTotalsByCaixa[s.caixa_id].total += Number(s.valor_final || 0);
        (s.pagamentos_venda || []).forEach((p: any) => {
          if (p.formas_pagamento?.tipo === 'dinheiro') {
            salesTotalsByCaixa[s.caixa_id].dinheiro += Number(p.valor || 0);
          }
        });
      });

    const movTotalsByCaixa: Record<string, { suprimentos: number; sangrias: number }> = {};
    movsList.forEach(m => {
      if (!movTotalsByCaixa[m.caixa_id]) {
        movTotalsByCaixa[m.caixa_id] = { suprimentos: 0, sangrias: 0 };
      }
      if (m.tipo === 'suprimento') movTotalsByCaixa[m.caixa_id].suprimentos += m.valor;
      if (m.tipo === 'sangria') movTotalsByCaixa[m.caixa_id].sangrias += m.valor;
    });

    setCaixas(
      cx.map((c: any) => {
        const sTot = salesTotalsByCaixa[c.id] || { total: 0, dinheiro: 0 };
        const mTot = movTotalsByCaixa[c.id] || { suprimentos: 0, sangrias: 0 };
        const saldoInicial = Number(c.saldo_inicial || 0);
        const esperadoDinheiro = saldoInicial + sTot.dinheiro + mTot.suprimentos - mTot.sangrias;
        return {
          ...c,
          saldo_inicial: saldoInicial,
          saldo_final: c.saldo_final != null ? Number(c.saldo_final) : undefined,
          total_vendas: sTot.total,
          vendas_dinheiro: sTot.dinheiro,
          suprimentos: mTot.suprimentos,
          sangrias: mTot.sangrias,
          esperado_dinheiro: esperadoDinheiro,
        };
      })
    );
    setSelectedReceivableIds([]);
  };

  const fetchFiscalData = async () => {
    setLoadingFiscal(true);
    try {
      const [salesRes, docsRes, tefRes] = await Promise.all([
        supabase
          .from('vendas')
          .select('id, created_at, valor_total, valor_final, desconto, acrescimo, status, status_fiscal, cliente_id, customers:cliente_id(name)')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('documentos_fiscais')
          .select('id, referencia_id, referencia_tipo, tipo_documento, status, pdf_url, xml_url, protocolo, erro_retorno, created_at, chave')
          .eq('referencia_tipo', 'venda')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('tef_transacoes')
          .select('id, venda_id, nsu, autorizacao, rede, bandeira, valor, tipo, parcelas, status, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      if (salesRes.error) throw salesRes.error;
      if (docsRes.error) throw docsRes.error;

      setVendasFiscal(salesRes.data || []);
      setDocsFiscal(docsRes.data || []);
      setTefTransactions(tefRes.data || []);
    } catch (err: any) {
      console.error('Erro ao buscar dados fiscais:', err);
      showNotification('error', 'Erro ao carregar dados fiscais: ' + err.message);
    } finally {
      setLoadingFiscal(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'fiscal') {
      fetchFiscalData();
    }
  }, [activeTab]);

  const handleEmitInvoice = async (saleId: string) => {
    setEmittingSaleId(saleId);
    try {
      const { data, error } = await supabase.functions.invoke('nfe-io-invoice', {
        body: {
          referencia_tipo: 'venda',
          referencia_id: saleId,
          tipo_documento: 'nfce',
        },
      });
      if (error) throw error;
      if (data && !data.success) {
        throw new Error(data.error || data.message || 'Erro de validação ou processamento na API');
      }

      showNotification('success', 'Enviado para a SEFAZ... Verificando autorização.');
      await new Promise(r => setTimeout(r, 4000));
      await fetchFiscalData();
      showNotification('success', 'Status da Nota Fiscal atualizado com a SEFAZ! ✨');
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Falha ao emitir nota: ' + err.message);
      await fetchFiscalData();
    } finally {
      setEmittingSaleId(null);
    }
  };

  const handlePrintLocalReceipt = (venda: any) => {
    if (!venda) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    printWindow.document.write(`
      <html>
        <head>
          <title>Comprovante de Venda - Fish House</title>
          <style>
            @page { margin: 0; }
            body { font-family: 'Courier New', Courier, monospace; padding: 15px; width: 80mm; margin: 0 auto; color: black; font-size: 11px; line-height: 1.3; }
            .center { text-align: center; }
            .line { border-bottom: 1px dashed #000; margin: 8px 0; }
            .flex-bw { display: flex; justify-content: space-between; font-weight: bold; }
          </style>
        </head>
        <body onload="window.print(); window.close();">
          <div class="center">
            <h2 style="margin: 0; font-size: 14px;">FISH HOUSE PEIXARIA</h2>
            <p style="margin: 2px 0; font-size: 10px;">COMPROVANTE DE VENDA</p>
            <p style="margin: 0; font-size: 9px;">${formatDateTimeBR(venda.created_at)}</p>
          </div>
          <div class="line"></div>
          <div><strong>CLIENTE:</strong> ${venda.customers?.name || 'Consumidor Final'}</div>
          <div class="line"></div>
          <div class="flex-bw" style="font-size: 13px;">
            <span>TOTAL FINAL:</span>
            <span>${formatBRL(venda.valor_final)}</span>
          </div>
          <div class="line"></div>
          <div class="center" style="font-size: 9px; margin-top: 10px;">
            Obrigado pela preferência!<br/>Fish House Peixaria Premium
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleDownloadFiscalDoc = async (invoiceIdOrChave: string, format: 'pdf' | 'xml', _directUrl?: string, vendaObj?: any) => {
    if (!invoiceIdOrChave) {
      showNotification('error', 'Identificador da nota não encontrado.');
      return;
    }
    const docKey = `${invoiceIdOrChave}_${format}`;
    setLoadingDocId(docKey);
    try {
      const res = await downloadFiscalDocumentBlob(invoiceIdOrChave, format, vendaObj?.id);
      if (res) {
        triggerPrintAndDownload(res.blobUrl, res.filename, res.directUrl);
        showNotification('success', `${format.toUpperCase()} aberto com sucesso! ✨`);
      } else {
        showNotification('error', `Não foi possível obter o ${format.toUpperCase()} da SEFAZ no momento.`);
      }
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Falha ao obter ' + format.toUpperCase() + ': ' + err.message);
    } finally {
      setLoadingDocId(null);
    }
  };

  const handlePrintTefReceipt = (receipt: string) => {
    if (!receipt) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    printWindow.document.write(`
      <html>
        <head>
          <title>Comprovante TEF - Fish House</title>
          <style>
            @page { margin: 0; }
            body { font-family: 'Courier New', Courier, monospace; padding: 15px; width: 80mm; margin: 0 auto; color: black; font-size: 11px; line-height: 1.2; }
          </style>
        </head>
        <body onload="window.print(); window.close();">
          <div style="white-space: pre-wrap; font-family: monospace;">${receipt}</div>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  // Today's local date reference
  const todayStr = getLocalDateStr();
  const periodRange = useMemo(
    () => getPeriodRange(filterPeriod, customStartDate, customEndDate),
    [filterPeriod, customStartDate, customEndDate]
  );

  // Liquidation Confirmation
  const handleConfirmLiquidation = async (data: {
    paymentDate: string;
    finalValue: number;
    paymentMethod: string;
    jurosMulta: number;
    desconto: number;
    notes: string;
  }) => {
    if (!activeLiquidation) return;
    const { item, type } = activeLiquidation;

    try {
      if (type === 'payable') {
        const { error } = await supabase
          .from('contas_pagar')
          .update({
            status: 'pago',
            data_pagamento: data.paymentDate,
            valor_pago: data.finalValue,
            forma_pagamento: data.paymentMethod,
            juros_multa: data.jurosMulta,
            desconto: data.desconto,
            observacoes: data.notes || (item as AccountsPayable).observacoes || null,
          })
          .eq('id', item.id);
        if (error) throw error;
        showNotification('success', `Conta "${item.descricao}" baixada com sucesso como PAGA!`);
      } else {
        const recItem = item as AccountsReceivable;
        const { error } = await supabase
          .from('contas_receber')
          .update({
            status: 'pago',
            data_recebimento: data.paymentDate,
            valor_pago: data.finalValue,
            forma_pagamento: data.paymentMethod,
            juros_multa: data.jurosMulta,
            desconto: data.desconto,
            observacoes: data.notes || recItem.observacoes || null,
          })
          .eq('id', item.id);
        if (error) throw error;

        // Se vinculada a uma venda do PDV, marca os pagamentos da venda como recebidos
        if (recItem.venda_id) {
          await supabase
            .from('pagamentos_venda')
            .update({ status_recebimento: 'recebido' })
            .eq('venda_id', recItem.venda_id);
        }

        showNotification('success', `Conta "${item.descricao}" baixada com sucesso como RECEBIDA!`);
      }

      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Falha ao liquidar conta: ' + err.message);
    } finally {
      setActiveLiquidation(null);
    }
  };

  // Conciliação / Recebimento em Lote
  const handleBatchReconcile = async (idsToReconcile: string[]) => {
    if (idsToReconcile.length === 0) return;
    const targets = receivables.filter(r => idsToReconcile.includes(r.id) && r.status !== 'pago' && r.status !== 'cancelado');
    if (targets.length === 0) return;

    const totalSum = targets.reduce((s, t) => s + t.valor, 0);
    if (!confirm(`Confirmar conciliação / recebimento de ${targets.length} título(s) totalizando ${formatBRL(totalSum)} com data de hoje (${formatDateBR(todayStr)})?`)) {
      return;
    }

    setIsReconcilingBatch(true);
    try {
      const targetIds = targets.map(t => t.id);
      const { error } = await supabase
        .from('contas_receber')
        .update({
          status: 'pago',
          data_recebimento: todayStr,
        })
        .in('id', targetIds);

      if (error) throw error;

      const vendaIds = Array.from(new Set(targets.map(t => t.venda_id).filter(Boolean) as string[]));
      if (vendaIds.length > 0) {
        await supabase
          .from('pagamentos_venda')
          .update({ status_recebimento: 'recebido' })
          .in('venda_id', vendaIds);
      }

      showNotification('success', `${targets.length} título(s) conciliado(s) (${formatBRL(totalSum)})! ✨`);
      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Erro na conciliação em lote: ' + err.message);
    } finally {
      setIsReconcilingBatch(false);
    }
  };

  // Reopen / Estornar Title
  const handleReopenBill = async (id: string, type: 'payable' | 'receivable') => {
    if (!confirm('Deseja estornar esta baixa e reabrir o título como PENDENTE?')) return;
    try {
      if (type === 'payable') {
        const { error } = await supabase
          .from('contas_pagar')
          .update({ status: 'pendente', data_pagamento: null, valor_pago: null })
          .eq('id', id);
        if (error) throw error;
        showNotification('success', 'Conta a Pagar reaberta como PENDENTE!');
      } else {
        const recItem = receivables.find(r => r.id === id);
        const { error } = await supabase
          .from('contas_receber')
          .update({ status: 'pendente', data_recebimento: null, valor_pago: null })
          .eq('id', id);
        if (error) throw error;
        if (recItem?.venda_id) {
          await supabase
            .from('pagamentos_venda')
            .update({ status_recebimento: 'pendente' })
            .eq('venda_id', recItem.venda_id);
        }
        showNotification('success', 'Conta a Receber reaberta como PENDENTE!');
      }
      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Falha ao reabrir conta: ' + err.message);
    }
  };

  // Delete Bill
  const handleDeleteBill = async (id: string, type: 'payable' | 'receivable') => {
    if (!confirm('Deseja realmente excluir este lançamento financeiro?')) return;
    try {
      const table = type === 'payable' ? 'contas_pagar' : 'contas_receber';
      const { error } = await supabase.from(table).delete().eq('id', id);
      if (error) throw error;
      showNotification('success', 'Lançamento excluído com sucesso.');
      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Falha ao excluir lançamento: ' + err.message);
    }
  };

  // Save Manual Payable
  const handleSavePayable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPayable.descricao || !newPayable.valor || !newPayable.empresa_id) return;

    setIsSavingPayable(true);
    try {
      const rawValor = Number(newPayable.valor);
      const parcelasQtd = newPayable.is_parcelado ? Math.max(2, Math.min(60, Number(newPayable.qtd_parcelas) || 2)) : 1;
      const valorPorParcela = newPayable.is_parcelado
        ? (newPayable.tipo_divisao === 'total' ? Number((rawValor / parcelasQtd).toFixed(2)) : rawValor)
        : rawValor;

      const itemsToInsert = [];
      const [ano, mes, dia] = newPayable.vencimento.split('-').map(Number);

      for (let i = 0; i < parcelasQtd; i++) {
        let dueDate: Date;
        if (newPayable.intervalo === 'quinzenal') {
          dueDate = new Date(ano, mes - 1, dia + i * 15);
        } else if (newPayable.intervalo === 'semanal') {
          dueDate = new Date(ano, mes - 1, dia + i * 7);
        } else {
          dueDate = new Date(ano, mes - 1 + i, dia);
          if (dueDate.getDate() !== dia && dia > 28) {
            dueDate = new Date(ano, mes - 1 + i + 1, 0);
          }
        }

        const dateStr = getLocalDateStr(dueDate);
        const descFinal = parcelasQtd > 1
          ? `${newPayable.descricao.trim()} (${i + 1}/${parcelasQtd})`
          : newPayable.descricao.trim();

        itemsToInsert.push({
          descricao: descFinal,
          categoria: newPayable.categoria,
          valor: valorPorParcela,
          vencimento: dateStr,
          empresa_id: newPayable.empresa_id,
          fornecedor_id: newPayable.fornecedor_id || null,
          status: 'pendente',
        });
      }

      const { error } = await supabase.from('contas_pagar').insert(itemsToInsert);
      if (error) throw error;

      showNotification(
        'success',
        parcelasQtd > 1
          ? `Lançamento parcelado em ${parcelasQtd}x de ${formatBRL(valorPorParcela)} cadastrado com sucesso!`
          : 'Conta a Pagar cadastrada com sucesso!'
      );
      setIsPayableModalOpen(false);
      setNewPayable(prev => ({
        ...prev,
        descricao: '',
        valor: '',
        fornecedor_id: '',
        is_parcelado: false,
        qtd_parcelas: 2,
      }));
      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Falha ao cadastrar: ' + err.message);
    } finally {
      setIsSavingPayable(false);
    }
  };

  // Save Manual Receivable
  const handleSaveReceivable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReceivable.descricao || !newReceivable.valor || !newReceivable.empresa_id) return;

    setIsSavingReceivable(true);
    try {
      const { error } = await supabase.from('contas_receber').insert([{
        descricao: newReceivable.descricao,
        categoria: newReceivable.categoria,
        valor: Number(newReceivable.valor),
        vencimento: newReceivable.vencimento,
        empresa_id: newReceivable.empresa_id,
        cliente_nome: newReceivable.cliente_nome || 'Cliente Geral',
        status: 'pendente',
      }]);
      if (error) throw error;

      showNotification('success', 'Conta a Receber cadastrada com sucesso!');
      setIsReceivableModalOpen(false);
      setNewReceivable(prev => ({ ...prev, descricao: '', valor: '', cliente_nome: '' }));
      await fetchFinancialRecords();
    } catch (err: any) {
      showNotification('error', 'Falha ao cadastrar: ' + err.message);
    } finally {
      setIsSavingReceivable(false);
    }
  };

  // Helpers de filtro por período e forma de pagamento
  const matchesPeriod = (dateStr?: string | null) => {
    if (filterPeriod === 'all') return true;
    return isDateInRange(dateStr, periodRange.startDate, periodRange.endDate);
  };

  const matchesPayableStatus = (p: AccountsPayable) => {
    if (filterStatus === 'all') return true;
    if (filterStatus === 'pago') return p.status === 'pago';
    if (p.status !== 'pago' && p.status !== 'cancelado') {
      const venc = extractLocalDateStr(p.vencimento);
      if (filterStatus === 'vencidas') return venc < todayStr;
      if (filterStatus === 'vence_hoje') return venc === todayStr;
      if (filterStatus === 'a_vencer') return venc > todayStr;
    }
    return false;
  };

  const matchesReceivableStatus = (r: AccountsReceivable) => {
    if (filterStatus === 'all') return true;
    if (filterStatus === 'pago') return r.status === 'pago';
    if (r.status !== 'pago' && r.status !== 'cancelado') {
      const venc = extractLocalDateStr(r.vencimento);
      if (filterStatus === 'vencidas') return venc < todayStr;
      if (filterStatus === 'vence_hoje') return venc === todayStr;
      if (filterStatus === 'a_vencer') return venc > todayStr;
    }
    return false;
  };

  const filteredPay = useMemo(() => payables.filter(p => {
    const matchesCompany = filterCompany === 'all' || p.empresa_id === filterCompany;
    const matchesStat = matchesPayableStatus(p);
    const matchesPer = matchesPeriod(p.status === 'pago' && p.data_pagamento ? p.data_pagamento : p.vencimento);
    const supName = p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || '';
    const q = searchQuery.toLowerCase();
    const matchesSearch = !q || p.descricao.toLowerCase().includes(q) || supName.toLowerCase().includes(q) || p.categoria.toLowerCase().includes(q);
    return matchesCompany && matchesStat && matchesPer && matchesSearch;
  }), [payables, filterCompany, filterStatus, filterPeriod, customStartDate, customEndDate, searchQuery]);

  const filteredRec = useMemo(() => receivables.filter(r => {
    const matchesCompany = filterCompany === 'all' || r.empresa_id === filterCompany;
    const matchesStat = matchesReceivableStatus(r);
    const matchesPer = matchesPeriod(r.status === 'pago' && r.data_recebimento ? r.data_recebimento : r.vencimento);
    const clientName = r.cliente_nome || '';
    const q = searchQuery.toLowerCase();
    const matchesSearch = !q || r.descricao.toLowerCase().includes(q) || clientName.toLowerCase().includes(q) || r.categoria.toLowerCase().includes(q);
    return matchesCompany && matchesStat && matchesPer && matchesSearch;
  }), [receivables, filterCompany, filterStatus, filterPeriod, customStartDate, customEndDate, searchQuery]);

  // ─── LIVRO CAIXA REALIZADO (REGIME DE CAIXA + ZERO DUPLICIDADE) ───
  const receivableVendaIds = useMemo(
    () => new Set(receivables.filter(r => r.venda_id).map(r => r.venda_id as string)),
    [receivables]
  );

  const receivablesByVendaId = useMemo(() => {
    const map: Record<string, AccountsReceivable[]> = {};
    receivables.forEach(r => {
      if (r.venda_id) {
        if (!map[r.venda_id]) map[r.venda_id] = [];
        map[r.venda_id].push(r);
      }
    });
    return map;
  }, [receivables]);

  const ledgerData = useMemo(() => {
    type RawLedgerEntry = {
      id: string;
      sortTs: string;
      data: string;
      origem: string;
      tipo: 'entrada' | 'saida';
      descricao: string;
      categoria: string;
      forma_pagamento: string;
      metodoTipo: string;
      entidade: string;
      empresa: string;
      empresa_id?: string;
      valor: number;
    };

    const entries: RawLedgerEntry[] = [];

    // 1. Vendas PDV à vista / recebimento imediato (Dinheiro / Pix) — NÃO duplica contas_receber!
    pdvSales
      .filter(s => s.status === 'concluida')
      .forEach(s => {
        const cliName = s.customers?.name || 'Consumidor Final';
        const empName = s.empresas?.nome_fantasia || 'Loja';
        const shortId = s.id.slice(0, 8).toUpperCase();
        const pgts = s.pagamentos_venda || [];

        pgts.forEach((p: any) => {
          const isImmediate =
            p.formas_pagamento?.recebimento_imediato === true ||
            (!receivableVendaIds.has(s.id) && p.status_recebimento === 'recebido');
          if (!isImmediate) return;

          entries.push({
            id: `pdv_${s.id}_${p.id}`,
            sortTs: s.created_at,
            data: extractLocalDateStr(s.created_at),
            origem: 'PDV Balcão',
            tipo: 'entrada',
            descricao: `Venda Balcão #${shortId}`,
            categoria: 'venda_balcao',
            forma_pagamento: p.formas_pagamento?.nome || 'Dinheiro/Pix',
            metodoTipo: p.formas_pagamento?.tipo || 'outros',
            entidade: cliName,
            empresa: empName,
            empresa_id: s.empresa_id,
            valor: Number(p.valor || 0),
          });
        });
      });

    // 2. Pedidos Loja Online pagos
    onlineOrders
      .filter(o => o.payment_status === 'paid' && o.order_status !== 'canceled')
      .forEach(o => {
        const shortId = o.id.slice(0, 8).toUpperCase();
        entries.push({
          id: `onl_${o.id}`,
          sortTs: o.created_at,
          data: extractLocalDateStr(o.created_at),
          origem: 'Loja Online',
          tipo: 'entrada',
          descricao: `Pedido Online #${shortId}`,
          categoria: 'venda_online',
          forma_pagamento: o.payment_method || 'Online',
          metodoTipo: 'online',
          entidade: o.customer_name || 'Cliente Online',
          empresa: 'Loja Online',
          valor: Number(o.final_amount || 0),
        });
      });

    // 3. Contas a Receber Liquidadas (Cartões conciliados, Fiados recebidos, Receitas manuais)
    receivables
      .filter(r => r.status === 'pago' && r.data_recebimento)
      .forEach(r => {
        entries.push({
          id: `rec_${r.id}`,
          sortTs: `${extractLocalDateStr(r.data_recebimento)}T12:00:00`,
          data: extractLocalDateStr(r.data_recebimento),
          origem: r.venda_id ? 'Conciliação PDV' : 'Conta Recebida',
          tipo: 'entrada',
          descricao: r.descricao,
          categoria: r.categoria,
          forma_pagamento: r.forma_pagamento || (r.venda_id ? 'Cartão/Prazo' : 'Recebimento'),
          metodoTipo: r.forma_pagamento?.toLowerCase() || 'outros',
          entidade: r.cliente_nome || 'Cliente Geral',
          empresa: r.empresas?.nome_fantasia || 'Loja',
          empresa_id: r.empresa_id,
          valor: Number(r.valor_pago ?? r.valor),
        });
      });

    // 4. Suprimentos e Sangrias da Gaveta
    caixaMovs.forEach(m => {
      entries.push({
        id: `mov_${m.id}`,
        sortTs: m.created_at,
        data: extractLocalDateStr(m.created_at),
        origem: m.tipo === 'suprimento' ? 'Suprimento Caixa' : 'Sangria Caixa',
        tipo: m.tipo === 'suprimento' ? 'entrada' : 'saida',
        descricao: m.motivo,
        categoria: m.tipo,
        forma_pagamento: 'Dinheiro',
        metodoTipo: 'dinheiro',
        entidade: m.operador_nome || 'Operador Caixa',
        empresa: 'Frente de Caixa',
        empresa_id: m.empresa_id,
        valor: m.valor,
      });
    });

    // 5. Contas a Pagar Pagas
    payables
      .filter(p => p.status === 'pago' && p.data_pagamento)
      .forEach(p => {
        entries.push({
          id: `pay_${p.id}`,
          sortTs: `${extractLocalDateStr(p.data_pagamento)}T12:00:00`,
          data: extractLocalDateStr(p.data_pagamento),
          origem: 'Despesa Paga',
          tipo: 'saida',
          descricao: p.descricao,
          categoria: p.categoria,
          forma_pagamento: p.forma_pagamento || 'Pagamento',
          metodoTipo: p.forma_pagamento?.toLowerCase() || 'outros',
          entidade: p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || 'Fornecedor',
          empresa: p.empresas?.nome_fantasia || 'Loja',
          empresa_id: p.empresa_id,
          valor: Number(p.valor_pago ?? p.valor),
        });
      });

    // Filtra por empresa, período, forma de pagamento e busca
    const filtered = entries.filter(item => {
      if (filterCompany !== 'all' && item.empresa_id && item.empresa_id !== filterCompany) return false;
      if (!matchesPeriod(item.data)) return false;
      if (filterPayMethod !== 'all' && !item.metodoTipo.includes(filterPayMethod)) return false;
      const q = searchQuery.toLowerCase();
      if (q && !item.descricao.toLowerCase().includes(q) && !item.entidade.toLowerCase().includes(q) && !item.origem.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    // Ordena cronologicamente (ascendente) para calcular Saldo Acumulado real
    const chronological = [...filtered].sort((a, b) => a.sortTs.localeCompare(b.sortTs));
    let runningBalance = 0;
    const withBalance: (RawLedgerEntry & { saldoAcumulado: number })[] = chronological.map(item => {
      runningBalance += item.tipo === 'entrada' ? item.valor : -item.valor;
      return { ...item, saldoAcumulado: Number(runningBalance.toFixed(2)) };
    });

    const totalEntradas = filtered.filter(i => i.tipo === 'entrada').reduce((s, i) => s + i.valor, 0);
    const totalSaidas = filtered.filter(i => i.tipo === 'saida').reduce((s, i) => s + i.valor, 0);

    return {
      chronological: withBalance,
      displayRows: [...withBalance]
        .reverse()
        .filter(i => ledgerTypeFilter === 'all' || i.tipo === ledgerTypeFilter),
      totalEntradas,
      totalSaidas,
      saldoLiquido: totalEntradas - totalSaidas,
    };
  }, [pdvSales, onlineOrders, receivables, payables, caixaMovs, receivableVendaIds, filterCompany, filterPeriod, customStartDate, customEndDate, filterPayMethod, searchQuery, ledgerTypeFilter]);

  // ─── RELATÓRIO DE VENDAS & CONCILIAÇÃO ───────────────────────────
  const salesAnalytics = useMemo(() => {
    const unifiedSales: (ReportSaleRow & {
      id: string;
      statusRaw: string;
      conciliacaoState: 'conciliada' | 'pendente' | 'cancelada';
      pendingReceivableIds: string[];
      metodoTipos: string[];
    })[] = [];

    const paySummaryMap: Record<string, ReportPaymentSummaryRow> = {};
    let brutoTotal = 0;
    let descontosTotal = 0;
    let liquidoTotal = 0;
    let balcaoLiquido = 0;
    let onlineLiquido = 0;
    let conciliadoTotal = 0;
    let pendenteConcilCartoes = 0;
    let pendenteFiado = 0;
    let taxaEstimadaTotal = 0;

    // 1. Vendas PDV
    pdvSales.forEach(s => {
      if (filterCompany !== 'all' && s.empresa_id !== filterCompany) return;
      if (!matchesPeriod(s.created_at)) return;

      const pgts = s.pagamentos_venda || [];
      const metodoTipos = pgts.map((p: any) => p.formas_pagamento?.tipo || 'outros');
      if (filterPayMethod !== 'all' && !metodoTipos.includes(filterPayMethod)) return;

      const cliName = s.customers?.name || 'Consumidor Final';
      const q = searchQuery.toLowerCase();
      const pgNames = pgts.map((p: any) => p.formas_pagamento?.nome || 'Pgto').join(', ') || 'PDV';
      if (q && !cliName.toLowerCase().includes(q) && !pgNames.toLowerCase().includes(q) && !s.id.toLowerCase().includes(q)) {
        return;
      }

      const linkedRecs = receivablesByVendaId[s.id] || [];
      const pendingRecs = linkedRecs.filter(r => r.status !== 'pago' && r.status !== 'cancelado');

      let concState: 'conciliada' | 'pendente' | 'cancelada' = 'conciliada';
      let concLabel = 'Recebida / Conciliada';
      if (s.status === 'cancelada') {
        concState = 'cancelada';
        concLabel = 'Cancelada';
      } else if (pendingRecs.length > 0) {
        concState = 'pendente';
        concLabel = `A Conciliar (${pendingRecs.length})`;
      }

      if (s.status === 'concluida') {
        const vBruto = Number(s.valor_total || s.valor_final || 0);
        const vDesc = Number(s.desconto || 0);
        const vLiq = Number(s.valor_final || 0);
        brutoTotal += vBruto;
        descontosTotal += vDesc;
        liquidoTotal += vLiq;
        balcaoLiquido += vLiq;

        pgts.forEach((p: any) => {
          const mName = p.formas_pagamento?.nome || 'Outros';
          const mTipo = p.formas_pagamento?.tipo || 'outros';
          const mTaxa = Number(p.formas_pagamento?.taxa || 0);
          const pVal = Number(p.valor || 0);
          const taxaVal = Number(((pVal * mTaxa) / 100).toFixed(2));

          const isImmediate = p.formas_pagamento?.recebimento_imediato === true;
          const isPaidLater = linkedRecs.length > 0 && pendingRecs.length === 0;
          const isConcil = isImmediate || isPaidLater || p.status_recebimento === 'recebido';

          if (!paySummaryMap[mName]) {
            paySummaryMap[mName] = {
              metodo: mName,
              canal: 'PDV Balcão',
              qtd: 0,
              bruto: 0,
              conciliado: 0,
              pendente: 0,
              taxaEstimada: 0,
              liquido: 0,
            };
          }
          paySummaryMap[mName].qtd += 1;
          paySummaryMap[mName].bruto += pVal;
          paySummaryMap[mName].taxaEstimada += taxaVal;
          paySummaryMap[mName].liquido += pVal - taxaVal;
          taxaEstimadaTotal += taxaVal;

          if (isConcil) {
            paySummaryMap[mName].conciliado += pVal;
            conciliadoTotal += pVal;
          } else {
            paySummaryMap[mName].pendente += pVal;
            if (mTipo === 'convenio' || mName.toLowerCase().includes('fiado')) {
              pendenteFiado += pVal;
            } else {
              pendenteConcilCartoes += pVal;
            }
          }
        });
      }

      unifiedSales.push({
        id: s.id,
        data: s.created_at,
        canal: 'PDV',
        referencia: s.id.slice(0, 8).toUpperCase(),
        cliente: cliName,
        pagamento: pgNames,
        desconto: Number(s.desconto || 0),
        valorFinal: Number(s.valor_final || 0),
        statusConciliacao: concLabel,
        statusRaw: s.status,
        conciliacaoState: concState,
        pendingReceivableIds: pendingRecs.map(r => r.id),
        metodoTipos,
      });
    });

    // 2. Pedidos Loja Online
    onlineOrders.forEach(o => {
      if (!matchesPeriod(o.created_at)) return;
      if (filterPayMethod !== 'all' && filterPayMethod !== 'online') return;
      const cliName = o.customer_name || 'Cliente Online';
      const payLabel = `Online (${o.payment_method || 'Web'})`;
      const q = searchQuery.toLowerCase();
      if (q && !cliName.toLowerCase().includes(q) && !payLabel.toLowerCase().includes(q) && !o.id.toLowerCase().includes(q)) {
        return;
      }

      const isCanceled = o.order_status === 'canceled' || o.payment_status === 'canceled' || o.payment_status === 'refunded';
      const isPaid = o.payment_status === 'paid' && !isCanceled;
      const valFinal = Number(o.final_amount || 0);

      if (isPaid) {
        brutoTotal += Number(o.total_amount || valFinal);
        liquidoTotal += valFinal;
        onlineLiquido += valFinal;
        conciliadoTotal += valFinal;

        if (!paySummaryMap['Loja Online']) {
          paySummaryMap['Loja Online'] = {
            metodo: 'Loja Online',
            canal: 'E-commerce',
            qtd: 0,
            bruto: 0,
            conciliado: 0,
            pendente: 0,
            taxaEstimada: 0,
            liquido: 0,
          };
        }
        paySummaryMap['Loja Online'].qtd += 1;
        paySummaryMap['Loja Online'].bruto += valFinal;
        paySummaryMap['Loja Online'].conciliado += valFinal;
        paySummaryMap['Loja Online'].liquido += valFinal;
      }

      unifiedSales.push({
        id: o.id,
        data: o.created_at,
        canal: 'Online',
        referencia: o.id.slice(0, 8).toUpperCase(),
        cliente: cliName,
        pagamento: payLabel,
        desconto: Math.max(0, Number(o.total_amount || 0) - valFinal),
        valorFinal: valFinal,
        statusConciliacao: isCanceled ? 'Cancelado' : isPaid ? 'Pago (Online)' : 'Aguardando Pgto',
        statusRaw: o.order_status,
        conciliacaoState: isCanceled ? 'cancelada' : isPaid ? 'conciliada' : 'pendente',
        pendingReceivableIds: [],
        metodoTipos: ['online'],
      });
    });

    unifiedSales.sort((a, b) => b.data.localeCompare(a.data));

    const filteredRows = unifiedSales.filter(r => {
      if (salesChannelFilter !== 'all' && r.canal !== salesChannelFilter) return false;
      if (salesConcilFilter !== 'all' && r.conciliacaoState !== salesConcilFilter) return false;
      return true;
    });

    const activeSalesCount = unifiedSales.filter(s => s.conciliacaoState !== 'cancelada').length;

    return {
      rows: filteredRows,
      allRows: unifiedSales,
      paymentSummary: Object.values(paySummaryMap).sort((a, b) => b.bruto - a.bruto),
      brutoTotal,
      descontosTotal,
      liquidoTotal,
      balcaoLiquido,
      onlineLiquido,
      conciliadoTotal,
      pendenteConcilCartoes,
      pendenteFiado,
      taxaEstimadaTotal,
      activeSalesCount,
      ticketMedio: activeSalesCount > 0 ? liquidoTotal / activeSalesCount : 0,
    };
  }, [pdvSales, onlineOrders, receivablesByVendaId, filterCompany, filterPeriod, customStartDate, customEndDate, filterPayMethod, searchQuery, salesChannelFilter, salesConcilFilter]);

  // ─── KPIs Executivos Contas a Pagar / Receber ────────────────────
  const companyPayables = payables.filter(p => filterCompany === 'all' || p.empresa_id === filterCompany);
  const companyReceivables = receivables.filter(r => filterCompany === 'all' || r.empresa_id === filterCompany);

  const pendingPayables = companyPayables.filter(p => p.status !== 'pago' && p.status !== 'cancelado');
  const overduePayables = pendingPayables.filter(p => extractLocalDateStr(p.vencimento) < todayStr);
  const dueTodayPayables = pendingPayables.filter(p => extractLocalDateStr(p.vencimento) === todayStr);
  const futurePayables = pendingPayables.filter(p => extractLocalDateStr(p.vencimento) > todayStr && matchesPeriod(p.vencimento));
  const paidInPeriodPayables = companyPayables.filter(p => p.status === 'pago' && p.data_pagamento && matchesPeriod(p.data_pagamento));

  const totalOverdueVal = overduePayables.reduce((sum, p) => sum + p.valor, 0);
  const totalDueTodayVal = dueTodayPayables.reduce((sum, p) => sum + p.valor, 0);
  const totalFutureVal = futurePayables.reduce((sum, p) => sum + p.valor, 0);
  const totalPaidVal = paidInPeriodPayables.reduce((sum, p) => sum + (p.valor_pago ?? p.valor), 0);
  const totalPendingInPeriod = filteredPay.filter(p => p.status !== 'pago' && p.status !== 'cancelado').reduce((sum, p) => sum + p.valor, 0);

  const pendingReceivables = companyReceivables.filter(r => r.status !== 'pago' && r.status !== 'cancelado');
  const overdueReceivables = pendingReceivables.filter(r => extractLocalDateStr(r.vencimento) < todayStr);
  const dueTodayReceivables = pendingReceivables.filter(r => extractLocalDateStr(r.vencimento) === todayStr);
  const futureReceivables = pendingReceivables.filter(r => extractLocalDateStr(r.vencimento) > todayStr && matchesPeriod(r.vencimento));
  const receivedInPeriod = companyReceivables.filter(r => r.status === 'pago' && r.data_recebimento && matchesPeriod(r.data_recebimento));

  const totalRecOverdueVal = overdueReceivables.reduce((sum, r) => sum + r.valor, 0);
  const totalRecDueTodayVal = dueTodayReceivables.reduce((sum, r) => sum + r.valor, 0);
  const totalRecFutureVal = futureReceivables.reduce((sum, r) => sum + r.valor, 0);
  const totalReceivedVal = receivedInPeriod.reduce((sum, r) => sum + (r.valor_pago ?? r.valor), 0);

  const aReceberCartoesTotal = pendingReceivables
    .filter(r => Boolean(r.venda_id) || r.categoria === 'venda_balcao')
    .reduce((s, r) => s + r.valor, 0);
  const aReceberFiadoTotal = pendingReceivables
    .filter(r => !r.venda_id && r.categoria !== 'venda_balcao')
    .reduce((s, r) => s + r.valor, 0);
  const aReceberTotalHistorico = aReceberCartoesTotal + aReceberFiadoTotal;
  const projectedBalance = ledgerData.saldoLiquido + totalRecFutureVal - totalFutureVal;

  // ─── Emissão de Relatório A4 / PDF ───────────────────────────────
  const handlePrintReport = (mode: ReportMode) => {
    const compLabel = filterCompany === 'all'
      ? 'Todas as Unidades'
      : companies.find(c => c.id === filterCompany)?.nome_fantasia || 'Unidade';

    const ledgerRows: ReportLedgerRow[] = ledgerData.chronological.map(i => ({
      data: i.data,
      origem: i.origem,
      descricao: i.descricao,
      forma_pagamento: i.forma_pagamento,
      entidade: i.entidade,
      tipo: i.tipo,
      valor: i.valor,
      saldoAcumulado: i.saldoAcumulado,
    }));

    const caixasRows: ReportCaixaRow[] = caixas
      .filter(c => filterCompany === 'all' || c.empresa_id === filterCompany)
      .filter(c => matchesPeriod(c.data_abertura))
      .map(c => {
        const diff = c.saldo_final !== undefined && c.esperado_dinheiro !== undefined
          ? c.saldo_final - c.esperado_dinheiro
          : undefined;
        return {
          abertura: c.data_abertura,
          fechamento: c.data_fechamento,
          empresa: c.empresas?.nome_fantasia || 'Loja',
          status: c.status,
          saldoInicial: c.saldo_inicial,
          vendasTotais: c.total_vendas || 0,
          suprimentos: c.suprimentos || 0,
          sangrias: c.sangrias || 0,
          esperadoDinheiro: c.esperado_dinheiro ?? c.saldo_inicial,
          contado: c.saldo_final,
          diferenca: diff,
        };
      });

    printExecutiveFinancialReport({
      mode,
      periodLabel: periodRange.label,
      companyLabel: compLabel,
      summary: {
        faturamentoBruto: salesAnalytics.brutoTotal,
        descontos: salesAnalytics.descontosTotal,
        faturamentoLiquido: salesAnalytics.liquidoTotal,
        balcaoLiquido: salesAnalytics.balcaoLiquido,
        onlineLiquido: salesAnalytics.onlineLiquido,
        qtdVendas: salesAnalytics.activeSalesCount,
        ticketMedio: salesAnalytics.ticketMedio,
        totalEntradasCaixa: ledgerData.totalEntradas,
        totalSaidasCaixa: ledgerData.totalSaidas,
        resultadoCaixa: ledgerData.saldoLiquido,
        aReceberCartoesConciliar: aReceberCartoesTotal,
        aReceberFiadoOutros: aReceberFiadoTotal,
        aReceberTotalPendente: aReceberTotalHistorico,
        aPagarVencidas: totalOverdueVal,
        aPagarPeriodo: totalPendingInPeriod,
        saldoProjetado: projectedBalance,
      },
      paymentSummary: salesAnalytics.paymentSummary,
      ledgerRows,
      salesRows: salesAnalytics.rows,
      payablesRows: filteredPay.map(p => ({
        vencimento: p.vencimento,
        dataBaixa: p.data_pagamento,
        descricao: p.descricao,
        categoria: p.categoria,
        entidade: p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || '-',
        status: p.status,
        valor: p.valor_pago ?? p.valor,
      })),
      receivablesRows: filteredRec.map(r => ({
        vencimento: r.vencimento,
        dataBaixa: r.data_recebimento,
        descricao: r.descricao,
        categoria: r.categoria,
        entidade: r.cliente_nome || 'Cliente Geral',
        status: r.status,
        valor: r.valor_pago ?? r.valor,
      })),
      caixasRows,
    });
  };

  // ─── Exportação CSV da aba atual ─────────────────────────────────
  const handleExportCurrentTabCSV = () => {
    const suffix = `${periodRange.startDate}_a_${periodRange.endDate}`;
    if (activeTab === 'ledger') {
      exportToCSV(
        `livro-caixa-${suffix}.csv`,
        ['Data', 'Origem', 'Tipo', 'Descrição', 'Forma Pgto', 'Cliente/Fornecedor', 'Valor (R$)', 'Saldo Acumulado (R$)'],
        ledgerData.chronological.map(i => [
          formatDateBR(i.data),
          i.origem,
          i.tipo === 'entrada' ? 'Entrada' : 'Saída',
          i.descricao,
          i.forma_pagamento,
          i.entidade,
          (i.tipo === 'entrada' ? i.valor : -i.valor).toFixed(2).replace('.', ','),
          i.saldoAcumulado.toFixed(2).replace('.', ','),
        ])
      );
    } else if (activeTab === 'sales') {
      exportToCSV(
        `vendas-conciliacao-${suffix}.csv`,
        ['Data/Hora', 'Canal', 'Referência', 'Cliente', 'Forma Pagamento', 'Desconto (R$)', 'Valor Final (R$)', 'Conciliação'],
        salesAnalytics.rows.map(s => [
          formatDateTimeBR(s.data),
          s.canal,
          s.referencia,
          s.cliente,
          s.pagamento,
          s.desconto.toFixed(2).replace('.', ','),
          s.valorFinal.toFixed(2).replace('.', ','),
          s.statusConciliacao,
        ])
      );
    } else if (activeTab === 'payables') {
      exportToCSV(
        `contas-pagar-${suffix}.csv`,
        ['Vencimento', 'Data Pagamento', 'Descrição', 'Categoria', 'Fornecedor', 'Situação', 'Valor (R$)'],
        filteredPay.map(p => [
          formatDateBR(p.vencimento),
          p.data_pagamento ? formatDateBR(p.data_pagamento) : '',
          p.descricao,
          p.categoria,
          p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || '',
          p.status,
          (p.valor_pago ?? p.valor).toFixed(2).replace('.', ','),
        ])
      );
    } else if (activeTab === 'receivables') {
      exportToCSV(
        `contas-receber-${suffix}.csv`,
        ['Vencimento', 'Data Recebimento', 'Descrição', 'Categoria', 'Cliente', 'Situação', 'Valor (R$)'],
        filteredRec.map(r => [
          formatDateBR(r.vencimento),
          r.data_recebimento ? formatDateBR(r.data_recebimento) : '',
          r.descricao,
          r.categoria,
          r.cliente_nome || '',
          r.status,
          (r.valor_pago ?? r.valor).toFixed(2).replace('.', ','),
        ])
      );
    } else if (activeTab === 'caixas') {
      exportToCSV(
        `turnos-caixa-${suffix}.csv`,
        ['Abertura', 'Fechamento', 'Status', 'Fundo Inicial', 'Vendas Totais', 'Suprimentos', 'Sangrias', 'Esperado Dinheiro', 'Contado', 'Diferença'],
        caixas.map(c => {
          const diff = c.saldo_final !== undefined && c.esperado_dinheiro !== undefined ? c.saldo_final - c.esperado_dinheiro : undefined;
          return [
            formatDateTimeBR(c.data_abertura),
            c.data_fechamento ? formatDateTimeBR(c.data_fechamento) : '',
            c.status,
            c.saldo_inicial.toFixed(2).replace('.', ','),
            (c.total_vendas || 0).toFixed(2).replace('.', ','),
            (c.suprimentos || 0).toFixed(2).replace('.', ','),
            (c.sangrias || 0).toFixed(2).replace('.', ','),
            (c.esperado_dinheiro ?? c.saldo_inicial).toFixed(2).replace('.', ','),
            c.saldo_final !== undefined ? c.saldo_final.toFixed(2).replace('.', ',') : '',
            diff !== undefined ? diff.toFixed(2).replace('.', ',') : '',
          ];
        })
      );
    } else {
      handlePrintReport('complete');
    }
  };

  const pendingFilteredReceivableIds = filteredRec
    .filter(r => r.status !== 'pago' && r.status !== 'cancelado')
    .map(r => r.id);

  const pendingSalesReceivableIds: string[] = Array.from(
    new Set<string>(salesAnalytics.rows.flatMap(r => r.pendingReceivableIds))
  );

  return (
    <div className="p-4 md:p-8 space-y-6 min-h-screen bg-ink-950 text-white">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold text-white flex items-center gap-3">
            <DollarSign className="text-gold-500 w-8 h-8" /> Gestão Financeira & Relatórios
          </h1>
          <p className="text-gray-400 mt-1 text-sm">
            Livro caixa realizado, relatório de vendas, conciliação de cartões, turnos e contas a pagar/receber.
          </p>
        </div>

        {/* Report & Export Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => handlePrintReport('complete')}
            className="bg-gold-500 hover:bg-gold-600 text-ink-950 font-black px-4 py-2.5 rounded-2xl text-xs uppercase tracking-wider transition-all flex items-center gap-2 shadow-lg shadow-gold-500/15 cursor-pointer"
            title="Gerar Relatório Gerencial Completo (DRE + Livro Caixa + Vendas + Contas) em PDF/Impressão"
          >
            <Printer className="w-4 h-4" /> Relatório Completo (PDF)
          </button>

          {activeTab !== 'recorrentes' && activeTab !== 'fiscal' && (
            <>
              <button
                onClick={() => handlePrintReport(activeTab as ReportMode)}
                className="bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer"
                title="Imprimir somente os dados desta aba"
              >
                <FileText className="w-4 h-4 text-gold-400" /> Imprimir Aba
              </button>
              <button
                onClick={handleExportCurrentTabCSV}
                className="bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer"
                title="Exportar planilha CSV compatível com Excel"
              >
                <Download className="w-4 h-4 text-emerald-400" /> Excel (CSV)
              </button>
            </>
          )}

          <button
            onClick={fetchFinancialRecords}
            disabled={loading}
            className="bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10 p-2.5 rounded-2xl transition-all cursor-pointer"
            title="Atualizar dados"
          >
            <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap bg-white/5 p-1.5 rounded-2xl border border-white/5 gap-1">
        {[
          { id: 'ledger', label: 'Livro Caixa', icon: BookOpen },
          {
            id: 'sales',
            label: 'Vendas & Conciliação',
            icon: CreditCard,
            badge: pendingSalesReceivableIds.length > 0 ? `${pendingSalesReceivableIds.length} pend.` : undefined,
            badgeColor: 'bg-amber-500/20 text-amber-300',
          },
          {
            id: 'payables',
            label: 'A Pagar',
            icon: ArrowDownRight,
            badge: overduePayables.length > 0 ? `${overduePayables.length} vencidas` : undefined,
            badgeColor: 'bg-red-500 text-white',
          },
          {
            id: 'receivables',
            label: 'A Receber',
            icon: ArrowUpRight,
            badge: pendingReceivables.length > 0 ? `${pendingReceivables.length}` : undefined,
            badgeColor: 'bg-blue-500/20 text-blue-300',
          },
          { id: 'recorrentes', label: 'Despesas Fixas', icon: Repeat },
          { id: 'caixas', label: 'Turnos de Caixa', icon: Calculator },
          { id: 'fiscal', label: 'Painel Fiscal', icon: FileText },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as FinancialTab)}
            className={`px-3.5 py-2 font-bold rounded-xl text-xs md:text-sm transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-gold-500 text-ink-950 shadow-lg shadow-gold-500/10'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            <tab.icon className="w-4 h-4" /> {tab.label}
            {tab.badge && (
              <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${
                activeTab === tab.id ? 'bg-ink-950/20 text-ink-950' : tab.badgeColor
              }`}>
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Notifications banner */}
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`p-4 rounded-2xl border text-sm font-bold flex items-center gap-3 ${
              notification.type === 'success'
                ? 'bg-green-500/10 border-green-500/30 text-green-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {notification.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            {notification.message}
          </motion.div>
        )}
      </AnimatePresence>

      {/* FILTROS AVANÇADOS UNIFICADOS */}
      <div className="bg-ink-900 border border-white/10 p-5 rounded-3xl space-y-4 shadow-xl">
        {/* Linha 1: Período */}
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-gray-500 uppercase font-black tracking-widest mr-1">
              Período:
            </span>
            {[
              { id: 'today', label: 'Hoje' },
              { id: 'yesterday', label: 'Ontem' },
              { id: 'this_week', label: 'Esta Semana' },
              { id: 'this_month', label: 'Este Mês' },
              { id: 'last_month', label: 'Mês Passado' },
              { id: 'next_month', label: 'Próx. Mês' },
              { id: 'last_30_days', label: '30 Dias' },
              { id: 'this_year', label: 'Este Ano' },
              { id: 'all', label: 'Tudo' },
              { id: 'custom', label: 'Personalizado' },
            ].map(period => (
              <button
                key={period.id}
                onClick={() => setFilterPeriod(period.id as PeriodPreset)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  filterPeriod === period.id
                    ? 'bg-gold-500/20 text-gold-400 border border-gold-500/30'
                    : 'bg-ink-950 border border-white/5 text-gray-400 hover:text-white'
                }`}
              >
                {period.label}
              </button>
            ))}
          </div>

          {filterPeriod === 'custom' && (
            <div className="flex items-center gap-2 bg-ink-950 p-1.5 rounded-2xl border border-white/10">
              <input
                type="date"
                value={customStartDate}
                onChange={e => setCustomStartDate(e.target.value)}
                className="bg-transparent text-xs font-bold text-white px-2 py-1 focus:outline-none"
                style={{ colorScheme: 'dark' }}
              />
              <span className="text-gray-500 text-xs font-bold">até</span>
              <input
                type="date"
                value={customEndDate}
                onChange={e => setCustomEndDate(e.target.value)}
                className="bg-transparent text-xs font-bold text-white px-2 py-1 focus:outline-none"
                style={{ colorScheme: 'dark' }}
              />
            </div>
          )}
        </div>

        {/* Linha 2: Situação (quando em Pagar/Receber) + Forma de Pagamento + Busca + Empresa */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 pt-3 border-t border-white/5">
          {(activeTab === 'payables' || activeTab === 'receivables') ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-gray-500 uppercase font-black tracking-widest flex items-center gap-1 mr-1">
                <Filter className="w-3 h-3 text-gold-500" /> Situação:
              </span>
              {[
                { id: 'all', label: 'Todas', count: activeTab === 'receivables' ? companyReceivables.length : companyPayables.length },
                { id: 'vencidas', label: 'Vencidas', count: activeTab === 'receivables' ? overdueReceivables.length : overduePayables.length, badgeBg: 'bg-red-500/20 text-red-400' },
                { id: 'vence_hoje', label: 'Vence Hoje', count: activeTab === 'receivables' ? dueTodayReceivables.length : dueTodayPayables.length, badgeBg: 'bg-yellow-500/20 text-yellow-400' },
                { id: 'a_vencer', label: 'A Vencer', count: activeTab === 'receivables' ? futureReceivables.length : futurePayables.length, badgeBg: 'bg-blue-500/20 text-blue-400' },
                { id: 'pago', label: activeTab === 'receivables' ? 'Recebidas' : 'Pagas', count: activeTab === 'receivables' ? receivedInPeriod.length : paidInPeriodPayables.length, badgeBg: 'bg-green-500/20 text-green-400' },
              ].map(p => (
                <button
                  key={p.id}
                  onClick={() => setFilterStatus(p.id as any)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                    filterStatus === p.id
                      ? 'bg-white/15 border-gold-500 text-white'
                      : 'bg-ink-950 border-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  <span>{p.label}</span>
                  <span className={`text-[10px] font-black px-1.5 rounded-md ${p.badgeBg || 'bg-white/10 text-gray-300'}`}>
                    {p.count}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] text-gray-500 uppercase font-black tracking-widest flex items-center gap-1">
                <CreditCard className="w-3 h-3 text-gold-500" /> Forma Pgto:
              </span>
              <select
                value={filterPayMethod}
                onChange={e => setFilterPayMethod(e.target.value)}
                className="bg-ink-950 border border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none cursor-pointer"
                style={{ colorScheme: 'dark' }}
              >
                <option value="all">Todas as Formas</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="pix">Pix</option>
                <option value="debito">Cartão Débito</option>
                <option value="credito">Cartão Crédito</option>
                <option value="vale_refeicao">Vale Alimentação / Refeição</option>
                <option value="convenio">Convênio / Fiado</option>
                <option value="online">Loja Online</option>
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                placeholder="Buscar descrição, cliente, fornecedor..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-ink-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder:text-gray-600 focus:outline-none focus:border-gold-500"
              />
            </div>

            <select
              value={filterCompany}
              onChange={e => setFilterCompany(e.target.value)}
              className="bg-ink-950 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none cursor-pointer"
              style={{ colorScheme: 'dark' }}
            >
              <option value="all">Todas as Empresas</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>{c.nome_fantasia}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4 animate-pulse">
          {Array(6).fill(0).map((_, i) => <div key={i} className="h-28 bg-white/5 rounded-3xl" />)}
        </div>
      ) : (
        <div className="space-y-8">
          {/* EXECUTIVE KPI CARDS */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="bg-ink-900 border border-gold-500/20 rounded-3xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-gold-400 uppercase font-black tracking-widest">Faturado ({periodRange.label})</span>
                <DollarSign className="w-4 h-4 text-gold-400" />
              </div>
              <p className="text-lg font-black text-white font-mono tabular-nums">{formatBRL(salesAnalytics.liquidoTotal)}</p>
              <p className="text-[10px] text-gray-400 font-bold mt-1">{salesAnalytics.activeSalesCount} venda(s) concluída(s)</p>
            </div>

            <div className="bg-ink-900 border border-emerald-500/20 rounded-3xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-emerald-400 uppercase font-black tracking-widest">Entradas Caixa</span>
                <CheckCircle className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-lg font-black text-emerald-400 font-mono tabular-nums">{formatBRL(ledgerData.totalEntradas)}</p>
              <p className="text-[10px] text-gray-400 font-bold mt-1">Efetivamente recebido</p>
            </div>

            <div className="bg-ink-900 border border-red-500/20 rounded-3xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-red-400 uppercase font-black tracking-widest">Saídas Caixa</span>
                <ArrowDownRight className="w-4 h-4 text-red-400" />
              </div>
              <p className="text-lg font-black text-red-400 font-mono tabular-nums">{formatBRL(ledgerData.totalSaidas)}</p>
              <p className="text-[10px] text-gray-400 font-bold mt-1">Despesas pagas + sangrias</p>
            </div>

            <div className="bg-ink-900 border border-white/10 rounded-3xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-gray-400 uppercase font-black tracking-widest">Saldo Realizado</span>
                <TrendingUp className="w-4 h-4 text-gold-400" />
              </div>
              <p className={`text-lg font-black font-mono tabular-nums ${ledgerData.saldoLiquido >= 0 ? 'text-white' : 'text-red-400'}`}>
                {formatBRL(ledgerData.saldoLiquido)}
              </p>
              <p className="text-[10px] text-gray-400 font-bold mt-1">Entradas - Saídas no período</p>
            </div>

            <div className="bg-ink-900 border border-amber-500/20 rounded-3xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-amber-400 uppercase font-black tracking-widest">A Receber Aberto</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-lg font-black text-amber-400 font-mono tabular-nums">{formatBRL(aReceberTotalHistorico)}</p>
              <p className="text-[10px] text-gray-400 font-bold mt-1">
                Cartão: {formatBRL(aReceberCartoesTotal)}
              </p>
            </div>

            <div className={`border rounded-3xl p-4 shadow-xl ${overduePayables.length > 0 ? 'bg-red-500/10 border-red-500/30' : 'bg-ink-900 border-white/10'}`}>
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-[9px] text-red-400 uppercase font-black tracking-widest">Pagar Vencidas</span>
                <AlertTriangle className="w-4 h-4 text-red-400" />
              </div>
              <p className="text-lg font-black text-red-400 font-mono tabular-nums">{formatBRL(totalOverdueVal)}</p>
              <p className="text-[10px] text-red-300 font-bold mt-1">{overduePayables.length} título(s) em atraso</p>
            </div>
          </div>

          {/* TAB: LIVRO CAIXA / FLUXO CONSOLIDADO */}
          {activeTab === 'ledger' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/5 pb-4">
                <div>
                  <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                    <BookOpen className="text-gold-500 w-5 h-5" /> Livro Caixa & Fluxo Consolidado ({periodRange.label})
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Movimentação financeira real: Dinheiro/Pix do PDV, Loja Online, Conciliações recebidas, Suprimentos, Sangrias e Despesas Pagas (sem duplicidade).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { id: 'all', label: 'Tudo' },
                    { id: 'entrada', label: 'Entradas (+)' },
                    { id: 'saida', label: 'Saídas (-)' },
                  ].map(t => (
                    <button
                      key={t.id}
                      onClick={() => setLedgerTypeFilter(t.id as any)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        ledgerTypeFilter === t.id
                          ? 'bg-gold-500 text-ink-950'
                          : 'bg-ink-950 border border-white/10 text-gray-400 hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                      <th className="py-3.5 px-4">Data</th>
                      <th className="py-3.5 px-4">Origem</th>
                      <th className="py-3.5 px-4">Descrição</th>
                      <th className="py-3.5 px-4">Forma Pgto</th>
                      <th className="py-3.5 px-4">Cliente / Fornecedor</th>
                      <th className="py-3.5 px-4 text-right">Valor</th>
                      <th className="py-3.5 px-4 text-right">Saldo Acumulado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                    {ledgerData.displayRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-gray-500 italic">
                          Nenhum lançamento realizado no período filtrado.
                        </td>
                      </tr>
                    ) : (
                      ledgerData.displayRows.map(item => (
                        <tr key={item.id} className="hover:bg-white/5 transition-colors">
                          <td className="py-3 px-4 font-bold text-gray-400 whitespace-nowrap">
                            {formatDateBR(item.data)}
                          </td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded-full font-black text-[9px] uppercase whitespace-nowrap ${
                              item.tipo === 'entrada'
                                ? 'bg-green-500/10 text-green-400 border border-green-500/20'
                                : 'bg-red-500/10 text-red-400 border border-red-500/20'
                            }`}>
                              {item.origem}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-bold text-white">{item.descricao}</td>
                          <td className="py-3 px-4 text-gray-300">{item.forma_pagamento}</td>
                          <td className="py-3 px-4 text-gray-400">{item.entidade}</td>
                          <td className={`py-3 px-4 text-right font-black text-sm font-mono tabular-nums whitespace-nowrap ${
                            item.tipo === 'entrada' ? 'text-green-400' : 'text-red-400'
                          }`}>
                            {item.tipo === 'entrada' ? '+' : '-'} {formatBRL(item.valor)}
                          </td>
                          <td className={`py-3 px-4 text-right font-black font-mono tabular-nums whitespace-nowrap ${
                            item.saldoAcumulado >= 0 ? 'text-white' : 'text-red-400'
                          }`}>
                            {formatBRL(item.saldoAcumulado)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: VENDAS & CONCILIAÇÃO */}
          {activeTab === 'sales' && (
            <div className="space-y-6">
              {/* Resumo de Vendas e Conciliação */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-ink-900 border border-white/10 rounded-3xl p-5">
                  <p className="text-[10px] text-gray-400 uppercase font-black tracking-widest">Total Vendido ({periodRange.label})</p>
                  <p className="text-2xl font-black text-white mt-1 tabular-nums">{formatBRL(salesAnalytics.liquidoTotal)}</p>
                  <p className="text-[11px] text-gray-400 mt-1">
                    PDV: {formatBRL(salesAnalytics.balcaoLiquido)} · Online: {formatBRL(salesAnalytics.onlineLiquido)}
                  </p>
                </div>
                <div className="bg-ink-900 border border-emerald-500/20 rounded-3xl p-5">
                  <p className="text-[10px] text-emerald-400 uppercase font-black tracking-widest">Conciliado / Recebido</p>
                  <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{formatBRL(salesAnalytics.conciliadoTotal)}</p>
                  <p className="text-[11px] text-gray-400 mt-1">Dinheiro, Pix, Online pago e baixas</p>
                </div>
                <div className="bg-ink-900 border border-amber-500/20 rounded-3xl p-5">
                  <p className="text-[10px] text-amber-400 uppercase font-black tracking-widest">Cartões/Vales a Conciliar</p>
                  <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">{formatBRL(salesAnalytics.pendenteConcilCartoes)}</p>
                  <p className="text-[11px] text-gray-400 mt-1">No período filtrado (Fiado: {formatBRL(salesAnalytics.pendenteFiado)})</p>
                </div>
                <div className="bg-ink-900 border border-white/10 rounded-3xl p-5">
                  <p className="text-[10px] text-gray-400 uppercase font-black tracking-widest">Taxas Est. / Ticket Médio</p>
                  <p className="text-2xl font-black text-gold-400 mt-1 tabular-nums">{formatBRL(salesAnalytics.ticketMedio)}</p>
                  <p className="text-[11px] text-gray-400 mt-1">Taxas estimadas: {formatBRL(salesAnalytics.taxaEstimadaTotal)}</p>
                </div>
              </div>

              {/* Resumo por Forma de Pagamento */}
              <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                  <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
                    <CreditCard className="text-gold-500 w-5 h-5" /> Consolidado por Forma de Pagamento ({periodRange.label})
                  </h3>
                  {pendingSalesReceivableIds.length > 0 && (
                    <button
                      onClick={() => handleBatchReconcile(pendingSalesReceivableIds)}
                      disabled={isReconcilingBatch}
                      className="bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-ink-950 font-black text-xs uppercase tracking-wider px-4 py-2 rounded-xl transition-all flex items-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {isReconcilingBatch
                        ? 'Conciliando...'
                        : `Conciliar Todos do Período (${pendingSalesReceivableIds.length})`}
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                        <th className="py-3 px-4">Forma de Pagamento</th>
                        <th className="py-3 px-4">Canal</th>
                        <th className="py-3 px-4 text-right">Qtd.</th>
                        <th className="py-3 px-4 text-right">Bruto</th>
                        <th className="py-3 px-4 text-right">Conciliado</th>
                        <th className="py-3 px-4 text-right">Pendente</th>
                        <th className="py-3 px-4 text-right">Taxa Est.</th>
                        <th className="py-3 px-4 text-right">Líquido Est.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                      {salesAnalytics.paymentSummary.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-gray-500 italic">
                            Nenhuma venda concluída no período selecionado.
                          </td>
                        </tr>
                      ) : (
                        salesAnalytics.paymentSummary.map((r, idx) => (
                          <tr key={idx} className="hover:bg-white/5">
                            <td className="py-3 px-4 font-bold text-white">{r.metodo}</td>
                            <td className="py-3 px-4 text-gray-400">{r.canal}</td>
                            <td className="py-3 px-4 text-right font-mono">{r.qtd}</td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-white">{formatBRL(r.bruto)}</td>
                            <td className="py-3 px-4 text-right font-mono text-emerald-400 font-bold">{formatBRL(r.conciliado)}</td>
                            <td className={`py-3 px-4 text-right font-mono font-bold ${r.pendente > 0 ? 'text-amber-400' : 'text-gray-500'}`}>
                              {formatBRL(r.pendente)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-red-400">{formatBRL(r.taxaEstimada)}</td>
                            <td className="py-3 px-4 text-right font-mono font-black text-gold-400">{formatBRL(r.liquido)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Lista detalhada de Vendas & Conciliação individual/em lote */}
              <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/5 pb-4">
                  <h3 className="text-base font-display font-bold text-white">
                    Detalhamento de Vendas ({salesAnalytics.rows.length})
                  </h3>

                  <div className="flex flex-wrap items-center gap-2">
                    {(['all', 'PDV', 'Online'] as const).map(ch => (
                      <button
                        key={ch}
                        onClick={() => setSalesChannelFilter(ch)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          salesChannelFilter === ch ? 'bg-gold-500 text-ink-950' : 'bg-ink-950 border border-white/10 text-gray-400 hover:text-white'
                        }`}
                      >
                        {ch === 'all' ? 'Todos Canais' : ch}
                      </button>
                    ))}
                    <select
                      value={salesConcilFilter}
                      onChange={e => setSalesConcilFilter(e.target.value as any)}
                      className="bg-ink-950 border border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none cursor-pointer"
                      style={{ colorScheme: 'dark' }}
                    >
                      <option value="all">Todas Situações</option>
                      <option value="conciliada">Conciliadas / Pagas</option>
                      <option value="pendente">Pendentes de Conciliação</option>
                      <option value="cancelada">Canceladas</option>
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                        <th className="py-3 px-4">Data/Hora</th>
                        <th className="py-3 px-4">Canal</th>
                        <th className="py-3 px-4">Ref.</th>
                        <th className="py-3 px-4">Cliente</th>
                        <th className="py-3 px-4">Pagamento</th>
                        <th className="py-3 px-4 text-right">Desconto</th>
                        <th className="py-3 px-4 text-right">Valor Final</th>
                        <th className="py-3 px-4">Conciliação</th>
                        <th className="py-3 px-4 text-center">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                      {salesAnalytics.rows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-gray-500 italic">
                            Nenhuma venda encontrada para os filtros selecionados.
                          </td>
                        </tr>
                      ) : (
                        salesAnalytics.rows.map(row => (
                          <tr key={`${row.canal}_${row.id}`} className="hover:bg-white/5">
                            <td className="py-3 px-4 font-bold text-gray-400 whitespace-nowrap">{formatDateTimeBR(row.data)}</td>
                            <td className="py-3 px-4">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                row.canal === 'Online' ? 'bg-blue-500/10 text-blue-400' : 'bg-gold-500/10 text-gold-400'
                              }`}>
                                {row.canal === 'Online' ? <Globe className="w-3 h-3" /> : <Store className="w-3 h-3" />}
                                {row.canal}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-gray-400">#{row.referencia}</td>
                            <td className="py-3 px-4 font-bold text-white">{row.cliente}</td>
                            <td className="py-3 px-4 text-gray-300">{row.pagamento}</td>
                            <td className="py-3 px-4 text-right font-mono text-gray-400">
                              {row.desconto > 0 ? formatBRL(row.desconto) : '-'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-black text-white">{formatBRL(row.valorFinal)}</td>
                            <td className="py-3 px-4">
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                row.conciliacaoState === 'conciliada'
                                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                  : row.conciliacaoState === 'pendente'
                                  ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                                  : 'bg-red-500/15 text-red-400 border border-red-500/30'
                              }`}>
                                {row.statusConciliacao}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              {row.pendingReceivableIds.length > 0 ? (
                                <button
                                  onClick={() => handleBatchReconcile(row.pendingReceivableIds)}
                                  disabled={isReconcilingBatch}
                                  className="bg-emerald-500 hover:bg-emerald-600 text-ink-950 font-black text-[10px] uppercase px-2.5 py-1 rounded-lg transition-all cursor-pointer"
                                >
                                  Conciliar
                                </button>
                              ) : (
                                <span className="text-gray-600">-</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB: RECEIVABLES */}
          {activeTab === 'receivables' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="flex flex-wrap justify-between items-center gap-3 border-b border-white/5 pb-4">
                <div>
                  <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                    <ArrowUpRight className="text-gold-500 w-5 h-5" /> Contas a Receber
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Cartões/vales gerados no PDV para conciliação, vendas fiado/convênio e receitas manuais.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {pendingFilteredReceivableIds.length > 0 && (
                    <button
                      onClick={() => {
                        if (selectedReceivableIds.length === pendingFilteredReceivableIds.length) {
                          setSelectedReceivableIds([]);
                        } else {
                          setSelectedReceivableIds(pendingFilteredReceivableIds);
                        }
                      }}
                      className="bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10 font-bold text-xs px-3 py-2.5 rounded-xl transition-all cursor-pointer"
                    >
                      {selectedReceivableIds.length === pendingFilteredReceivableIds.length
                        ? 'Desmarcar Todos'
                        : `Selecionar Pendentes (${pendingFilteredReceivableIds.length})`}
                    </button>
                  )}
                  {selectedReceivableIds.length > 0 && (
                    <button
                      onClick={() => handleBatchReconcile(selectedReceivableIds)}
                      disabled={isReconcilingBatch}
                      className="bg-emerald-500 hover:bg-emerald-600 text-ink-950 font-black text-xs uppercase tracking-wider px-4 py-2.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Receber Selecionados ({selectedReceivableIds.length})
                    </button>
                  )}
                  <button
                    onClick={() => setIsReceivableModalOpen(true)}
                    className="bg-gold-500 hover:bg-gold-600 text-ink-950 font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all flex items-center gap-2 shadow-lg shadow-gold-500/10 cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-ink-950" /> Lançar Receita
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                      <th className="py-3.5 px-3 w-8"></th>
                      <th className="py-3.5 px-4">Vencimento</th>
                      <th className="py-3.5 px-4">Origem</th>
                      <th className="py-3.5 px-4">Descrição</th>
                      <th className="py-3.5 px-4">Cliente</th>
                      <th className="py-3.5 px-4">Situação</th>
                      <th className="py-3.5 px-4 text-right">Valor</th>
                      <th className="py-3.5 px-4 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                    {filteredRec.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-gray-500 italic">
                          Nenhum lançamento a receber encontrado com os filtros selecionados.
                        </td>
                      </tr>
                    ) : (
                      filteredRec.map(r => {
                        const vencStr = extractLocalDateStr(r.vencimento);
                        const isOverdue = r.status !== 'pago' && vencStr < todayStr;
                        const isDueToday = r.status !== 'pago' && vencStr === todayStr;
                        const isChecked = selectedReceivableIds.includes(r.id);
                        const isCartaoPdv = Boolean(r.venda_id) || r.categoria === 'venda_balcao';

                        return (
                          <tr key={r.id} className="hover:bg-white/5 transition-colors">
                            <td className="py-3.5 px-3">
                              {r.status !== 'pago' && r.status !== 'cancelado' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedReceivableIds(prev =>
                                      isChecked ? prev.filter(id => id !== r.id) : [...prev, r.id]
                                    )
                                  }
                                  className="text-gray-400 hover:text-gold-400 cursor-pointer"
                                >
                                  {isChecked ? <CheckSquare className="w-4 h-4 text-gold-400" /> : <Square className="w-4 h-4" />}
                                </button>
                              )}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className={`font-bold block ${isOverdue ? 'text-red-400' : isDueToday ? 'text-yellow-400' : 'text-gray-300'}`}>
                                {formatDateBR(r.vencimento)}
                              </span>
                              {isOverdue && <span className="text-[9px] text-red-400 font-bold uppercase">⚠️ Em atraso</span>}
                              {isDueToday && <span className="text-[9px] text-yellow-400 font-bold uppercase">🚨 Vence Hoje!</span>}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                isCartaoPdv ? 'bg-amber-500/10 text-amber-300 border border-amber-500/20' : 'bg-white/5 text-gray-300 border border-white/10'
                              }`}>
                                {isCartaoPdv ? 'PDV / Cartão' : r.categoria.replace('_', ' ')}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-bold text-white">{r.descricao}</td>
                            <td className="py-3.5 px-4 font-medium text-gray-300">{r.cliente_nome || 'Cliente Geral'}</td>
                            <td className="py-3.5 px-4">
                              <span className={`px-2.5 py-1 rounded-full font-black text-[9px] uppercase tracking-wider ${
                                r.status === 'pago'
                                  ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                                  : isOverdue
                                  ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                                  : isDueToday
                                  ? 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30'
                                  : 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                              }`}>
                                {r.status === 'pago' ? 'Recebido' : isOverdue ? 'Atrasado' : isDueToday ? 'Vence Hoje' : 'A Vencer'}
                              </span>
                              {r.status === 'pago' && r.data_recebimento && (
                                <p className="text-[9px] text-gray-500 mt-0.5">Rec: {formatDateBR(r.data_recebimento)}</p>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right font-black text-sm text-green-400 font-mono tabular-nums whitespace-nowrap">
                              {formatBRL(r.valor_pago ?? r.valor)}
                            </td>
                            <td className="py-3.5 px-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {r.status === 'pendente' ? (
                                  <button
                                    onClick={() => setActiveLiquidation({ item: r, type: 'receivable' })}
                                    className="bg-green-500 hover:bg-green-600 text-ink-950 font-black text-[10px] uppercase tracking-wider px-3 py-1.5 rounded-xl transition-all flex items-center gap-1 cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3 h-3" /> Receber
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => handleReopenBill(r.id, 'receivable')}
                                    className="p-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                                    title="Estornar recebimento"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5 text-yellow-400" />
                                  </button>
                                )}
                                <button
                                  onClick={() => handleDeleteBill(r.id, 'receivable')}
                                  className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer"
                                  title="Excluir Lançamento"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: PAYABLES */}
          {activeTab === 'payables' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="flex justify-between items-center border-b border-white/5 pb-4">
                <div>
                  <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                    <ArrowDownRight className="text-gold-500 w-5 h-5" /> Contas a Pagar
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">Despesas operacionais, boletos de fornecedores e contas fixas</p>
                </div>
                <button
                  onClick={() => setIsPayableModalOpen(true)}
                  className="bg-gold-500 hover:bg-gold-600 text-ink-950 font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all flex items-center gap-2 shadow-lg shadow-gold-500/10 cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-ink-950" /> Lançar Despesa
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                      <th className="py-3.5 px-4">Vencimento</th>
                      <th className="py-3.5 px-4">Empresa</th>
                      <th className="py-3.5 px-4">Descrição</th>
                      <th className="py-3.5 px-4">Categoria</th>
                      <th className="py-3.5 px-4">Fornecedor</th>
                      <th className="py-3.5 px-4">Situação</th>
                      <th className="py-3.5 px-4 text-right">Valor</th>
                      <th className="py-3.5 px-4 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                    {filteredPay.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-gray-500 italic">
                          Nenhuma conta a pagar encontrada com os filtros selecionados.
                        </td>
                      </tr>
                    ) : (
                      filteredPay.map(p => {
                        const vencStr = extractLocalDateStr(p.vencimento);
                        const isOverdue = p.status !== 'pago' && vencStr < todayStr;
                        const isDueToday = p.status !== 'pago' && vencStr === todayStr;

                        return (
                          <tr key={p.id} className="hover:bg-white/5 transition-colors">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className={`font-bold block ${isOverdue ? 'text-red-400 font-black' : isDueToday ? 'text-yellow-400 font-black' : 'text-gray-300'}`}>
                                {formatDateBR(p.vencimento)}
                              </span>
                              {isOverdue && <span className="text-[9px] text-red-400 font-bold uppercase">⚠️ Em atraso</span>}
                              {isDueToday && <span className="text-[9px] text-yellow-400 font-bold uppercase">🚨 Vence Hoje!</span>}
                            </td>
                            <td className="py-3.5 px-4 font-bold text-white">{p.empresas?.nome_fantasia || 'Loja'}</td>
                            <td className="py-3.5 px-4">
                              <p className="font-bold text-white">{p.descricao}</p>
                              {p.documento_numero && <span className="text-[9px] text-gray-500 font-mono">Doc #{p.documento_numero}</span>}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className="px-2.5 py-1 bg-white/5 border border-white/5 text-gray-400 rounded-full text-[10px] font-bold uppercase">
                                {p.categoria.replace('_', ' ')}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-medium text-gray-300">
                              {p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || '-'}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className={`px-2.5 py-1 rounded-full font-black text-[9px] uppercase tracking-wider ${
                                p.status === 'pago'
                                  ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                                  : isOverdue
                                  ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                                  : isDueToday
                                  ? 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30'
                                  : 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                              }`}>
                                {p.status === 'pago' ? 'Pago' : isOverdue ? 'Atrasado' : isDueToday ? 'Vence Hoje' : 'A Vencer'}
                              </span>
                              {p.status === 'pago' && p.data_pagamento && (
                                <p className="text-[9px] text-gray-500 mt-0.5">
                                  Pago: {formatDateBR(p.data_pagamento)} {p.forma_pagamento ? `(${p.forma_pagamento})` : ''}
                                </p>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right font-black text-sm text-red-400 font-mono tabular-nums whitespace-nowrap">
                              {formatBRL(p.valor_pago ?? p.valor)}
                            </td>
                            <td className="py-3.5 px-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {p.status === 'pendente' ? (
                                  <button
                                    onClick={() => setActiveLiquidation({ item: p, type: 'payable' })}
                                    className="bg-red-600 hover:bg-red-500 text-white font-black text-[10px] uppercase tracking-wider px-3.5 py-1.5 rounded-xl transition-all flex items-center gap-1 cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3 h-3" /> Liquidar
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => handleReopenBill(p.id, 'payable')}
                                    className="p-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                                    title="Estornar pagamento"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5 text-yellow-400" />
                                  </button>
                                )}
                                <button
                                  onClick={() => handleDeleteBill(p.id, 'payable')}
                                  className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer"
                                  title="Excluir Lançamento"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: RECURRING EXPENSES */}
          {activeTab === 'recorrentes' && (
            <RecurringExpensesManager
              companies={companies}
              suppliers={suppliers}
              onBillsGenerated={fetchFinancialRecords}
              showNotification={showNotification}
            />
          )}

          {/* TAB: CAIXAS LOGS (CORRIGIDO COM DINHEIRO REAL DA GAVETA) */}
          {activeTab === 'caixas' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="border-b border-white/5 pb-4">
                <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                  <Calculator className="text-gold-500 w-5 h-5" /> Controle de Turnos (Conferência Real da Gaveta)
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  O "Esperado em Dinheiro" considera apenas Fundo Inicial + Vendas em Dinheiro + Suprimentos - Sangrias (não soma cartão/Pix na gaveta física).
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                      <th className="py-3.5 px-4">Abertura / Fechamento</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4 text-right">Fundo Inicial</th>
                      <th className="py-3.5 px-4 text-right">Vendas Totais</th>
                      <th className="py-3.5 px-4 text-right">Em Dinheiro</th>
                      <th className="py-3.5 px-4 text-right">Supr. / Sangria</th>
                      <th className="py-3.5 px-4 text-right">Esperado Gaveta</th>
                      <th className="py-3.5 px-4 text-right">Contado</th>
                      <th className="py-3.5 px-4 text-right">Quebra</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                    {caixas.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-12 text-center text-gray-500 italic">
                          Nenhum turno de caixa aberto ainda.
                        </td>
                      </tr>
                    ) : (
                      caixas.map(c => {
                        const expectedDinheiro = c.esperado_dinheiro ?? c.saldo_inicial;
                        const diff = c.saldo_final !== undefined ? c.saldo_final - expectedDinheiro : undefined;

                        return (
                          <tr key={c.id} className="hover:bg-white/5 transition-colors">
                            <td className="py-3 px-4 font-bold text-gray-400">
                              <div>{formatDateTimeBR(c.data_abertura)}</div>
                              {c.data_fechamento && (
                                <div className="text-[10px] text-gray-500">Fech: {formatDateTimeBR(c.data_fechamento)}</div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span className={`px-2 py-0.5 rounded-full font-black text-[9px] uppercase ${
                                c.status === 'aberto'
                                  ? 'bg-green-500/10 text-green-400 border border-green-500/20'
                                  : 'bg-gray-500/10 text-gray-400 border border-white/5'
                              }`}>
                                {c.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-white tabular-nums">
                              {formatBRL(c.saldo_inicial)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-gray-300 tabular-nums">
                              {formatBRL(c.total_vendas || 0)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-400 tabular-nums">
                              {formatBRL(c.vendas_dinheiro || 0)}
                            </td>
                            <td className="py-3 px-4 text-right text-[11px] tabular-nums">
                              <span className="text-green-400">+{formatBRL(c.suprimentos || 0)}</span>
                              {' / '}
                              <span className="text-orange-400">-{formatBRL(c.sangrias || 0)}</span>
                            </td>
                            <td className="py-3 px-4 text-right font-black text-white tabular-nums">
                              {formatBRL(expectedDinheiro)}
                            </td>
                            <td className="py-3 px-4 text-right font-black text-gold-500 tabular-nums">
                              {c.saldo_final !== undefined ? formatBRL(c.saldo_final) : '-'}
                            </td>
                            <td className={`py-3 px-4 text-right font-black tabular-nums ${
                              diff === undefined
                                ? 'text-gray-500'
                                : Math.abs(diff) < 0.01
                                ? 'text-green-500'
                                : diff > 0
                                ? 'text-blue-400'
                                : 'text-red-400'
                            }`}>
                              {diff !== undefined ? formatBRL(diff) : '-'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: FISCAL PANEL */}
          {activeTab === 'fiscal' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="flex justify-between items-center border-b border-white/5 pb-4">
                <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                  <FileText className="text-gold-500 w-5 h-5" /> Painel Fiscal (NFC-e / Cupom Fiscal)
                </h3>
                <button
                  onClick={fetchFiscalData}
                  disabled={loadingFiscal}
                  className="bg-white/5 hover:bg-white/10 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCcw className={`w-4 h-4 text-white ${loadingFiscal ? 'animate-spin' : ''}`} /> Atualizar
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-gray-400 text-xs font-bold uppercase tracking-wider">
                      <th className="py-3.5 px-4">Data da Venda</th>
                      <th className="py-3.5 px-4">Cliente</th>
                      <th className="py-3.5 px-4 text-right">Valor Final</th>
                      <th className="py-3.5 px-4 text-center">Status Fiscal</th>
                      <th className="py-3.5 px-4 text-center">Links da Nota</th>
                      <th className="py-3.5 px-4 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs text-gray-300">
                    {loadingFiscal ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-gray-500">
                          <RefreshCcw className="w-8 h-8 text-gold-500 animate-spin mx-auto mb-2" />
                          Buscando dados fiscais...
                        </td>
                      </tr>
                    ) : vendasFiscal.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-gray-500 italic">
                          Nenhuma venda registrada no PDV.
                        </td>
                      </tr>
                    ) : (
                      vendasFiscal.map(venda => {
                        const doc = docsFiscal.find(d => d.referencia_id === venda.id && d.referencia_tipo === 'venda');
                        const tefTransac = tefTransactions.find(t => t.venda_id === venda.id && t.status === 'aprovado');
                        const isEmitting = emittingSaleId === venda.id;

                        return (
                          <tr key={venda.id} className="hover:bg-white/5 transition-colors">
                            <td className="py-3 px-4 font-bold text-gray-400">{formatDateTimeBR(venda.created_at)}</td>
                            <td className="py-3 px-4 font-bold text-white">{venda.customers?.name || 'Consumidor Final'}</td>
                            <td className="py-3 px-4 text-right font-black text-sm text-gold-400 tabular-nums">
                              {formatBRL(venda.valor_final)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              {!doc ? (
                                <span className="px-2 py-0.5 rounded-full font-black text-[9px] uppercase bg-gray-500/10 text-gray-400 border border-white/5">
                                  Não Emitido
                                </span>
                              ) : doc.status === 'emitido' ? (
                                <span className="px-2 py-0.5 rounded-full font-black text-[9px] uppercase bg-green-500/10 text-green-400 border border-green-500/20">
                                  Emitido
                                </span>
                              ) : doc.status === 'pendente' ? (
                                <span className="px-2 py-0.5 rounded-full font-black text-[9px] uppercase bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 animate-pulse">
                                  Processando
                                </span>
                              ) : doc.status === 'erro' ? (
                                <div className="flex flex-col items-center gap-1">
                                  <span className="px-2 py-0.5 rounded-full font-black text-[9px] uppercase bg-red-500/10 text-red-400 border border-red-500/20">
                                    Erro
                                  </span>
                                  <span className="text-[9px] text-red-500/80 max-w-[180px] break-words text-center">
                                    {doc.erro_retorno || 'Erro desconhecido'}
                                  </span>
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full font-black text-[9px] uppercase bg-gray-500/10 text-gray-400 border border-white/5">
                                  {doc.status}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-center">
                              {doc?.status === 'emitido' ? (
                                <div className="flex justify-center gap-3">
                                  <button
                                    onClick={() => handleDownloadFiscalDoc(doc.chave || doc.id, 'pdf', doc.pdf_url, venda)}
                                    disabled={loadingDocId === `${doc.chave || doc.id}_pdf`}
                                    className="text-gold-400 hover:text-gold-500 disabled:opacity-50 font-bold flex items-center gap-1 text-[11px] cursor-pointer"
                                  >
                                    {loadingDocId === `${doc.chave || doc.id}_pdf` ? <RefreshCcw className="w-3 h-3 animate-spin" /> : <ExternalLink className="w-3 h-3" />}
                                    PDF
                                  </button>
                                  <button
                                    onClick={() => handleDownloadFiscalDoc(doc.chave || doc.id, 'xml', doc.xml_url)}
                                    disabled={loadingDocId === `${doc.chave || doc.id}_xml`}
                                    className="text-gray-400 hover:text-gray-300 disabled:opacity-50 font-bold flex items-center gap-1 text-[11px] cursor-pointer"
                                  >
                                    {loadingDocId === `${doc.chave || doc.id}_xml` ? <RefreshCcw className="w-3 h-3 animate-spin" /> : <ExternalLink className="w-3 h-3" />}
                                    XML
                                  </button>
                                </div>
                              ) : (
                                <span className="text-gray-600">-</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                                {(!doc || doc.status === 'erro' || doc.status === 'emitido') && (
                                  <button
                                    onClick={() => handleEmitInvoice(venda.id)}
                                    disabled={isEmitting || emittingSaleId !== null}
                                    className="bg-green-500 hover:bg-green-600 disabled:opacity-50 text-ink-950 font-black text-[9px] uppercase tracking-wider px-2.5 py-1 rounded-xl transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                                  >
                                    {isEmitting && <RefreshCcw className="w-3 h-3 animate-spin" />}
                                    {doc?.status === 'emitido' ? 'Reemitir / Atualizar' : doc ? 'Reemitir' : 'Emitir NFC-e'}
                                  </button>
                                )}
                                <button
                                  onClick={() => handlePrintLocalReceipt(venda)}
                                  className="bg-white/5 hover:bg-white/10 text-gray-300 font-bold text-[9px] uppercase tracking-wider px-2.5 py-1 rounded-xl transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <Printer className="w-3 h-3" /> Recibo
                                </button>
                                {tefTransac && (
                                  <button
                                    onClick={() => {
                                      if (tefTransac.comprovante_cliente) handlePrintTefReceipt(tefTransac.comprovante_cliente);
                                      if (tefTransac.comprovante_estabelecimento) setTimeout(() => handlePrintTefReceipt(tefTransac.comprovante_estabelecimento), 500);
                                    }}
                                    className="bg-gold-500 hover:bg-gold-600 text-ink-950 font-black text-[9px] uppercase tracking-wider px-2.5 py-1 rounded-xl transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                                  >
                                    <Printer className="w-3.5 h-3.5" /> Reimprimir TEF
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MANUAL PAYABLE MODAL */}
      <AnimatePresence>
        {isPayableModalOpen && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
            <div onClick={() => setIsPayableModalOpen(false)} className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-md bg-ink-900 border border-white/10 rounded-[2.5rem] p-6 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <h3 className="text-lg font-display font-black text-white uppercase tracking-tight mb-6">
                Lançar Nova Despesa (Contas a Pagar)
              </h3>

              <form onSubmit={handleSavePayable} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Descrição</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Conta de Energia Elétrica - Maio/2026"
                    value={newPayable.descricao}
                    onChange={e => setNewPayable({ ...newPayable, descricao: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Categoria</label>
                    <select
                      value={newPayable.categoria}
                      onChange={e => setNewPayable({ ...newPayable, categoria: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                    >
                      <option value="aluguel">Aluguel</option>
                      <option value="energia">Energia Elétrica</option>
                      <option value="agua">Água / Saneamento</option>
                      <option value="folha">Folha de Pagamento</option>
                      <option value="impostos">Impostos / Taxas</option>
                      <option value="compra_mercadoria">Compra Mercadoria</option>
                      <option value="outros">Outros Custos</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Valor (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      placeholder="0.00"
                      value={newPayable.valor}
                      onChange={e => setNewPayable({ ...newPayable, valor: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-bold text-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Vencimento</label>
                  <input
                    type="date"
                    required
                    value={newPayable.vencimento}
                    onChange={e => setNewPayable({ ...newPayable, vencimento: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Unidade pagadora (Empresa)</label>
                  <select
                    value={newPayable.empresa_id}
                    onChange={e => setNewPayable({ ...newPayable, empresa_id: e.target.value })}
                    required
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  >
                    {companies.map(c => (
                      <option key={c.id} value={c.id}>{c.nome_fantasia}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Fornecedor (Opcional)</label>
                  <select
                    value={newPayable.fornecedor_id}
                    onChange={e => setNewPayable({ ...newPayable, fornecedor_id: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  >
                    <option value="">Nenhum fornecedor...</option>
                    {suppliers.map(s => (
                      <option key={s.id} value={s.id}>{s.nome_fantasia || s.razao_social}</option>
                    ))}
                  </select>
                </div>

                <div className="pt-2 border-t border-white/5 space-y-3">
                  <div className="flex items-center justify-between p-3 bg-white/5 rounded-2xl border border-white/5">
                    <div>
                      <p className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Repeat className="w-3.5 h-3.5 text-gold-500" /> Despesa Parcelada?
                      </p>
                      <p className="text-[10px] text-gray-400">Gerar múltiplas parcelas com vencimentos futuros</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newPayable.is_parcelado}
                        onChange={e => setNewPayable({ ...newPayable, is_parcelado: e.target.checked })}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-ink-950 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gold-500"></div>
                    </label>
                  </div>

                  {newPayable.is_parcelado && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="space-y-3 p-3.5 bg-ink-950/80 rounded-2xl border border-gold-500/20"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[10px] text-gray-400 uppercase font-black tracking-widest ml-1">Nº de Parcelas</label>
                          <input
                            type="number"
                            min="2"
                            max="60"
                            required={newPayable.is_parcelado}
                            value={newPayable.qtd_parcelas}
                            onChange={e => setNewPayable({ ...newPayable, qtd_parcelas: Math.max(2, parseInt(e.target.value) || 2) })}
                            className="w-full bg-ink-900 border border-white/10 rounded-xl py-2 px-3 text-xs font-bold text-white focus:outline-none focus:border-gold-500"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] text-gray-400 uppercase font-black tracking-widest ml-1">Intervalo</label>
                          <select
                            value={newPayable.intervalo}
                            onChange={e => setNewPayable({ ...newPayable, intervalo: e.target.value as any })}
                            className="w-full bg-ink-900 border border-white/10 rounded-xl py-2 px-3 text-xs text-white focus:outline-none"
                          >
                            <option value="mensal">Mensal (30 dias)</option>
                            <option value="quinzenal">Quinzenal (15 dias)</option>
                            <option value="semanal">Semanal (7 dias)</option>
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] text-gray-400 uppercase font-black tracking-widest ml-1">O valor informado acima é:</label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setNewPayable({ ...newPayable, tipo_divisao: 'total' })}
                            className={`py-2 px-2.5 rounded-xl text-[10px] font-black uppercase transition-all border ${
                              newPayable.tipo_divisao === 'total'
                                ? 'bg-gold-500/20 border-gold-500 text-gold-500'
                                : 'bg-ink-900 border-white/5 text-gray-400 hover:text-white'
                            }`}
                          >
                            Valor Total ({newPayable.qtd_parcelas}x de {formatBRL(Number(newPayable.valor || 0) / newPayable.qtd_parcelas)})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNewPayable({ ...newPayable, tipo_divisao: 'por_parcela' })}
                            className={`py-2 px-2.5 rounded-xl text-[10px] font-black uppercase transition-all border ${
                              newPayable.tipo_divisao === 'por_parcela'
                                ? 'bg-gold-500/20 border-gold-500 text-gold-500'
                                : 'bg-ink-900 border-white/5 text-gray-400 hover:text-white'
                            }`}
                          >
                            Por Parcela (Total {formatBRL(Number(newPayable.valor || 0) * newPayable.qtd_parcelas)})
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </div>

                <div className="flex gap-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setIsPayableModalOpen(false)}
                    className="flex-1 bg-white/5 hover:bg-white/10 text-gray-400 font-bold py-3 rounded-xl uppercase tracking-wider text-xs border border-white/10 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingPayable}
                    className="flex-1 bg-gold-500 hover:bg-gold-600 text-ink-950 font-black py-3 rounded-xl uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isSavingPayable ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : 'Lançar'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MANUAL RECEIVABLE MODAL */}
      <AnimatePresence>
        {isReceivableModalOpen && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
            <div onClick={() => setIsReceivableModalOpen(false)} className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-md bg-ink-900 border border-white/10 rounded-[2.5rem] p-6 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <h3 className="text-lg font-display font-black text-white uppercase tracking-tight mb-6">
                Lançar Nova Receita (Contas a Receber)
              </h3>

              <form onSubmit={handleSaveReceivable} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Descrição</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Convênio Mensalidade Restaurante X"
                    value={newReceivable.descricao}
                    onChange={e => setNewReceivable({ ...newReceivable, descricao: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Categoria</label>
                    <select
                      value={newReceivable.categoria}
                      onChange={e => setNewReceivable({ ...newReceivable, categoria: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                    >
                      <option value="venda_balcao">Venda Balcão / PDV</option>
                      <option value="venda_online">Venda Online</option>
                      <option value="convenio">Convênio Empresa</option>
                      <option value="outros">Outras Receitas</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Valor (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      placeholder="0.00"
                      value={newReceivable.valor}
                      onChange={e => setNewReceivable({ ...newReceivable, valor: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-bold text-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Vencimento</label>
                  <input
                    type="date"
                    required
                    value={newReceivable.vencimento}
                    onChange={e => setNewReceivable({ ...newReceivable, vencimento: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Unidade Receptora (Empresa)</label>
                  <select
                    value={newReceivable.empresa_id}
                    onChange={e => setNewReceivable({ ...newReceivable, empresa_id: e.target.value })}
                    required
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  >
                    {companies.map(c => (
                      <option key={c.id} value={c.id}>{c.nome_fantasia}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Nome do Cliente (Opcional)</label>
                  <input
                    type="text"
                    placeholder="Ex: Maria de Souza"
                    value={newReceivable.cliente_nome}
                    onChange={e => setNewReceivable({ ...newReceivable, cliente_nome: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="flex gap-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setIsReceivableModalOpen(false)}
                    className="flex-1 bg-white/5 hover:bg-white/10 text-gray-400 font-bold py-3 rounded-xl uppercase tracking-wider text-xs border border-white/10 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingReceivable}
                    className="flex-1 bg-gold-500 hover:bg-gold-600 text-ink-950 font-black py-3 rounded-xl uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isSavingReceivable ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : 'Lançar'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* LIQUIDATION / SETTLEMENT MODAL */}
      {activeLiquidation && (
        <LiquidationModal
          isOpen={!!activeLiquidation}
          onClose={() => setActiveLiquidation(null)}
          title={activeLiquidation.item.descricao}
          originalValue={Number(activeLiquidation.item.valor)}
          dueDate={activeLiquidation.item.vencimento}
          entityName={
            activeLiquidation.type === 'payable'
              ? (activeLiquidation.item as AccountsPayable).fornecedores?.nome_fantasia || (activeLiquidation.item as AccountsPayable).fornecedores?.razao_social
              : (activeLiquidation.item as AccountsReceivable).cliente_nome
          }
          type={activeLiquidation.type}
          onConfirm={handleConfirmLiquidation}
        />
      )}
    </div>
  );
}
