import { supabase } from '../../lib/supabase';
import { localDb, LocalSyncStatus } from './localDb';
import { sanitizeProductPayload } from '../../utils/productMatcher';

type SyncListener = (status: LocalSyncStatus) => void;

const BRIDGE_CHANNEL = 'fishhouse_pc_sync_bridge';

function buildMinimalProductPayload(sanitized: Record<string, any>): Record<string, any> {
  return {
    ...(sanitized.id ? { id: sanitized.id } : {}),
    name: sanitized.name,
    category: sanitized.category || '🐟 Peixes',
    unit: sanitized.unit || 'kg',
    price: Number(sanitized.price) || 0,
    stock: Number(sanitized.stock) || 0,
    barcode: sanitized.barcode || null,
    custo_medio: sanitized.custo_medio ?? 0,
    is_available: sanitized.is_available !== false,
    is_deleted: sanitized.is_deleted === true
  };
}

function isNetworkError(err: any): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('connection') ||
    msg.includes('offline')
  );
}

class SyncEngine {
  private isSyncing = false;
  private timer: any = null;
  private listeners: Set<SyncListener> = new Set();
  private lastError: string | null = null;
  private bridgeChannel: any = null;

  public subscribe(fn: SyncListener): () => void {
    this.listeners.add(fn);
    this.notify();
    return () => this.listeners.delete(fn);
  }

  private notify() {
    const status: LocalSyncStatus = {
      last_synced_at: localDb.getLastSyncTimestamp(),
      is_syncing: this.isSyncing,
      pending_count: localDb.getSyncQueue().length,
      error: this.lastError
    };
    this.listeners.forEach(fn => {
      try {
        fn(status);
      } catch (e) {
        console.error(e);
      }
    });
  }

  private async getDefaultLojaId(): Promise<string | null> {
    try {
      const { data: loja } = await supabase
        .from('locais_estoque')
        .select('id')
        .eq('tipo', 'loja')
        .eq('ativo', true)
        .limit(1)
        .maybeSingle();
      return loja?.id || null;
    } catch {
      return null;
    }
  }

  private async upsertProductResilient(rawProduct: Record<string, any>): Promise<boolean> {
    const sanitized = sanitizeProductPayload(rawProduct, { includeId: true });
    if (!sanitized.id || !sanitized.name) return false;
    // Proteção: não sobrescrever fotos já salvas no Supabase quando o cache local removeu base64 pesado
    if (!sanitized.image_url) {
      delete sanitized.image_url;
    }

    const { error } = await supabase
      .from('products')
      .upsert(sanitized, { onConflict: 'id' });

    if (!error) return true;

    console.warn(`[SyncEngine] Upsert completo falhou para "${sanitized.name}" (${error.message}). Tentando payload mínimo...`);
    const minimal = buildMinimalProductPayload(sanitized);
    const { error: minErr } = await supabase
      .from('products')
      .upsert(minimal, { onConflict: 'id' });

    if (minErr) {
      throw minErr;
    }
    return true;
  }

  /**
   * Baixa o catálogo inicial da nuvem SOMENTE na primeira instalação
   * (quando o banco local está vazio) ou quando force = true.
   */
  public async downloadInitialCatalog(force = false): Promise<{ success: boolean; count: number; error?: string }> {
    const existingProducts = localDb.getProducts();
    if (existingProducts.length > 0 && !force) {
      return { success: true, count: existingProducts.length };
    }

    try {
      this.isSyncing = true;
      this.notify();

      console.log('[SyncEngine] Baixando catálogo inicial da nuvem (primeira instalação)...');

      const PAGE_SIZE = 1000;
      let from = 0;
      const prods: any[] = [];
      while (true) {
        const { data: chunk, error: prodErr } = await supabase
          .from('products')
          .select('*')
          .order('name')
          .range(from, from + PAGE_SIZE - 1);
        if (prodErr) throw prodErr;
        if (!chunk || chunk.length === 0) break;
        prods.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      const activeOnly = prods.filter((p: any) => p.is_deleted !== true);
      localDb.setProducts(activeOnly);

      const { data: taras } = await supabase.from('taras_balanca').select('*').order('ordem');
      if (taras) localDb.setTaras(taras);

      const { data: pms } = await supabase.from('formas_pagamento').select('*').order('nome');
      if (pms) localDb.setPaymentMethods(pms);

      const { data: custs } = await supabase
        .from('customers')
        .select('id, name, telefone, cnpj_cpf, email')
        .order('name');
      if (custs) localDb.setCustomers(custs);

      const now = new Date().toISOString();
      localDb.setLastSyncTimestamp(now);
      this.lastError = null;

      console.log(`[SyncEngine] Download inicial concluído! ${activeOnly.length} produtos gravados localmente.`);
      return { success: true, count: activeOnly.length };
    } catch (e: any) {
      console.error('[SyncEngine] Erro no download inicial:', e);
      this.lastError = e.message || 'Erro ao sincronizar com a nuvem';
      return { success: false, count: 0, error: this.lastError };
    } finally {
      this.isSyncing = false;
      this.notify();
    }
  }

  /**
   * Envia a fila local pendente para o Supabase (PUSH-ONLY: Local -> Nuvem).
   * Nunca sobrescreve o banco local com dados da nuvem.
   */
  public async syncAll(): Promise<{ success: boolean; syncedCount: number; error?: string }> {
    if (this.isSyncing) return { success: false, syncedCount: 0 };

    try {
      this.isSyncing = true;
      this.notify();

      const queue = localDb.getSyncQueue();
      const syncedIds: string[] = [];
      const defaultLojaId = await this.getDefaultLojaId();

      for (const item of queue) {
        try {
          if (item.type === 'stock_movement') {
            const { product_id, stock, location_id, type, quantity, reason, change } = item.payload || {};
            const targetProductId = product_id || item.payload?.id;
            const targetStock = stock !== undefined ? stock : item.payload?.stock;

            if (targetProductId && targetStock !== undefined) {
              const { error: prodErr } = await supabase
                .from('products')
                .update({ stock: targetStock })
                .eq('id', targetProductId);
              if (prodErr) throw prodErr;

              const targetLocId = location_id || defaultLojaId;
              if (targetLocId) {
                await supabase.from('saldos_estoque').upsert(
                  {
                    produto_id: targetProductId,
                    local_estoque_id: targetLocId,
                    saldo_atual: targetStock,
                    saldo_reservado: 0
                  },
                  { onConflict: 'produto_id,local_estoque_id' }
                );
              }

              if (quantity || change) {
                const { data: { user } } = await supabase.auth.getUser();
                await supabase.from('movimentacoes_estoque').insert({
                  produto_id: targetProductId,
                  origem_local_id: change && change < 0 ? targetLocId : null,
                  destino_local_id: change && change > 0 ? targetLocId : null,
                  tipo_movimentacao: type || 'ajuste_manual',
                  quantidade: quantity || Math.abs(change || 0),
                  motivo: reason || 'Ajuste de estoque sincronizado da fila offline',
                  usuario_id: user?.id,
                  referencia_tipo: 'ajuste_offline'
                });
              }
            }
            syncedIds.push(item.id);
          } else if (item.type === 'product_delete') {
            const targetId = item.payload?.id || item.payload?.product_id;
            if (targetId) {
              const { error: delErr } = await supabase
                .from('products')
                .update({ is_deleted: true, is_available: false })
                .eq('id', targetId);
              if (delErr) throw delErr;
            }
            syncedIds.push(item.id);
          } else if (item.type === 'product_update' || item.payload?.name || item.payload?.price !== undefined) {
            const rawProduct = item.payload?.data || item.payload;
            if (rawProduct && rawProduct.id) {
              const { action, is_stock_adjustment, ...cleanRaw } = rawProduct;
              await this.upsertProductResilient(cleanRaw);

              if (defaultLojaId && cleanRaw.stock !== undefined && cleanRaw.stock !== null) {
                await supabase.from('saldos_estoque').upsert(
                  {
                    produto_id: cleanRaw.id,
                    local_estoque_id: defaultLojaId,
                    saldo_atual: Number(cleanRaw.stock) || 0,
                    saldo_reservado: 0
                  },
                  { onConflict: 'produto_id,local_estoque_id' }
                );
              }
            }
            syncedIds.push(item.id);
          } else if (item.type === 'sale') {
            const { order, items } = item.payload || {};
            if (order && order.id) {
              const { data: existingVenda } = await supabase
                .from('vendas')
                .select('id')
                .eq('id', order.id)
                .maybeSingle();

              if (!existingVenda && items && items.length > 0) {
                const dbItens = items.map((it: any) => ({
                  produto_id: it.product_id,
                  quantity: it.quantity,
                  price_unit: it.price_unit,
                  subtotal: it.subtotal,
                  local_saida_id: it.local_saida_id || defaultLojaId || order.empresa_id || null
                }));

                await supabase.rpc('registrar_venda_pdv', {
                  p_caixa_id: order.caixa_id,
                  p_empresa_id: order.empresa_id,
                  p_cliente_id: order.cliente_id || null,
                  p_valor_total: order.subtotal || order.total_amount,
                  p_desconto: order.desconto || 0,
                  p_acrescimo: order.acrescimo || 0,
                  p_valor_final: order.total_amount,
                  p_itens: dbItens,
                  p_pagamentos: [],
                  p_observacoes: 'Venda sincronizada da fila offline'
                });
              }
            }
            syncedIds.push(item.id);
          } else {
            syncedIds.push(item.id);
          }
        } catch (itemErr: any) {
          console.error('[SyncEngine] Falha ao sincronizar item:', item, itemErr);
          if (isNetworkError(itemErr)) {
            this.lastError = itemErr?.message || 'Sem conexão com a nuvem';
          } else {
            // Erro sintático/schema não deve travar toda a fila para sempre
            this.lastError = itemErr?.message || 'Item ignorado por erro de validação';
            syncedIds.push(item.id);
          }
        }
      }

      if (syncedIds.length > 0) {
        localDb.removeFromSyncQueue(syncedIds);
      }

      const now = new Date().toISOString();
      localDb.setLastSyncTimestamp(now);
      if (queue.length === syncedIds.length) {
        this.lastError = null;
      }

      return { success: true, syncedCount: syncedIds.length };
    } catch (e: any) {
      console.error('[SyncEngine] Erro na sincronização (Local -> Nuvem):', e);
      this.lastError = e.message || 'Erro ao enviar backup para nuvem';
      return { success: false, syncedCount: 0, error: this.lastError };
    } finally {
      this.isSyncing = false;
      this.notify();
    }
  }

  /**
   * Faz backup completo do catálogo local (PC Desktop) para o Supabase.
   * 1) Descarrega fila pendente via syncAll()
   * 2) Envia todos os produtos locais em lotes de 50 (com fallback individual)
   */
  public async pushFullCatalogBackupToCloud(): Promise<{
    success: boolean;
    count: number;
    failedCount: number;
    error?: string;
  }> {
    if (this.isSyncing) {
      return { success: false, count: 0, failedCount: 0, error: 'Sincronização já em andamento.' };
    }

    // 1. Primeiro envia qualquer item pendente da fila
    await this.syncAll();

    try {
      this.isSyncing = true;
      this.notify();

      const localProducts = localDb.getProducts().filter((p: any) => p && p.id && p.name);
      if (localProducts.length === 0) {
        const now = new Date().toISOString();
        localDb.setLastSyncTimestamp(now);
        this.lastError = null;
        return { success: true, count: 0, failedCount: 0 };
      }

      let pushedCount = 0;
      let failedCount = 0;
      const CHUNK_SIZE = 50;

      for (let i = 0; i < localProducts.length; i += CHUNK_SIZE) {
        const slice = localProducts.slice(i, i + CHUNK_SIZE);
        const sanitizedBatch = slice.map(p => {
          const s = sanitizeProductPayload(p, { includeId: true });
          // Proteção: não apagar foto base64 existente no Supabase
          if (!s.image_url) {
            delete s.image_url;
          }
          return s;
        });

        const { error: batchErr } = await supabase
          .from('products')
          .upsert(sanitizedBatch, { onConflict: 'id' });

        if (!batchErr) {
          pushedCount += sanitizedBatch.length;
        } else {
          console.warn(`[SyncEngine] Lote ${i}-${i + slice.length} falhou (${batchErr.message}), tentando item a item...`);
          for (const rawItem of slice) {
            try {
              await this.upsertProductResilient(rawItem);
              pushedCount++;
            } catch (singleErr) {
              console.error('[SyncEngine] Falha ao fazer backup do produto:', rawItem.name, singleErr);
              failedCount++;
            }
          }
        }
      }

      // 3. Espelha o estoque local em saldos_estoque (local Loja) para evitar divergência com o módulo Estoque
      try {
        const defaultLojaId = await this.getDefaultLojaId();
        if (defaultLojaId) {
          for (let i = 0; i < localProducts.length; i += CHUNK_SIZE) {
            const slice = localProducts.slice(i, i + CHUNK_SIZE);
            const saldoBatch = slice.map(p => ({
              produto_id: p.id,
              local_estoque_id: defaultLojaId,
              saldo_atual: Number(p.stock) || 0,
              saldo_reservado: 0
            }));
            const { error: saldoErr } = await supabase
              .from('saldos_estoque')
              .upsert(saldoBatch, { onConflict: 'produto_id,local_estoque_id' });
            if (saldoErr) {
              console.warn(`[SyncEngine] Aviso ao espelhar saldos_estoque (lote ${i}-${i + slice.length}):`, saldoErr.message);
            }
          }
        }
      } catch (saldoSyncErr) {
        console.warn('[SyncEngine] Aviso ao espelhar saldos_estoque no backup:', saldoSyncErr);
      }

      const now = new Date().toISOString();
      localDb.setLastSyncTimestamp(now);
      this.lastError = failedCount > 0 ? `${failedCount} produto(s) não sincronizaram.` : null;

      return {
        success: failedCount === 0 || pushedCount > 0,
        count: pushedCount,
        failedCount,
        error: this.lastError || undefined
      };
    } catch (e: any) {
      console.error('[SyncEngine] Erro no backup completo para nuvem:', e);
      this.lastError = e.message || 'Falha no backup para o Supabase';
      return { success: false, count: 0, failedCount: 0, error: this.lastError };
    } finally {
      this.isSyncing = false;
      this.notify();
    }
  }

  /**
   * Listener Realtime no Desktop: responde a pedidos "Puxar Backup do PC" feitos pela versão Web.
   */
  public startRemoteSyncListener(): () => void {
    if (this.bridgeChannel) {
      return () => this.stopRemoteSyncListener();
    }

    try {
      const channel = supabase.channel(BRIDGE_CHANNEL, {
        config: { broadcast: { self: false } }
      });

      channel.on('broadcast', { event: 'request_pc_backup' }, async (msg: any) => {
        const requestId = msg?.payload?.requestId || `req_${Date.now()}`;
        console.log('[SyncEngine] Pedido remoto de backup recebido da Web:', requestId);

        const res = await this.pushFullCatalogBackupToCloud();

        await channel.send({
          type: 'broadcast',
          event: 'pc_backup_done',
          payload: {
            requestId,
            success: res.success,
            count: res.count,
            failedCount: res.failedCount,
            syncedAt: new Date().toISOString(),
            error: res.error || null
          }
        });
      });

      channel.subscribe(status => {
        if (status === 'SUBSCRIBED') {
          console.log('[SyncEngine] Ponte Realtime ativa (escutando pedidos da Web).');
        }
      });

      this.bridgeChannel = channel;
    } catch (e) {
      console.warn('[SyncEngine] Não foi possível iniciar ponte Realtime:', e);
    }

    return () => this.stopRemoteSyncListener();
  }

  public stopRemoteSyncListener() {
    if (this.bridgeChannel) {
      try {
        supabase.removeChannel(this.bridgeChannel);
      } catch { }
      this.bridgeChannel = null;
    }
  }

  /**
   * Acionado pela versão Web: solicita ao Desktop aberto que envie seu backup mais recente ao Supabase.
   */
  public requestPcBackupFromWeb(timeoutMs = 15000): Promise<{
    success: boolean;
    count?: number;
    failedCount?: number;
    syncedAt?: string;
    error?: string;
  }> {
    return new Promise(resolve => {
      const requestId = `web_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      let settled = false;
      let timer: any = null;

      const channel = supabase.channel(`${BRIDGE_CHANNEL}`, {
        config: { broadcast: { self: false } }
      });

      const finish = (result: {
        success: boolean;
        count?: number;
        failedCount?: number;
        syncedAt?: string;
        error?: string;
      }) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try {
          supabase.removeChannel(channel);
        } catch { }
        resolve(result);
      };

      timer = setTimeout(() => {
        finish({
          success: false,
          error: 'O aplicativo Desktop do caixa não respondeu. Verifique se o PC da loja está ligado com o Fish House Desktop aberto e conectado à internet.'
        });
      }, timeoutMs);

      channel.on('broadcast', { event: 'pc_backup_done' }, (msg: any) => {
        const payload = msg?.payload;
        if (payload?.requestId === requestId) {
          finish({
            success: !!payload.success,
            count: payload.count,
            failedCount: payload.failedCount,
            syncedAt: payload.syncedAt,
            error: payload.error || undefined
          });
        }
      });

      channel.subscribe(async status => {
        if (status === 'SUBSCRIBED') {
          await channel.send({
            type: 'broadcast',
            event: 'request_pc_backup',
            payload: { requestId, requestedAt: new Date().toISOString() }
          });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          finish({
            success: false,
            error: 'Falha ao conectar no canal de sincronização em tempo real.'
          });
        }
      });
    });
  }

  /**
   * Inicia backup automático periódico (Local -> Nuvem) a cada 30 min por padrão.
   */
  public startBackgroundSync(intervalMs = 1800000) {
    if (this.timer) clearInterval(this.timer);

    // Migração única v1.6.10: recupera produtos que não couberam nos 5MB do localStorage antes da compactação
    const quotaFixKey = 'fishhouse_quota_fix_v1610';
    let needsQuotaRecovery = false;
    try {
      needsQuotaRecovery = !localStorage.getItem(quotaFixKey);
    } catch {}

    if (needsQuotaRecovery && navigator.onLine) {
      this.syncAll()
        .then(() => this.downloadInitialCatalog(true))
        .then(res => {
          if (res.success) {
            try {
              localStorage.setItem(quotaFixKey, '1');
            } catch {}
          }
        })
        .catch(() => {});
    } else {
      // Somente baixa na primeira instalação (banco local vazio)
      this.downloadInitialCatalog(false);
    }

    this.timer = setInterval(() => {
      if (navigator.onLine) {
        this.syncAll();
      }
    }, intervalMs);

    console.log(`[SyncEngine] Backup automático (Local -> Nuvem) programado a cada ${intervalMs / (1000 * 60)} minutos`);
  }

  public stopBackgroundSync() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const syncEngine = new SyncEngine();
