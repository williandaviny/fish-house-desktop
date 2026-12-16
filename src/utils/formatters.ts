export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_7_days'
  | 'this_month'
  | 'last_month'
  | 'next_month'
  | 'last_30_days'
  | 'this_year'
  | 'custom'
  | 'all';

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formata valores monetários no padrão brasileiro (ex.: R$ 38.808,43).
 */
export function formatBRL(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 'R$ 0,00';
  return brlFormatter.format(num);
}

/**
 * Formata números decimais ou inteiros no padrão brasileiro (ex.: 1.250,50).
 */
export function formatNumberBR(value: number | string | null | undefined, decimals = 2): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return decimals > 0 ? `0,${'0'.repeat(decimals)}` : '0';
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Retorna YYYY-MM-DD no fuso local do usuário, evitando deslocamento UTC após 21h.
 */
export function getLocalDateStr(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Formata data YYYY-MM-DD ou ISO timestamp para DD/MM/AAAA no fuso local.
 */
export function formatDateBR(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const trimmed = String(dateStr).trim();
  if (!trimmed) return '-';
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T12:00:00`)
    : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleDateString('pt-BR');
}

/**
 * Formata data e hora ISO para DD/MM/AAAA HH:mm no fuso local.
 */
export function formatDateTimeBR(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return String(dateStr);
  return parsed.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toLocalStartISO(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

function toLocalEndISO(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
}

/**
 * Calcula limites exatos (local YYYY-MM-DD e ISO UTC para queries) para um período preset.
 */
export function getPeriodRange(
  period: PeriodPreset,
  customStart?: string,
  customEnd?: string
): {
  startDate: string;
  endDate: string;
  startISO: string;
  endISO: string;
  label: string;
} {
  const now = new Date();
  const today = getLocalDateStr(now);

  if (period === 'today') {
    return {
      startDate: today,
      endDate: today,
      startISO: toLocalStartISO(today),
      endISO: toLocalEndISO(today),
      label: 'Hoje',
    };
  }

  if (period === 'yesterday') {
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yStr = getLocalDateStr(yest);
    return {
      startDate: yStr,
      endDate: yStr,
      startISO: toLocalStartISO(yStr),
      endISO: toLocalEndISO(yStr),
      label: 'Ontem',
    };
  }

  if (period === 'this_week') {
    const dayOfWeek = now.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const startDate = getLocalDateStr(monday);
    const endDate = getLocalDateStr(sunday);
    return {
      startDate,
      endDate,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(endDate),
      label: 'Esta Semana',
    };
  }

  if (period === 'last_7_days') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const startDate = getLocalDateStr(start);
    return {
      startDate,
      endDate: today,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(today),
      label: 'Últimos 7 dias',
    };
  }

  if (period === 'this_month') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const startDate = getLocalDateStr(first);
    const endDate = getLocalDateStr(last);
    return {
      startDate,
      endDate,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(endDate),
      label: 'Este Mês',
    };
  }

  if (period === 'last_month') {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    const startDate = getLocalDateStr(first);
    const endDate = getLocalDateStr(last);
    return {
      startDate,
      endDate,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(endDate),
      label: 'Mês Passado',
    };
  }

  if (period === 'next_month') {
    const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 2, 0);
    const startDate = getLocalDateStr(first);
    const endDate = getLocalDateStr(last);
    return {
      startDate,
      endDate,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(endDate),
      label: 'Próximo Mês',
    };
  }

  if (period === 'last_30_days') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    const startDate = getLocalDateStr(start);
    return {
      startDate,
      endDate: today,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(today),
      label: 'Últimos 30 dias',
    };
  }

  if (period === 'this_year') {
    const first = new Date(now.getFullYear(), 0, 1);
    const last = new Date(now.getFullYear(), 11, 31);
    const startDate = getLocalDateStr(first);
    const endDate = getLocalDateStr(last);
    return {
      startDate,
      endDate,
      startISO: toLocalStartISO(startDate),
      endISO: toLocalEndISO(endDate),
      label: `Ano ${now.getFullYear()}`,
    };
  }

  if (period === 'custom') {
    const startDate = customStart || today;
    const endDate = customEnd || customStart || today;
    const orderedStart = startDate <= endDate ? startDate : endDate;
    const orderedEnd = startDate <= endDate ? endDate : startDate;
    return {
      startDate: orderedStart,
      endDate: orderedEnd,
      startISO: toLocalStartISO(orderedStart),
      endISO: toLocalEndISO(orderedEnd),
      label: `${formatDateBR(orderedStart)} a ${formatDateBR(orderedEnd)}`,
    };
  }

  // 'all'
  return {
    startDate: '1970-01-01',
    endDate: '2999-12-31',
    startISO: '1970-01-01T00:00:00.000Z',
    endISO: '2999-12-31T23:59:59.999Z',
    label: 'Todo o Histórico',
  };
}

/**
 * Extrai YYYY-MM-DD local de uma string YYYY-MM-DD ou timestamp ISO.
 */
export function extractLocalDateStr(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const trimmed = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed) && !trimmed.includes('T') && !trimmed.includes(' ')) {
    return trimmed.slice(0, 10);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return getLocalDateStr(parsed);
}

/**
 * Verifica se uma data (YYYY-MM-DD ou ISO) está dentro do intervalo [startDate, endDate].
 */
export function isDateInRange(
  dateStr: string | null | undefined,
  startDate: string,
  endDate: string
): boolean {
  if (!dateStr) return false;
  const localDay = extractLocalDateStr(dateStr);
  if (!localDay) return false;
  return localDay >= startDate && localDay <= endDate;
}

/**
 * Exporta dados para CSV com BOM UTF-8 e separador ponto-e-vírgula (compatível com Excel PT-BR).
 */
export function exportToCSV(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): void {
  const escapeCell = (cell: string | number | null | undefined): string => {
    const str = cell === null || cell === undefined ? '' : String(cell);
    const cleaned = str.replace(/\r?\n/g, ' ');
    if (cleaned.includes(';') || cleaned.includes('"') || cleaned.includes(',')) {
      return `"${cleaned.replace(/"/g, '""')}"`;
    }
    return cleaned;
  };

  const csvLines = [
    headers.map(escapeCell).join(';'),
    ...rows.map(row => row.map(escapeCell).join(';')),
  ];

  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
