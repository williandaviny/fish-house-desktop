import { formatBRL, formatDateBR, formatDateTimeBR } from './formatters';

export type ReportMode = 'complete' | 'ledger' | 'sales' | 'payables' | 'receivables' | 'caixas';

export interface ReportLedgerRow {
  data: string;
  origem: string;
  descricao: string;
  forma_pagamento?: string;
  entidade?: string;
  tipo: 'entrada' | 'saida';
  valor: number;
  saldoAcumulado: number;
}

export interface ReportPaymentSummaryRow {
  metodo: string;
  canal: string;
  qtd: number;
  bruto: number;
  conciliado: number;
  pendente: number;
  taxaEstimada: number;
  liquido: number;
}

export interface ReportSaleRow {
  data: string;
  canal: 'PDV' | 'Online';
  referencia: string;
  cliente: string;
  pagamento: string;
  desconto: number;
  valorFinal: number;
  statusConciliacao: string;
}

export interface ReportTitleRow {
  vencimento: string;
  dataBaixa?: string;
  descricao: string;
  categoria: string;
  entidade: string;
  status: string;
  valor: number;
}

export interface ReportCaixaRow {
  abertura: string;
  fechamento?: string;
  empresa: string;
  status: string;
  saldoInicial: number;
  vendasTotais: number;
  suprimentos: number;
  sangrias: number;
  esperadoDinheiro: number;
  contado?: number;
  diferenca?: number;
}

export interface ExecutiveReportPayload {
  mode: ReportMode;
  periodLabel: string;
  companyLabel: string;
  summary: {
    faturamentoBruto: number;
    descontos: number;
    faturamentoLiquido: number;
    balcaoLiquido: number;
    onlineLiquido: number;
    qtdVendas: number;
    ticketMedio: number;
    totalEntradasCaixa: number;
    totalSaidasCaixa: number;
    resultadoCaixa: number;
    aReceberCartoesConciliar: number;
    aReceberFiadoOutros: number;
    aReceberTotalPendente: number;
    aPagarVencidas: number;
    aPagarPeriodo: number;
    saldoProjetado: number;
  };
  paymentSummary: ReportPaymentSummaryRow[];
  ledgerRows: ReportLedgerRow[];
  salesRows: ReportSaleRow[];
  payablesRows: ReportTitleRow[];
  receivablesRows: ReportTitleRow[];
  caixasRows: ReportCaixaRow[];
}

function escapeHtml(text: string | number | null | undefined): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MODE_TITLES: Record<ReportMode, string> = {
  complete: 'Relatório Financeiro & Gerencial Completo',
  ledger: 'Livro Caixa & Fluxo Consolidado',
  sales: 'Relatório de Vendas & Conciliação de Recebíveis',
  payables: 'Relatório de Contas a Pagar',
  receivables: 'Relatório de Contas a Receber',
  caixas: 'Relatório de Turnos & Conferência de Caixa',
};

/**
 * Gera e abre janela de impressão A4 / PDF com DRE simplificado, conciliação e Livro Caixa.
 */
export function printExecutiveFinancialReport(data: ExecutiveReportPayload): void {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Permita pop-ups no navegador para visualizar e imprimir o relatório.');
    return;
  }

  const { mode, periodLabel, companyLabel, summary } = data;
  const showAll = mode === 'complete';

  const summaryHtml = `
    <div class="section">
      <h2>1. Resumo Executivo & DRE Simplificado</h2>
      <div class="kpi-grid">
        <div class="kpi-card gold">
          <div class="kpi-label">Faturamento Líquido (${escapeHtml(periodLabel)})</div>
          <div class="kpi-val">${formatBRL(summary.faturamentoLiquido)}</div>
          <div class="kpi-sub">Balcão: ${formatBRL(summary.balcaoLiquido)} · Online: ${formatBRL(summary.onlineLiquido)}</div>
          <div class="kpi-sub">${summary.qtdVendas} venda(s) · Ticket médio: ${formatBRL(summary.ticketMedio)}</div>
        </div>
        <div class="kpi-card green">
          <div class="kpi-label">Fluxo Realizado (Entrou em Caixa)</div>
          <div class="kpi-val pos">${formatBRL(summary.totalEntradasCaixa)}</div>
          <div class="kpi-sub">Saídas pagas/sangrias: <strong class="neg">${formatBRL(summary.totalSaidasCaixa)}</strong></div>
          <div class="kpi-sub">Saldo líquido realizado: <strong>${formatBRL(summary.resultadoCaixa)}</strong></div>
        </div>
        <div class="kpi-card amber">
          <div class="kpi-label">A Receber em Aberto (Total)</div>
          <div class="kpi-val warn">${formatBRL(summary.aReceberTotalPendente)}</div>
          <div class="kpi-sub">Cartões/PDV a conciliar: ${formatBRL(summary.aReceberCartoesConciliar)}</div>
          <div class="kpi-sub">Fiado / Outros: ${formatBRL(summary.aReceberFiadoOutros)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Contas a Pagar & Projeção</div>
          <div class="kpi-val neg">${formatBRL(summary.aPagarVencidas + summary.aPagarPeriodo)}</div>
          <div class="kpi-sub">Em atraso: ${formatBRL(summary.aPagarVencidas)} · Período: ${formatBRL(summary.aPagarPeriodo)}</div>
          <div class="kpi-sub">Saldo projetado: <strong>${formatBRL(summary.saldoProjetado)}</strong></div>
        </div>
      </div>

      <table class="dre-table">
        <tbody>
          <tr>
            <td>(+) Faturamento Bruto (Balcão + Online)</td>
            <td class="right">${formatBRL(summary.faturamentoBruto)}</td>
            <td>(+) Total Entradas Realizadas (Livro Caixa)</td>
            <td class="right pos">${formatBRL(summary.totalEntradasCaixa)}</td>
          </tr>
          <tr>
            <td>(-) Descontos Concedidos</td>
            <td class="right neg">- ${formatBRL(summary.descontos)}</td>
            <td>(-) Total Saídas Realizadas (Pagamentos + Sangrias)</td>
            <td class="right neg">- ${formatBRL(summary.totalSaidasCaixa)}</td>
          </tr>
          <tr class="dre-total">
            <td>(=) Faturamento Líquido de Vendas</td>
            <td class="right">${formatBRL(summary.faturamentoLiquido)}</td>
            <td>(=) Resultado Líquido Realizado no Período</td>
            <td class="right ${summary.resultadoCaixa >= 0 ? 'pos' : 'neg'}">${formatBRL(summary.resultadoCaixa)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;

  const paymentSummaryHtml = (showAll || mode === 'sales') ? `
    <div class="section">
      <h2>${showAll ? '2. ' : ''}Resumo por Forma de Pagamento & Conciliação</h2>
      <table>
        <thead>
          <tr>
            <th>Forma de Pagamento</th>
            <th>Canal</th>
            <th class="right">Qtd.</th>
            <th class="right">Bruto</th>
            <th class="right">Conciliado</th>
            <th class="right">Pendente</th>
            <th class="right">Taxa Est.</th>
            <th class="right">Líquido Est.</th>
          </tr>
        </thead>
        <tbody>
          ${data.paymentSummary.length === 0 ? '<tr><td colspan="8" class="empty">Sem movimentações de vendas no período.</td></tr>' : data.paymentSummary.map(r => `
            <tr>
              <td><strong>${escapeHtml(r.metodo)}</strong></td>
              <td>${escapeHtml(r.canal)}</td>
              <td class="right">${r.qtd}</td>
              <td class="right">${formatBRL(r.bruto)}</td>
              <td class="right pos">${formatBRL(r.conciliado)}</td>
              <td class="right ${r.pendente > 0 ? 'warn' : ''}">${formatBRL(r.pendente)}</td>
              <td class="right neg">${formatBRL(r.taxaEstimada)}</td>
              <td class="right"><strong>${formatBRL(r.liquido)}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const ledgerHtml = (showAll || mode === 'ledger') ? `
    <div class="section">
      <h2>${showAll ? '3. ' : ''}Livro Caixa Cronológico (Extrato Realizado com Saldo Acumulado)</h2>
      <table>
        <thead>
          <tr>
            <th>Data</th>
            <th>Origem</th>
            <th>Descrição / Histórico</th>
            <th>Forma Pgto.</th>
            <th>Cliente / Fornecedor</th>
            <th class="right">Entrada (+)</th>
            <th class="right">Saída (-)</th>
            <th class="right">Saldo Acumulado</th>
          </tr>
        </thead>
        <tbody>
          ${data.ledgerRows.length === 0 ? '<tr><td colspan="8" class="empty">Nenhum lançamento realizado no período.</td></tr>' : data.ledgerRows.map(r => `
            <tr>
              <td>${formatDateBR(r.data)}</td>
              <td><span class="badge">${escapeHtml(r.origem)}</span></td>
              <td>${escapeHtml(r.descricao)}</td>
              <td>${escapeHtml(r.forma_pagamento || '-')}</td>
              <td>${escapeHtml(r.entidade || '-')}</td>
              <td class="right pos">${r.tipo === 'entrada' ? formatBRL(r.valor) : '-'}</td>
              <td class="right neg">${r.tipo === 'saida' ? formatBRL(r.valor) : '-'}</td>
              <td class="right ${r.saldoAcumulado >= 0 ? '' : 'neg'}"><strong>${formatBRL(r.saldoAcumulado)}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const salesHtml = (showAll || mode === 'sales') ? `
    <div class="section">
      <h2>${showAll ? '4. ' : ''}Relatório Detalhado de Vendas (${data.salesRows.length} registros)</h2>
      <table>
        <thead>
          <tr>
            <th>Data/Hora</th>
            <th>Canal</th>
            <th>Ref.</th>
            <th>Cliente</th>
            <th>Forma(s) de Pagamento</th>
            <th class="right">Desconto</th>
            <th class="right">Valor Final</th>
            <th>Conciliação</th>
          </tr>
        </thead>
        <tbody>
          ${data.salesRows.length === 0 ? '<tr><td colspan="8" class="empty">Nenhuma venda registrada no período.</td></tr>' : data.salesRows.map(s => `
            <tr>
              <td>${formatDateTimeBR(s.data)}</td>
              <td>${escapeHtml(s.canal)}</td>
              <td class="mono">#${escapeHtml(s.referencia)}</td>
              <td>${escapeHtml(s.cliente)}</td>
              <td>${escapeHtml(s.pagamento)}</td>
              <td class="right">${s.desconto > 0 ? formatBRL(s.desconto) : '-'}</td>
              <td class="right"><strong>${formatBRL(s.valorFinal)}</strong></td>
              <td>${escapeHtml(s.statusConciliacao)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const payablesHtml = (showAll || mode === 'payables') ? `
    <div class="section">
      <h2>${showAll ? '5. ' : ''}Contas a Pagar (${data.payablesRows.length} títulos)</h2>
      <table>
        <thead>
          <tr>
            <th>Vencimento</th>
            <th>Baixa</th>
            <th>Descrição</th>
            <th>Categoria</th>
            <th>Fornecedor</th>
            <th>Situação</th>
            <th class="right">Valor</th>
          </tr>
        </thead>
        <tbody>
          ${data.payablesRows.length === 0 ? '<tr><td colspan="7" class="empty">Nenhuma conta a pagar no filtro.</td></tr>' : data.payablesRows.map(p => `
            <tr>
              <td>${formatDateBR(p.vencimento)}</td>
              <td>${p.dataBaixa ? formatDateBR(p.dataBaixa) : '-'}</td>
              <td>${escapeHtml(p.descricao)}</td>
              <td>${escapeHtml(p.categoria)}</td>
              <td>${escapeHtml(p.entidade)}</td>
              <td>${escapeHtml(p.status)}</td>
              <td class="right neg"><strong>${formatBRL(p.valor)}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const receivablesHtml = (showAll || mode === 'receivables') ? `
    <div class="section">
      <h2>${showAll ? '6. ' : ''}Contas a Receber (${data.receivablesRows.length} títulos)</h2>
      <table>
        <thead>
          <tr>
            <th>Vencimento</th>
            <th>Recebimento</th>
            <th>Descrição</th>
            <th>Categoria</th>
            <th>Cliente</th>
            <th>Situação</th>
            <th class="right">Valor</th>
          </tr>
        </thead>
        <tbody>
          ${data.receivablesRows.length === 0 ? '<tr><td colspan="7" class="empty">Nenhuma conta a receber no filtro.</td></tr>' : data.receivablesRows.map(r => `
            <tr>
              <td>${formatDateBR(r.vencimento)}</td>
              <td>${r.dataBaixa ? formatDateBR(r.dataBaixa) : '-'}</td>
              <td>${escapeHtml(r.descricao)}</td>
              <td>${escapeHtml(r.categoria)}</td>
              <td>${escapeHtml(r.entidade)}</td>
              <td>${escapeHtml(r.status)}</td>
              <td class="right pos"><strong>${formatBRL(r.valor)}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const caixasHtml = (showAll || mode === 'caixas') ? `
    <div class="section">
      <h2>${showAll ? '7. ' : ''}Turnos & Conferência de Gaveta (${data.caixasRows.length} turnos)</h2>
      <table>
        <thead>
          <tr>
            <th>Abertura</th>
            <th>Fechamento</th>
            <th>Status</th>
            <th class="right">Fundo Inicial</th>
            <th class="right">Vendas Totais</th>
            <th class="right">Supr./Sangria</th>
            <th class="right">Esperado Dinheiro</th>
            <th class="right">Contado</th>
            <th class="right">Quebra</th>
          </tr>
        </thead>
        <tbody>
          ${data.caixasRows.length === 0 ? '<tr><td colspan="9" class="empty">Nenhum turno registrado.</td></tr>' : data.caixasRows.map(c => `
            <tr>
              <td>${formatDateTimeBR(c.abertura)}</td>
              <td>${c.fechamento ? formatDateTimeBR(c.fechamento) : '-'}</td>
              <td>${escapeHtml(c.status.toUpperCase())}</td>
              <td class="right">${formatBRL(c.saldoInicial)}</td>
              <td class="right">${formatBRL(c.vendasTotais)}</td>
              <td class="right">+${formatBRL(c.suprimentos)} / -${formatBRL(c.sangrias)}</td>
              <td class="right"><strong>${formatBRL(c.esperadoDinheiro)}</strong></td>
              <td class="right">${c.contado !== undefined ? formatBRL(c.contado) : '-'}</td>
              <td class="right ${c.diferenca !== undefined && c.diferenca < 0 ? 'neg' : 'pos'}">${c.diferenca !== undefined ? formatBRL(c.diferenca) : '-'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(MODE_TITLES[mode])} - Fish House</title>
        <style>
          @page { size: A4; margin: 14mm; }
          * { box-sizing: border-box; }
          body { font-family: 'Segoe UI', Arial, sans-serif; color: #111827; font-size: 11px; margin: 0; padding: 0; line-height: 1.4; }
          .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #cfa14a; padding-bottom: 10px; margin-bottom: 18px; }
          .brand h1 { margin: 0; font-size: 18px; color: #0f172a; letter-spacing: 0.02em; }
          .brand p { margin: 2px 0 0; font-size: 10px; color: #4b5563; }
          .meta { text-align: right; font-size: 10px; color: #374151; }
          .meta strong { color: #111827; }
          .section { margin-bottom: 20px; page-break-inside: avoid; }
          h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #0f172a; border-left: 4px solid #cfa14a; padding-left: 8px; margin: 0 0 10px; }
          .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 12px; }
          .kpi-card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; background: #f9fafb; }
          .kpi-card.gold { border-color: #e5c687; background: #fffbeb; }
          .kpi-card.green { border-color: #a7f3d0; background: #ecfdf5; }
          .kpi-card.amber { border-color: #fde68a; background: #fffbeb; }
          .kpi-label { font-size: 9px; text-transform: uppercase; font-weight: 700; color: #6b7280; }
          .kpi-val { font-size: 15px; font-weight: 800; margin: 4px 0; color: #111827; }
          .kpi-sub { font-size: 9px; color: #4b5563; }
          table { width: 100%; border-collapse: collapse; font-size: 10px; margin-top: 6px; }
          th { background: #f3f4f6; color: #374151; text-align: left; padding: 6px 8px; border-bottom: 1.5px solid #d1d5db; font-size: 9px; text-transform: uppercase; }
          td { padding: 5px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
          tr:nth-child(even) td { background: #fafafa; }
          .dre-table td { background: #ffffff !important; border: 1px solid #e5e7eb; padding: 6px 10px; }
          .dre-total td { background: #f8fafc !important; font-weight: 800; border-top: 2px solid #9ca3af; }
          .right { text-align: right; font-variant-numeric: tabular-nums; }
          .mono { font-family: monospace; }
          .pos { color: #15803d; font-weight: 700; }
          .neg { color: #b91c1c; font-weight: 700; }
          .warn { color: #b45309; font-weight: 700; }
          .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; background: #e5e7eb; font-size: 8.5px; font-weight: 700; text-transform: uppercase; }
          .empty { text-align: center; color: #6b7280; font-style: italic; padding: 12px; }
          .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 36px; page-break-inside: avoid; }
          .sig-line { border-top: 1px solid #374151; text-align: center; padding-top: 6px; font-size: 10px; color: #4b5563; }
          @media print {
            body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="brand">
            <h1>FISH HOUSE SC LTDA · PEIXARIA PREMIUM</h1>
            <p>CNPJ: 63.265.618/0001-01 · Navegantes/SC · ${escapeHtml(MODE_TITLES[mode])}</p>
          </div>
          <div class="meta">
            <div>Período: <strong>${escapeHtml(periodLabel)}</strong></div>
            <div>Unidade: <strong>${escapeHtml(companyLabel)}</strong></div>
            <div>Emitido em: <strong>${new Date().toLocaleString('pt-BR')}</strong></div>
          </div>
        </div>

        ${summaryHtml}
        ${paymentSummaryHtml}
        ${ledgerHtml}
        ${salesHtml}
        ${payablesHtml}
        ${receivablesHtml}
        ${caixasHtml}

        <div class="signatures">
          <div class="sig-line">Conferência Gerência / Caixa</div>
          <div class="sig-line">Contabilidade / Diretoria</div>
        </div>

        <script>
          window.onload = function() {
            setTimeout(function() { window.print(); }, 250);
          };
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
}
