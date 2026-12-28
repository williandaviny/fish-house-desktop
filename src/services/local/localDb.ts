import { supabase } from '../../lib/supabase';

export interface LocalSyncItem {
  id: string;
  type: 'sale' | 'product_update' | 'product_delete' | 'caixa_open' | 'caixa_close' | 'stock_movement';
  payload: any;
  created_at: string;
}

export interface LocalSyncStatus {
  last_synced_at: string | null;
  is_syncing: boolean;
  pending_count: number;
  error: string | null;
}

const STORAGE_KEYS = {
  PRODUCTS: 'fishhouse_local_products',
  CATEGORIES: 'fishhouse_local_categories',
  CUSTOMERS: 'fishhouse_local_customers',
  TARAS: 'fishhouse_local_taras',
  PAYMENT_METHODS: 'fishhouse_local_payment_methods',
  CAIXA_CURRENT: 'fishhouse_local_caixa_current',
  MOVIMENTACOES_CAIXA: 'fishhouse_local_movimentacoes_caixa',
  ORDERS: 'fishhouse_local_orders',
  SYNC_QUEUE: 'fishhouse_local_sync_queue',
  LAST_SYNC: 'fishhouse_local_last_sync_timestamp'
};

function getItem<T>(key: string, fallback: T): T {
  try {
    const data = localStorage.getItem(key);
    return data ? JSON.parse(data) : fallback;
  } catch (e) {
    console.error(`[LocalDB] Erro ao ler ${key}:`, e);
    return fallback;
  }
}

function stripHeavyBase64FromProduct(product: any): any {
  if (!product || typeof product !== 'object') return product;
  const img = product.image_url;
  if (typeof img === 'string' && img.startsWith('data:') && img.length > 2048) {
    const { image_url, ...rest } = product;
    return rest;
  }
  return product;
}

let memoryProductsCache: any[] | null = null;

function setItem<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.error(`[LocalDB] Erro ao salvar ${key} (possível limite de 5MB do localStorage):`, e);
    return false;
  }
}

function emitProductsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fishhouse:products-updated'));
  }
}

export const localDb = {
  // --- PRODUTOS ---
  getProducts(): any[] {
    if (memoryProductsCache && memoryProductsCache.length > 0) {
      return memoryProductsCache;
    }
    const stored = getItem<any[]>(STORAGE_KEYS.PRODUCTS, []);
    // Se havia base64 pesado salvo anteriormente, compacta na leitura para liberar espaço
    const hasHeavy = stored.some(p => typeof p?.image_url === 'string' && p.image_url.startsWith('data:') && p.image_url.length > 2048);
    if (hasHeavy) {
      const compact = stored.map(stripHeavyBase64FromProduct);
      memoryProductsCache = compact;
      setItem(STORAGE_KEYS.PRODUCTS, compact);
      return compact;
    }
    memoryProductsCache = stored;
    return stored;
  },

  setProducts(products: any[]): void {
    // Nunca salva fotos base64 gigantes no localStorage (limite ~5MB)
    const compact = (products || []).map(stripHeavyBase64FromProduct);
    memoryProductsCache = compact;
    const saved = setItem(STORAGE_KEYS.PRODUCTS, compact);
    if (!saved) {
      // Última tentativa: remove eventuais fotos pesadas de outros caches e regrava
      try {
        setItem(STORAGE_KEYS.PRODUCTS, compact.map(({ image_url, ...rest }) => rest));
      } catch {}
    }
    emitProductsUpdated();
  },

  saveProduct(product: any, shouldEnqueue = false, action?: 'insert' | 'update'): void {
    const list = this.getProducts();
    const idx = list.findIndex(p => p.id === product.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...product };
    } else {
      list.push(product);
    }
    this.setProducts(list);
    if (shouldEnqueue) {
      this.enqueueSync({
        id: `prod_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'product_update',
        payload: { ...product, ...(action ? { action } : {}) },
        created_at: new Date().toISOString()
      });
    }
  },

  removeProduct(id: string): void {
    const list = this.getProducts().filter(p => p.id !== id);
    this.setProducts(list);
  },

  updateProduct(id: string, updates: Partial<any>, shouldEnqueue = false): void {
    const list = this.getProducts();
    const idx = list.findIndex(p => p.id === id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...updates };
      this.setProducts(list);

      if (shouldEnqueue) {
        this.enqueueSync({
          id: `stock_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          type: 'stock_movement',
          payload: {
            product_id: id,
            stock: updates.stock,
            is_stock_adjustment: true,
            ...updates
          },
          created_at: new Date().toISOString()
        });
      }
    }
  },

  decrementStock(productId: string, quantity: number): void {
    const list = this.getProducts();
    const idx = list.findIndex(p => p.id === productId);
    if (idx >= 0) {
      list[idx].stock = Math.max(0, Number((Number(list[idx].stock || 0) - quantity).toFixed(3)));
      this.setProducts(list);
    }
  },

  // --- TARAS DE BALANÇA ---
  getTaras(): any[] {
    return getItem<any[]>(STORAGE_KEYS.TARAS, []);
  },

  setTaras(taras: any[]): void {
    setItem(STORAGE_KEYS.TARAS, taras);
  },

  // --- FORMAS DE PAGAMENTO ---
  getPaymentMethods(): any[] {
    return getItem<any[]>(STORAGE_KEYS.PAYMENT_METHODS, []);
  },

  setPaymentMethods(methods: any[]): void {
    setItem(STORAGE_KEYS.PAYMENT_METHODS, methods);
  },

  // --- CLIENTES ---
  getCustomers(): any[] {
    return getItem<any[]>(STORAGE_KEYS.CUSTOMERS, []);
  },

  setCustomers(customers: any[]): void {
    setItem(STORAGE_KEYS.CUSTOMERS, customers);
  },

  saveCustomer(customer: any): void {
    const list = this.getCustomers();
    const idx = list.findIndex(c => c.id === customer.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...customer };
    } else {
      list.unshift(customer);
    }
    this.setCustomers(list);
  },

  // --- CAIXA ---
  getCurrentCaixa(): any | null {
    return getItem<any | null>(STORAGE_KEYS.CAIXA_CURRENT, null);
  },

  setCurrentCaixa(caixa: any | null): void {
    setItem(STORAGE_KEYS.CAIXA_CURRENT, caixa);
  },

  clearCurrentCaixa(): void {
    setItem(STORAGE_KEYS.CAIXA_CURRENT, null);
  },

  // --- MOVIMENTAÇÕES DE CAIXA (SUPRIMENTO & SANGRIA) ---
  getMovimentacoesCaixa(caixaId?: string): any[] {
    const list = getItem<any[]>(STORAGE_KEYS.MOVIMENTACOES_CAIXA, []);
    if (caixaId) {
      return list.filter(m => m.caixa_id === caixaId);
    }
    return list;
  },

  saveMovimentacaoCaixa(item: any): void {
    const list = this.getMovimentacoesCaixa();
    const formatted = {
      id: item.id || `mov_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      caixa_id: item.caixa_id,
      tipo: item.tipo, // 'suprimento' | 'sangria'
      valor: Number(item.valor),
      motivo: item.motivo || '',
      operador_id: item.operador_id || null,
      operador_nome: item.operador_nome || '',
      created_at: item.created_at || new Date().toISOString()
    };
    list.unshift(formatted);
    setItem(STORAGE_KEYS.MOVIMENTACOES_CAIXA, list);
  },

  // --- VENDAS & PEDIDOS ---
  getOrders(): any[] {
    return getItem<any[]>(STORAGE_KEYS.ORDERS, []);
  },

  clearOrders(): void {
    setItem(STORAGE_KEYS.ORDERS, []);
  },

  saveOrderLocally(order: any, items: any[], shouldEnqueue = true): any {
    const orders = this.getOrders();
    const orderWithItems = {
      ...order,
      order_items: items,
      created_at: order.created_at || new Date().toISOString()
    };
    orders.unshift(orderWithItems);
    setItem(STORAGE_KEYS.ORDERS, orders);

    // Abate estoque local imediatamente
    for (const item of items) {
      if (item.product_id) {
        this.decrementStock(item.product_id, item.quantity);
      }
    }

    // Adiciona na fila de sincronizacao apenas se for venda offline pendente
    if (shouldEnqueue) {
      this.enqueueSync({
        id: `sale_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'sale',
        payload: { order, items },
        created_at: new Date().toISOString()
      });
    }

    return orderWithItems;
  },

  // --- FILA DE SINCRONIZAÇÃO (SYNC QUEUE) ---
  getSyncQueue(): LocalSyncItem[] {
    return getItem<LocalSyncItem[]>(STORAGE_KEYS.SYNC_QUEUE, []);
  },

  setSyncQueue(queue: LocalSyncItem[]): void {
    setItem(STORAGE_KEYS.SYNC_QUEUE, queue);
  },

  enqueueSync(item: LocalSyncItem | any): void {
    const queue = this.getSyncQueue();
    const basePayload = item.payload || item.data || item;
    const finalPayload =
      item.action && basePayload && typeof basePayload === 'object' && !('action' in basePayload)
        ? { ...basePayload, action: item.action }
        : basePayload;
    const formattedItem: LocalSyncItem = {
      id: item.id || `sync_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      type: item.type || (item.table === 'products' ? 'product_update' : 'sale'),
      payload: finalPayload,
      created_at: item.created_at || new Date().toISOString()
    };
    queue.push(formattedItem);
    this.setSyncQueue(queue);
  },

  addToSyncQueue(item: any): void {
    this.enqueueSync(item);
  },

  clearSyncQueue(): void {
    this.setSyncQueue([]);
  },

  removeFromSyncQueue(ids: string[]): void {
    const queue = this.getSyncQueue().filter(item => !ids.includes(item.id));
    this.setSyncQueue(queue);
  },

  getLastSyncTimestamp(): string | null {
    return localStorage.getItem(STORAGE_KEYS.LAST_SYNC);
  },

  setLastSyncTimestamp(ts: string): void {
    localStorage.setItem(STORAGE_KEYS.LAST_SYNC, ts);
  }
};
