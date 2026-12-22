import { supabase } from '../../lib/supabase';
import { getWhatsAppSettings } from '../../utils/whatsapp';

export interface EmailSendResult {
  sent: boolean;
  maskedTarget?: string;
  fallback?: boolean;
  error?: string;
}

function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return email;
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}***@${domain}`;
}

async function callSendEmailEndpoint(body: Record<string, unknown>): Promise<{ ok: boolean; fallback?: boolean; error?: string }> {
  const { data: { session } } = await supabase.auth.getSession();
  const accessToken = session?.access_token;

  if (!accessToken) {
    return {
      ok: false,
      error: 'Sessão expirada. Faça login novamente no painel para enviar e-mails.',
    };
  }

  const endpoints = ['/api/send-email', 'https://peixariafishhouse.com.br/api/send-email'];
  let lastError = 'Não foi possível conectar ao servidor de envio de e-mail.';

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        // Quando rodando no vite preview/dev local sem backend /api/send-email, tenta o servidor de produção
        continue;
      }

      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.success) {
        return { ok: true, fallback: !!data.fallback };
      }

      if (data?.error) {
        lastError = String(data.error);
        // Se for erro definitivo de configuração/autenticação/domínio, retorna direto sem tentar outro endpoint
        if (response.status === 400 || response.status === 401 || response.status === 503) {
          return { ok: false, error: lastError };
        }
      }
    } catch (err: any) {
      lastError = err?.message || lastError;
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Envia PIN de segurança de 6 dígitos por e-mail (via Resend) para a gerente autorizar ajuste manual de estoque
 */
export async function sendStockAdjustmentPinByEmail(params: {
  productName: string;
  locationName: string;
  mode: 'add' | 'subtract';
  quantity: number;
  unit: string;
  adjustType: string;
  reason: string;
  operatorEmail?: string;
  pin: string;
}): Promise<EmailSendResult> {
  try {
    const settings = await getWhatsAppSettings();
    const managerEmail = (settings?.whatsapp_evo_group_notifications?.manager_email || '').trim();
    const customFrom = (settings?.whatsapp_evo_group_notifications?.resend_from_email || '').trim();

    if (!managerEmail || !managerEmail.includes('@')) {
      return {
        sent: false,
        error: 'E-mail da gerente não configurado. Informe o e-mail em Configurações > E-mail & PIN.',
      };
    }

    const res = await callSendEmailEndpoint({
      type: 'stock_pin',
      to: managerEmail,
      ...(customFrom ? { from: customFrom } : {}),
      payload: params,
    });

    if (!res.ok) {
      return {
        sent: false,
        error: res.error || 'Falha ao enviar o PIN por e-mail.',
      };
    }

    return {
      sent: true,
      maskedTarget: maskEmail(managerEmail),
      fallback: res.fallback,
    };
  } catch (err: any) {
    return {
      sent: false,
      error: err?.message || 'Erro inesperado ao enviar PIN por e-mail.',
    };
  }
}

/**
 * Envia um e-mail de teste via Resend a partir da tela de Configurações
 */
export async function sendTestResendEmail(toEmail: string, customFrom?: string): Promise<{ ok: boolean; fallback?: boolean; error?: string }> {
  const cleanTo = toEmail.trim();
  if (!cleanTo || !cleanTo.includes('@')) {
    return { ok: false, error: 'Informe um e-mail válido para teste.' };
  }
  return callSendEmailEndpoint({
    type: 'test_email',
    to: cleanTo,
    ...(customFrom?.trim() ? { from: customFrom.trim() } : {}),
  });
}
