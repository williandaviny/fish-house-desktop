import React, { useState, useEffect, useRef } from 'react';
import { 
  Plus, 
  Search, 
  Edit2, 
  Trash2, 
  Package, 
  TrendingUp, 
  Eye, 
  EyeOff,
  ShoppingBag,
  RefreshCcw,
  Tag,
  DollarSign,
  AlertCircle,
  PackageCheck,
  Camera,
  Upload,
  TrendingDown,
  Copy,
  Filter,
  Zap,
  X,
  Search as SearchIcon,
  Barcode,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Star,
  Maximize2,
  Minimize2,
  GitMerge,
  Sparkles,
  AlertTriangle
} from 'lucide-react';
import { getOptimizedImageUrl } from '../utils/image';
import { supabase } from '../lib/supabase';
import { useSettings } from '../hooks/useSettings';
import { motion, AnimatePresence } from 'motion/react';
import { localDb } from '../services/local/localDb';
import { syncEngine } from '../services/local/syncEngine';
import { isDesktop } from '../utils/isDesktop';
import {
  findDuplicateProductGroups,
  sanitizeProductPayload,
  isValidBarcode,
  DuplicateGroup
} from '../utils/productMatcher';

type Product = {
  id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  image_url: string;
  is_available: boolean;
  stock: number;
  unit: string;
  package_info?: string;
  is_combo?: boolean;
  is_featured?: boolean;
  barcode?: string;
  is_illustrative?: boolean;
  codigo_interno?: string;
  tipo_produto?: string;
  custo_medio?: number;
  estoque_minimo?: number;
  tributacao?: string;
  local_saida_padrao_id?: string;
  observacoes?: string;
  price_wholesale?: number;
  wholesale_min_qty?: number;
  plu_codigo?: string;
  validade_dias?: number;
  tara_id?: string;
  is_deleted?: boolean;
  ncm?: string;
  cfop?: string;
};

/**
 * Retorna o limite mínimo de estoque configurado para o produto.
 * Se houver estoque_minimo na ficha, utiliza ele.
 * Caso contrário, aplica as regras padrão:
 * - Unidades / Pacotes: 6 unidades
 * - Pesáveis (KG): 5 kg
 */
export function getProductMinStock(p: { unit?: string; estoque_minimo?: number | null }): number {
  if (p.estoque_minimo !== undefined && p.estoque_minimo !== null && !isNaN(Number(p.estoque_minimo)) && Number(p.estoque_minimo) > 0) {
    return Number(p.estoque_minimo);
  }
  const unit = (p.unit || '').trim().toLowerCase();
  if (unit === 'kg' || unit === 'quilo' || unit === 'quilos') {
    return 5;
  }
  return 6;
}

/**
 * Determina se o produto está em estoque baixo ou zerado.
 */
export function isProductLowStock(p: { stock: number; unit?: string; estoque_minimo?: number | null }): boolean {
  const threshold = getProductMinStock(p);
  return Number(p.stock || 0) <= threshold;
}

export default function AdminProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [locations, setLocations] = useState<{ id: string; nome: string }[]>([]);
  const [taras, setTaras] = useState<{ id: string; codigo: number; peso: number; descricao: string }[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedProduct, setSelectedProduct] = useState<Partial<Product> | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<'products' | 'waitlist' | 'low_stock' | 'duplicates'>('products');
  const [selectedPrimaryMap, setSelectedPrimaryMap] = useState<Record<string, string>>({});
  const [mergingGroupId, setMergingGroupId] = useState<string | null>(null);
  const [isMergingAllExact, setIsMergingAllExact] = useState(false);
  const [dupSearch, setDupSearch] = useState('');
  const [waitlist, setWaitlist] = useState<any[]>([]);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const ITEMS_PER_PAGE = 12;
  const [isUploading, setIsUploading] = useState(false);
  const [replenishValues, setReplenishValues] = useState<Record<string, number>>({});
  const [comboItems, setComboItems] = useState<{child_product_id: string, quantity: number, product_name?: string}[]>([]);
  const [comboSearchTerm, setComboSearchTerm] = useState('');
  const [lowStockFilter, setLowStockFilter] = useState<'all' | 'zero' | 'unit' | 'kg'>('all');
  const [lowStockSearch, setLowStockSearch] = useState('');
  const [copiedListToast, setCopiedListToast] = useState(false);

  const handleCopyLowStockList = () => {
    const list = allProducts.filter(isProductLowStock);
    if (list.length === 0) {
      alert('Nenhum produto em estoque baixo no momento!');
      return;
    }

    const zeroStock = list.filter(p => Number(p.stock || 0) <= 0);
    const lowStock = list.filter(p => Number(p.stock || 0) > 0);

    const nowStr = new Date().toLocaleString('pt-BR');
    let text = `📋 *LISTA DE REPOSIÇÃO - FISH HOUSE*\r\n`;
    text += `Emissão: ${nowStr}\r\n`;
    text += `Total de itens para reposição: ${list.length}\r\n\r\n`;

    if (zeroStock.length > 0) {
      text += `🚨 *PRODUTOS ESGOTADOS (ESTOQUE ZERO):*\r\n`;
      zeroStock.forEach((p, idx) => {
        const min = getProductMinStock(p);
        text += `${idx + 1}. ${p.name.toUpperCase()} - 0 ${p.unit} (Mínimo: ${min} ${p.unit})\r\n`;
      });
      text += `\r\n`;
    }

    if (lowStock.length > 0) {
      text += `⚠️ *PRODUTOS COM ESTOQUE BAIXO:*\r\n`;
      lowStock.forEach((p, idx) => {
        const min = getProductMinStock(p);
        text += `${idx + 1}. ${p.name.toUpperCase()} - Atual: ${p.stock} ${p.unit} (Mínimo: ${min} ${p.unit})\r\n`;
      });
    }

    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedListToast(true);
      setTimeout(() => setCopiedListToast(false), 3000);
    } else {
      alert(text);
    }
  };
  const { settings } = useSettings();
  const barcodeBufferRef = useRef('');
  const lastCharTimeRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  // 1. Initial data fetch & listener for local/remote product updates
  useEffect(() => {
    fetchProducts();
    fetchLocations();
    fetchTaras();

    const onProductsUpdated = () => {
      fetchProducts();
    };
    window.addEventListener('fishhouse:products-updated', onProductsUpdated);
    return () => window.removeEventListener('fishhouse:products-updated', onProductsUpdated);
  }, []);

  // 2. Barcode scanner listener (isolated with refs, never causes re-fetch loops)
  useEffect(() => {
    const handleGlobalScan = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (isInput) return; // Don't intercept if user is typing in inputs
      
      const currentTime = Date.now();
      
      if (currentTime - lastCharTimeRef.current > 100) {
        barcodeBufferRef.current = e.key.length === 1 ? e.key : '';
      } else {
        if (e.key === 'Enter') {
          if (barcodeBufferRef.current.length > 3) {
            const code = barcodeBufferRef.current;
            if (isModalOpen) {
              setSelectedProduct(prev => prev ? { ...prev, barcode: code } : null);
            } else {
              setSearchTerm(code);
              const matchedProduct = allProducts.find(p => p.barcode === code);
              if (matchedProduct) {
                setSelectedProduct(matchedProduct);
                if (matchedProduct.is_combo) fetchComboItems(matchedProduct.id);
                setIsModalOpen(true);
              }
            }
          }
          barcodeBufferRef.current = '';
        } else if (e.key.length === 1) {
          barcodeBufferRef.current += e.key;
        }
      }
      lastCharTimeRef.current = currentTime;
    };

    window.addEventListener('keydown', handleGlobalScan);
    return () => window.removeEventListener('keydown', handleGlobalScan);
  }, [isModalOpen, allProducts]);


  const fetchProducts = async () => {
    setLoading(true);
    try {
      if (isDesktop) {
        // Desktop Local-First: banco local é a fonte principal.
        // Só baixa do Supabase na primeira instalação (quando o banco local está vazio).
        const local = localDb.getProducts().filter((p: any) => p.is_deleted !== true);
        if (local.length > 0) {
          setAllProducts(local);
          return;
        }
        const res = await syncEngine.downloadInitialCatalog(false);
        if (res.success) {
          const fresh = localDb.getProducts().filter((p: any) => p.is_deleted !== true);
          setAllProducts(fresh);
        }
        return;
      }

      // Versão Web: consulta sempre o Supabase (sem gravar no localDb para evitar loop de eventos)
      const { data: freshProds, error } = await supabase
        .from('products')
        .select('*')
        .order('name');

      if (!error && freshProds) {
        const activeOnly = freshProds.filter((p: any) => p.is_deleted !== true);
        setAllProducts(activeOnly);
      }
    } catch (e) {
      console.warn('[AdminProducts] Falha ao carregar produtos:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const normalize = (str: string) => 
      str ? str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() : '';

    const cleanSearch = normalize(debouncedSearch);
    
    const filtered = allProducts.filter(p => {
      const matchesSearch = !cleanSearch || 
        normalize(p.name).includes(cleanSearch) || 
        (p.barcode && p.barcode.includes(cleanSearch)) ||
        (p.plu_codigo && p.plu_codigo.includes(cleanSearch));
      
      const matchesCategory = selectedCategory === 'all' || p.category === selectedCategory;
      
      return matchesSearch && matchesCategory;
    });

    setTotalCount(filtered.length);

    const from = (currentPage - 1) * ITEMS_PER_PAGE;
    const to = from + ITEMS_PER_PAGE;
    setProducts(filtered.slice(from, to));
  }, [allProducts, debouncedSearch, selectedCategory, currentPage]);

  const fetchLocations = async () => {
    const { data } = await supabase
      .from('locais_estoque')
      .select('id, nome')
      .eq('ativo', true)
      .order('nome');
    if (data) setLocations(data);
  };

  const fetchTaras = async () => {
    const { data } = await supabase
      .from('taras_balanca')
      .select('id, codigo, descricao, peso')
      .order('codigo');
    if (data) setTaras(data);
  };

  const fetchComboItems = async (productId: string) => {
    const { data, error } = await supabase
      .from('product_combo_items')
      .select('*, products:child_product_id(name)')
      .eq('parent_product_id', productId);
    
    if (!error && data) {
      setComboItems(data.map(item => ({
        child_product_id: item.child_product_id,
        quantity: item.quantity,
        product_name: (item.products as any)?.name
      })));
    }
  };

  const fetchWaitlist = async () => {
    setWaitlistLoading(true);
    const { data, error } = await supabase
      .from('product_waitlist')
      .select('id, product_id, customer_name, customer_whatsapp, created_at, products(name)')
      .order('created_at', { ascending: false })
      .limit(50);
    
    if (!error) setWaitlist(data || []);
    setWaitlistLoading(false);
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    if (activeTab === 'waitlist') fetchWaitlist();
  }, [activeTab]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedProduct) return;

    setIsUploading(true);
    try {
      const img = new Image();
      img.src = URL.createObjectURL(file);
      await new Promise(resolve => img.onload = resolve);

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context failed');

      const MAX_SIZE = 800;
      let width = img.width;
      let height = img.height;
      if (width > height) {
        if (width > MAX_SIZE) {
          height *= MAX_SIZE / width;
          width = MAX_SIZE;
        }
      } else {
        if (height > MAX_SIZE) {
          width *= MAX_SIZE / height;
          height = MAX_SIZE;
        }
      }

      canvas.width = width;
      canvas.height = height;
      ctx.drawImage(img, 0, 0, width, height);

      const blob = await new Promise<Blob | null>(resolve => 
        canvas.toBlob(resolve, 'image/webp', 0.8)
      );
      if (!blob) throw new Error('Blob conversion failed');

      // Bloqueia se a imagem comprimida passar de 1MB
      if (blob.size > 1024 * 1024) {
        throw new Error('A imagem comprimida ainda excede 1MB. Por favor, utilize uma imagem de menor resolução.');
      }

      let safeName = 'produto';
      if (selectedProduct.name) {
        safeName = selectedProduct.name
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "");
      }
      
      const fileName = `${safeName}-${Date.now()}.webp`;
      
      let publicUrl = '';
      const blobBase64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(blob);
      });

      // 1. Upload server-side direto ao Cloudflare R2 via /api/upload-r2 (sem erro de CORS!)
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          const uploadEndpoint = isDesktop
            ? 'https://peixariafishhouse.com.br/api/upload-r2'
            : '/api/upload-r2';

          const r2Resp = await fetch(uploadEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session.access_token}`
            },
            body: JSON.stringify({
              filename: fileName,
              contentType: blob.type || 'image/webp',
              base64: blobBase64
            })
          });

          if (r2Resp.ok) {
            const r2Json = await r2Resp.json();
            if (r2Json?.success && r2Json.publicUrl) {
              publicUrl = r2Json.publicUrl;
            }
          } else {
            console.warn('[Upload R2] Falhou HTTP', r2Resp.status, await r2Resp.text().catch(() => ''));
          }
        }
      } catch (serverR2Err) {
        console.warn('[Upload R2] Endpoint /api/upload-r2 indisponível, tentando fallback:', serverR2Err);
      }

      // 2. Fallback 1: Edge Function r2-presign (caso venha a ser publicada no Supabase)
      if (!publicUrl) {
        try {
          const { data: presignData, error: presignError } = await supabase.functions.invoke('r2-presign', {
            body: {
              filename: fileName,
              contentType: blob.type || 'image/webp'
            }
          });

          if (!presignError && presignData?.success && presignData.uploadUrl) {
            const uploadResponse = await fetch(presignData.uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': blob.type || 'image/webp' },
              body: blob
            });

            if (uploadResponse.ok) {
              publicUrl = presignData.publicUrl;
            }
          }
        } catch (r2Err) {
          console.warn('R2 Presign indisponível, aplicando fallback de upload:', r2Err);
        }
      }

      // 3. Fallback 2: Upload para Supabase Storage se o R2 falhou
      if (!publicUrl) {
        try {
          const { data: storageData, error: storageErr } = await supabase.storage
            .from('products')
            .upload(fileName, blob, { contentType: 'image/webp', upsert: true });

          if (!storageErr && storageData) {
            const { data: publicData } = supabase.storage.from('products').getPublicUrl(storageData.path);
            publicUrl = publicData.publicUrl;
          }
        } catch (storageException) {
          console.warn('Supabase Storage exception:', storageException);
        }
      }

      // 4. Último fallback: Data URL (evitar sempre que possível — avisa o usuário)
      if (!publicUrl) {
        publicUrl = blobBase64;
        console.warn('[Upload] Todos os uploads externos falharam; usando fallback base64.');
        alert(
          '⚠️ Aviso: não foi possível enviar a foto para o servidor de imagens (R2). A foto será salva temporariamente junto ao cadastro, mas recomendamos verificar a configuração do R2 no servidor.'
        );
      }

      setSelectedProduct(prev => prev ? { ...prev, image_url: publicUrl } : null);

      // Se for um produto existente, salva a URL da foto no banco de dados imediatamente
      if (selectedProduct.id) {
        const { error: dbErr } = await supabase
          .from('products')
          .update({ image_url: publicUrl })
          .eq('id', selectedProduct.id);
        if (dbErr) {
          console.error('Erro ao atualizar foto no banco:', dbErr);
          alert('A foto foi enviada, mas ocorreu um aviso ao vincular ao produto: ' + dbErr.message);
        } else {
          fetchProducts();
        }
      }
      
      setIsUploading(false);
    } catch (error: any) {
      console.error('Erro no upload:', error);
      alert('Erro ao processar imagem: ' + error.message);
      setIsUploading(false);
    }
  };

  const handleDuplicate = async (product: Product) => {
    const newId = crypto.randomUUID();
    const duplicatedSanitized = sanitizeProductPayload(
      { ...product, name: `${product.name} (Cópia)`, barcode: null },
      { includeId: false }
    );
    const fullCopy = { ...duplicatedSanitized, id: newId } as Product;

    setLoading(true);
    try {
      if (isDesktop) {
        localDb.saveProduct(fullCopy, false);
        setAllProducts(prev =>
          [...prev, fullCopy].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        );
        const { error } = await supabase.from('products').upsert(fullCopy, { onConflict: 'id' });
        if (error) {
          localDb.enqueueSync({ type: 'product_update', payload: { ...fullCopy, action: 'insert' } });
        }
      } else {
        const { data, error } = await supabase
          .from('products')
          .insert([fullCopy])
          .select()
          .single();
        if (error) {
          alert('Erro ao duplicar: ' + error.message);
        } else if (data) {
          setAllProducts(prev =>
            [...prev, data as Product].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
          );
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleQuickReplenish = async (id: string, currentStock: number) => {
    const amount = replenishValues[id];
    if (!amount || amount <= 0) return;

    // Busca o produto no estado mais recente para calcular o novo estoque com segurança
    const currentProd = allProducts.find(p => p.id === id);
    const baseStock = currentProd ? Number(currentProd.stock || 0) : Number(currentStock || 0);
    const newStock = Number((baseStock + amount).toFixed(3));

    // Atualização otimista imediata na UI e banco local
    setAllProducts(prev => prev.map(p => p.id === id ? { ...p, stock: newStock } : p));
    localDb.updateProduct(id, { stock: newStock });

    setReplenishValues(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });

    try {
      const { error } = await supabase
        .from('products')
        .update({ stock: newStock })
        .eq('id', id);

      if (error) throw error;

      // Sincroniza também na tabela saldos_estoque (local loja)
      const { data: loja } = await supabase
        .from('locais_estoque')
        .select('id')
        .eq('tipo', 'loja')
        .eq('ativo', true)
        .limit(1)
        .maybeSingle();

      if (loja) {
        await supabase
          .from('saldos_estoque')
          .upsert({
            produto_id: id,
            local_estoque_id: loja.id,
            saldo_atual: newStock,
            saldo_reservado: 0
          }, { onConflict: 'produto_id,local_estoque_id' });
      }

      // Registra movimentação no histórico
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from('movimentacoes_estoque').insert({
        produto_id: id,
        origem_local_id: null,
        destino_local_id: loja?.id || null,
        tipo_movimentacao: 'ajuste_manual',
        quantidade: amount,
        motivo: `Reposição rápida de estoque (+${amount})`,
        usuario_id: user?.id,
        referencia_tipo: 'reposicao_rapida'
      });
    } catch (error: any) {
      console.warn('[AdminProducts] Falha na rede ao atualizar estoque no Supabase, enfileirando localmente:', error);
      localDb.enqueueSync({
        id: `replenish_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'stock_movement',
        payload: {
          product_id: id,
          stock: newStock,
          is_stock_adjustment: true,
          quantity: amount,
          reason: `Reposição rápida de estoque (+${amount})`
        },
        created_at: new Date().toISOString()
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;

    const cleanName = (selectedProduct.name || '').trim();
    if (!cleanName) {
      alert('Informe o nome do produto.');
      return;
    }
    if (!selectedProduct.category || !selectedProduct.category.trim()) {
      alert('Selecione uma categoria para o produto.');
      return;
    }
    if (
      selectedProduct.price === undefined ||
      selectedProduct.price === null ||
      isNaN(Number(selectedProduct.price)) ||
      Number(selectedProduct.price) < 0
    ) {
      alert('Informe um preço de venda válido.');
      return;
    }

    setIsSubmitting(true);
    const isEditing = !!selectedProduct.id;
    let savedProductId = isEditing ? selectedProduct.id! : crypto.randomUUID();
    const sanitized = sanitizeProductPayload(
      { ...selectedProduct, name: cleanName },
      { includeId: false }
    );

    const buildMinimalPayload = () => ({
      id: savedProductId,
      name: sanitized.name,
      category: sanitized.category,
      unit: sanitized.unit,
      price: sanitized.price,
      stock: sanitized.stock,
      barcode: sanitized.barcode ?? null,
      custo_medio: sanitized.custo_medio ?? 0,
      is_available: sanitized.is_available !== false,
      is_deleted: false
    });

    const isNetErr = (err: any) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
      const m = String(err?.message || err || '').toLowerCase();
      return m.includes('fetch') || m.includes('network') || m.includes('timeout') || m.includes('connection');
    };

    try {
      const fullProductRecord = { ...sanitized, id: savedProductId } as Product;

      if (isDesktop) {
        // 1. Desktop Local-First: grava imediatamente no banco local (não some nunca!)
        localDb.saveProduct(fullProductRecord, false);
        setAllProducts(prev => {
          const exists = prev.some(p => p.id === savedProductId);
          const next = exists
            ? prev.map(p => (p.id === savedProductId ? { ...p, ...fullProductRecord } : p))
            : [...prev, fullProductRecord];
          return next.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        });

        // 2. Faz backup para o Supabase (upsert por ID)
        try {
          let { error } = await supabase
            .from('products')
            .upsert({ ...sanitized, id: savedProductId }, { onConflict: 'id' });

          if (error && !isNetErr(error)) {
            const msg = String(error.message || '').toLowerCase();
            if (msg.includes('column') || msg.includes('schema cache')) {
              const retry = await supabase
                .from('products')
                .upsert(buildMinimalPayload(), { onConflict: 'id' });
              error = retry.error;
            }
          }

          if (error) {
            if (isNetErr(error)) {
              localDb.enqueueSync({
                type: 'product_update',
                payload: { ...sanitized, id: savedProductId, action: isEditing ? 'update' : 'insert' }
              });
              alert(
                `✅ Produto "${cleanName}" salvo localmente no PDV!\n\nComo a conexão com a nuvem falhou, o backup para o Supabase foi colocado na fila automática.`
              );
            } else {
              console.error('[AdminProducts] Erro no backup Supabase:', error);
              alert(
                `⚠️ Produto "${cleanName}" salvo localmente no PDV, mas o backup na nuvem retornou erro:\n${error.message}`
              );
            }
          } else {
            // Sincroniza saldos_estoque (local loja)
            try {
              const { data: loja } = await supabase
                .from('locais_estoque')
                .select('id')
                .eq('tipo', 'loja')
                .eq('ativo', true)
                .limit(1)
                .maybeSingle();

              if (loja) {
                await supabase.from('saldos_estoque').upsert(
                  {
                    produto_id: savedProductId,
                    local_estoque_id: loja.id,
                    saldo_atual: Number(sanitized.stock) || 0,
                    saldo_reservado: 0
                  },
                  { onConflict: 'produto_id,local_estoque_id' }
                );
              }
            } catch (sSyncErr) {
              console.warn('Aviso ao sincronizar saldo por local:', sSyncErr);
            }
          }
        } catch (cloudErr: any) {
          if (isNetErr(cloudErr)) {
            localDb.enqueueSync({
              type: 'product_update',
              payload: { ...sanitized, id: savedProductId, action: isEditing ? 'update' : 'insert' }
            });
            alert(
              `✅ Produto "${cleanName}" salvo localmente no PDV!\n\nSem internet no momento — backup enfileirado para o Supabase.`
            );
          } else {
            alert(
              `⚠️ Produto "${cleanName}" salvo localmente no PDV, mas houve erro ao enviar backup:\n${cloudErr?.message || cloudErr}`
            );
          }
        }
      } else {
        // Versão Web: grava diretamente no Supabase
        let savedData: any = null;
        if (isEditing) {
          const { data, error } = await supabase
            .from('products')
            .update(sanitized)
            .eq('id', savedProductId)
            .select()
            .single();
          if (error) throw error;
          savedData = data || fullProductRecord;
        } else {
          let { data, error } = await supabase
            .from('products')
            .insert([{ ...sanitized, id: savedProductId }])
            .select()
            .single();

          if (error) {
            const msg = String(error.message || '').toLowerCase();
            if (msg.includes('column') || msg.includes('schema cache')) {
              const retry = await supabase
                .from('products')
                .insert([buildMinimalPayload()])
                .select()
                .single();
              error = retry.error;
              data = retry.data;
            }
          }

          if (error) throw error;
          savedData = data || fullProductRecord;
          if (savedData?.id) savedProductId = savedData.id;
        }

        // Sincroniza saldos_estoque (local loja)
        try {
          const { data: loja } = await supabase
            .from('locais_estoque')
            .select('id')
            .eq('tipo', 'loja')
            .eq('ativo', true)
            .limit(1)
            .maybeSingle();

          if (loja) {
            await supabase.from('saldos_estoque').upsert(
              {
                produto_id: savedProductId,
                local_estoque_id: loja.id,
                saldo_atual: Number(sanitized.stock) || 0,
                saldo_reservado: 0
              },
              { onConflict: 'produto_id,local_estoque_id' }
            );
          }
        } catch (sSyncErr) {
          console.warn('Aviso ao sincronizar saldo por local:', sSyncErr);
        }

        setAllProducts(prev => {
          const exists = prev.some(p => p.id === savedProductId);
          const next = exists
            ? prev.map(p => (p.id === savedProductId ? { ...p, ...savedData } : p))
            : [...prev, savedData];
          return next.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        });
      }

      // Itens de combo
      if (savedProductId) {
        try {
          await supabase.from('product_combo_items').delete().eq('parent_product_id', savedProductId);
          if (selectedProduct.is_combo && comboItems.length > 0) {
            const itemsToInsert = comboItems.map(item => ({
              parent_product_id: savedProductId,
              child_product_id: item.child_product_id,
              quantity: item.quantity
            }));
            await supabase.from('product_combo_items').insert(itemsToInsert);
          }
        } catch (comboErr) {
          console.warn('Aviso ao salvar itens do combo:', comboErr);
        }
      }

      setIsModalOpen(false);
      setComboItems([]);
    } catch (err: any) {
      console.error('[AdminProducts] Erro ao salvar produto:', err);
      alert(`Erro ao salvar produto "${cleanName}":\n${err?.message || 'Verifique os dados informados e tente novamente.'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleAvailability = async (id: string, current: boolean) => {
    const newStatus = !current;

    // 1. Atualização otimista imediata na UI (o olho altera instantaneamente!)
    setAllProducts(prev => prev.map(p => p.id === id ? { ...p, is_available: newStatus } : p));
    
    // 2. Atualiza no cache local
    localDb.updateProduct(id, { is_available: newStatus });

    // 3. Atualiza no Supabase
    try {
      const { error } = await supabase.from('products').update({ is_available: newStatus }).eq('id', id);
      if (error) {
        console.error('Erro ao alterar disponibilidade no banco:', error);
        // Reverte em caso de erro
        setAllProducts(prev => prev.map(p => p.id === id ? { ...p, is_available: current } : p));
        localDb.updateProduct(id, { is_available: current });
        alert('Erro ao alterar disponibilidade do produto: ' + error.message);
      }
    } catch (err: any) {
      console.error('Falha de conexão:', err);
      setAllProducts(prev => prev.map(p => p.id === id ? { ...p, is_available: current } : p));
      localDb.updateProduct(id, { is_available: current });
      alert('Falha na comunicação: ' + err.message);
    }
  };

  const handleDelete = (id: string) => {
    setDeletingProductId(id);
  };

  const confirmDelete = async () => {
    if (!deletingProductId) return;
    const targetId = deletingProductId;
    try {
      // Remove imediatamente da tela e do banco local (no Desktop)
      setAllProducts(prev => prev.filter(p => p.id !== targetId));
      if (isDesktop) {
        localDb.removeProduct(targetId);
      }
      setDeletingProductId(null);

      try {
        // 1. Tenta exclusão lógica definindo is_deleted = true e is_available = false
        let { error } = await supabase
          .from('products')
          .update({
            is_deleted: true,
            is_available: false
          })
          .eq('id', targetId);

        // 2. Se a coluna is_deleted não existir ou falhar (e não for erro de rede), tenta exclusão física
        if (error) {
          const msg = String(error.message || '').toLowerCase();
          if (navigator.onLine === false || msg.includes('fetch') || msg.includes('network')) {
            if (isDesktop) {
              localDb.enqueueSync({
                type: 'product_delete',
                payload: { id: targetId }
              });
            }
          } else {
            try {
              await supabase.from('saldos_estoque').delete().eq('produto_id', targetId);
              await supabase.from('product_combo_items').delete().eq('child_product_id', targetId);
              await supabase.from('product_combo_items').delete().eq('parent_product_id', targetId);
              await supabase.from('product_waitlist').delete().eq('product_id', targetId);
            } catch (_) {}

            const hardDeleteRes = await supabase
              .from('products')
              .delete()
              .eq('id', targetId);
            if (hardDeleteRes.error) {
              console.warn('Aviso ao excluir definitivamente na nuvem:', hardDeleteRes.error);
            }
          }
        }
      } catch (cloudErr: any) {
        if (isDesktop) {
          localDb.enqueueSync({
            type: 'product_delete',
            payload: { id: targetId }
          });
        }
      }

      alert('Produto removido com sucesso! ✨');
    } catch (err: any) {
      alert(`Erro ao excluir produto: ${err.message}`);
    }
  };

  // --- DEDUPLICAÇÃO E UNIFICAÇÃO DE PRODUTOS ---
  const duplicateGroups = React.useMemo(
    () => findDuplicateProductGroups(allProducts, 0.85),
    [allProducts]
  );

  const mergeProductGroup = async (group: DuplicateGroup<Product>, chosenPrimaryId?: string) => {
    const primaryId = chosenPrimaryId || selectedPrimaryMap[group.id] || group.suggestedPrimaryId;
    const primary = group.items.find(i => i.id === primaryId) || group.items[0];
    const duplicates = group.items.filter(i => i.id !== primary.id);
    if (duplicates.length === 0) return { success: true, mergedCount: 0 };

    const duplicateIds = duplicates.map(d => d.id);

    // 1. Soma estoques e mescla metadados ausentes no principal
    const totalStock = Number(
      group.items.reduce((acc, item) => acc + Math.max(0, Number(item.stock || 0)), 0).toFixed(3)
    );

    const pickFirst = <K extends keyof Product>(field: K, validator?: (v: any) => boolean) => {
      const pVal = primary[field];
      if (pVal !== undefined && pVal !== null && String(pVal).trim() !== '' && (!validator || validator(pVal))) {
        return pVal;
      }
      for (const dup of duplicates) {
        const dVal = dup[field];
        if (dVal !== undefined && dVal !== null && String(dVal).trim() !== '' && (!validator || validator(dVal))) {
          return dVal;
        }
      }
      return primary[field];
    };

    const bestPrice =
      Number(primary.price || 0) > 0
        ? Number(primary.price)
        : Math.max(0, ...duplicates.map(d => Number(d.price || 0)));

    const bestWholesale =
      Number(primary.price_wholesale || 0) > 0
        ? Number(primary.price_wholesale)
        : duplicates.find(d => Number(d.price_wholesale || 0) > 0)?.price_wholesale ?? null;

    const bestCusto =
      Number(primary.custo_medio || 0) > 0
        ? Number(primary.custo_medio)
        : duplicates.find(d => Number(d.custo_medio || 0) > 0)?.custo_medio ?? 0;

    const mergedRaw: Partial<Product> = {
      ...primary,
      stock: totalStock,
      price: bestPrice,
      price_wholesale: bestWholesale,
      custo_medio: bestCusto,
      image_url: pickFirst('image_url') as string,
      barcode: pickFirst('barcode', isValidBarcode) as string | undefined,
      plu_codigo: pickFirst('plu_codigo') as string | undefined,
      codigo_interno: pickFirst('codigo_interno') as string | undefined,
      description: pickFirst('description') as string,
      package_info: pickFirst('package_info') as string | undefined,
      ncm: pickFirst('ncm') as string | undefined,
      cfop: pickFirst('cfop') as string | undefined,
      tara_id: pickFirst('tara_id') as string | undefined,
      local_saida_padrao_id: pickFirst('local_saida_padrao_id') as string | undefined,
      is_available: true,
      is_deleted: false
    };

    const sanitizedPrimary = sanitizeProductPayload(mergedRaw, { includeId: true });

    // 2. Reaponta chaves estrangeiras no Supabase de forma segura (sem apagar histórico!)
    const repointPairs: Array<{ table: string; col: string }> = [
      { table: 'venda_itens', col: 'produto_id' },
      { table: 'compra_itens', col: 'produto_id' },
      { table: 'movimentacoes_estoque', col: 'produto_id' },
      { table: 'fornecedor_produto_mapeamento', col: 'produto_id' },
      { table: 'product_combo_items', col: 'child_product_id' },
      { table: 'product_combo_items', col: 'parent_product_id' },
      { table: 'product_waitlist', col: 'product_id' }
    ];

    for (const dupId of duplicateIds) {
      for (const { table, col } of repointPairs) {
        try {
          await supabase.from(table).update({ [col]: primary.id }).eq(col, dupId);
        } catch (fkErr) {
          console.warn(`[Merge] Aviso ao reapontar ${table}.${col} de ${dupId}:`, fkErr);
        }
      }
      try {
        await supabase.from('saldos_estoque').delete().eq('produto_id', dupId);
      } catch {}
    }

    // 3. Atualiza o produto principal no Supabase (e localDb no Desktop)
    try {
      const { error: upErr } = await supabase
        .from('products')
        .upsert(sanitizedPrimary, { onConflict: 'id' });
      if (upErr) {
        console.warn('[Merge] Falha ao atualizar principal no Supabase:', upErr);
        if (isDesktop) {
          localDb.enqueueSync({
            type: 'product_update',
            payload: { ...sanitizedPrimary, action: 'update' }
          });
        }
      }

      const { data: loja } = await supabase
        .from('locais_estoque')
        .select('id')
        .eq('tipo', 'loja')
        .eq('ativo', true)
        .limit(1)
        .maybeSingle();

      if (loja) {
        await supabase.from('saldos_estoque').upsert(
          {
            produto_id: primary.id,
            local_estoque_id: loja.id,
            saldo_atual: totalStock,
            saldo_reservado: 0
          },
          { onConflict: 'produto_id,local_estoque_id' }
        );
      }
    } catch (e) {
      if (isDesktop) {
        localDb.enqueueSync({
          type: 'product_update',
          payload: { ...sanitizedPrimary, action: 'update' }
        });
      }
    }

    // 4. Arquiva (soft-delete) os duplicados no Supabase e remove do localDb
    for (const dupId of duplicateIds) {
      try {
        const { error: delErr } = await supabase
          .from('products')
          .update({ is_deleted: true, is_available: false })
          .eq('id', dupId);
        if (delErr && isDesktop) {
          localDb.enqueueSync({ type: 'product_delete', payload: { id: dupId } });
        }
      } catch {
        if (isDesktop) {
          localDb.enqueueSync({ type: 'product_delete', payload: { id: dupId } });
        }
      }
      if (isDesktop) {
        localDb.removeProduct(dupId);
      }
    }

    // 5. Atualiza o principal no localDb e no estado React
    if (isDesktop) {
      localDb.saveProduct(sanitizedPrimary, false);
    }

    setAllProducts(prev =>
      prev
        .filter(p => !duplicateIds.includes(p.id))
        .map(p => (p.id === primary.id ? { ...p, ...(sanitizedPrimary as Product) } : p))
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    );

    return { success: true, mergedCount: duplicateIds.length };
  };

  const handleMergeSingleGroup = async (group: DuplicateGroup<Product>) => {
    const primaryId = selectedPrimaryMap[group.id] || group.suggestedPrimaryId;
    const primary = group.items.find(i => i.id === primaryId) || group.items[0];
    const totalStock = Number(
      group.items.reduce((acc, i) => acc + Math.max(0, Number(i.stock || 0)), 0).toFixed(3)
    );
    const ok = window.confirm(
      `Unificar ${group.items.length} produtos em "${primary.name}"?\n\n` +
        `• Estoque somado: ${totalStock} ${primary.unit}\n` +
        `• Histórico de vendas/compras será preservado no produto principal\n` +
        `• Os outros ${group.items.length - 1} registro(s) serão arquivados (não aparecem mais no PDV/Catálogo)`
    );
    if (!ok) return;

    setMergingGroupId(group.id);
    try {
      const res = await mergeProductGroup(group, primary.id);
      if (res.success) {
        alert(`✅ ${res.mergedCount + 1} registros unificados em "${primary.name}" com sucesso!`);
      }
    } catch (err: any) {
      alert('Erro ao unificar grupo: ' + (err?.message || err));
    } finally {
      setMergingGroupId(null);
    }
  };

  const handleMergeAllExact = async () => {
    const exactGroups = duplicateGroups.filter(
      g => g.reason === 'barcode' || g.reason === 'exact_name'
    );
    if (exactGroups.length === 0) {
      alert('Nenhum grupo exato (mesmo EAN ou nome normalizado idêntico) encontrado.');
      return;
    }
    const ok = window.confirm(
      `Unificar automaticamente ${exactGroups.length} grupo(s) exatos (mesmo código de barras ou nome idêntico)?\n\n` +
        `O produto mais completo de cada grupo será mantido como principal, os estoques serão somados e todo o histórico será reapontado com segurança.`
    );
    if (!ok) return;

    setIsMergingAllExact(true);
    try {
      let totalMerged = 0;
      for (const g of exactGroups) {
        const res = await mergeProductGroup(g, selectedPrimaryMap[g.id] || g.suggestedPrimaryId);
        totalMerged += res.mergedCount;
      }
      alert(`✅ Unificação concluída! ${exactGroups.length} grupo(s) resolvido(s) e ${totalMerged} registro(s) duplicado(s) arquivado(s).`);
    } catch (err: any) {
      alert('Erro durante unificação em lote: ' + (err?.message || err));
    } finally {
      setIsMergingAllExact(false);
    }
  };

  const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedCategory]);

  return (
    <div className="p-4 md:p-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-center bg-ink-900 border border-white/10 rounded-3xl p-6 gap-6 shadow-xl relative overflow-hidden">
        <div>
          <h1 className="text-3xl font-display font-bold text-white flex items-center gap-3">
            <Package className="text-gold-500" /> Gestão de Produtos
          </h1>
          <p className="text-gray-400 mt-1">Controle o estoque e preços da sua peixaria.</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('fishhouse:toggle-sidebar'));
            }}
            title="Recolher / Expandir menu lateral para dar mais espaço à tabela"
            className="hidden sm:flex items-center gap-2 px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white border border-white/10 rounded-xl font-bold text-xs transition-all cursor-pointer"
          >
            <Maximize2 className="w-4 h-4 text-gold-500" />
            <span>Expandir Tela</span>
          </button>
          <div className="hidden md:flex bg-white/5 border border-white/10 rounded-2xl p-2 items-center gap-2 group hover:bg-gold-500/10 hover:border-gold-500/30 transition-all">
            <Barcode className="w-5 h-5 text-gold-500 group-hover:scale-110 transition-transform" />
            <div className="text-left pr-4">
              <p className="text-[10px] text-gray-500 font-bold uppercase leading-none">Scanner Ativo</p>
              <p className="text-[8px] text-gray-600 font-medium">Basta ler o código para localizar</p>
            </div>
          </div>
          <button 
            onClick={() => { 
              setSelectedProduct({ is_available: true, stock: 0, unit: 'kg', is_combo: false, wholesale_min_qty: 1, ncm: '03028990', cfop: '5102' }); 
              setComboItems([]);
              setIsModalOpen(true); 
            }}
            className="bg-gold-500 text-ink-950 px-8 py-3 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-gold-500/20 hover:scale-105 transition-all"
          >
            <Plus className="w-5 h-5" /> Novo Produto
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 p-1 bg-ink-900 border border-white/10 rounded-2xl w-fit">
        <button onClick={() => setActiveTab('products')} className={`px-6 py-2 rounded-xl text-sm font-bold ${activeTab === 'products' ? 'bg-gold-500 text-ink-950' : 'text-gray-500 hover:text-white'}`}>Produtos</button>
        <button 
          onClick={() => setActiveTab('low_stock')} 
          className={`px-6 py-2 rounded-xl text-sm font-bold relative transition-all ${activeTab === 'low_stock' ? 'bg-gold-500 text-ink-950 shadow-lg shadow-gold-500/20' : 'text-gray-500 hover:text-white'}`}
        >
          Estoque Baixo
          {allProducts.filter(isProductLowStock).length > 0 && activeTab !== 'low_stock' && (
            <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[10px] min-w-4 h-4 px-1 rounded-full flex items-center justify-center animate-pulse border border-ink-950 font-black">
              {allProducts.filter(isProductLowStock).length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('duplicates')}
          className={`px-6 py-2 rounded-xl text-sm font-bold relative transition-all flex items-center gap-1.5 ${activeTab === 'duplicates' ? 'bg-amber-500 text-ink-950 shadow-lg shadow-amber-500/20' : 'text-gray-500 hover:text-white'}`}
        >
          <GitMerge className="w-4 h-4" />
          Duplicados
          {duplicateGroups.length > 0 && activeTab !== 'duplicates' && (
            <span className="absolute -top-1 -right-1 bg-amber-500 text-ink-950 text-[10px] min-w-4 h-4 px-1 rounded-full flex items-center justify-center border border-ink-950 font-black">
              {duplicateGroups.length}
            </span>
          )}
        </button>
        <button onClick={() => setActiveTab('waitlist')} className={`px-6 py-2 rounded-xl text-sm font-bold ${activeTab === 'waitlist' ? 'bg-gold-500 text-ink-950' : 'text-gray-500 hover:text-white'}`}>Espera</button>
      </div>

      {activeTab === 'products' && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-4">
             <div className="w-full md:w-80 lg:w-96 shrink-0 relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 w-5 h-5" />
                <input 
                  type="text" 
                  placeholder="Pesquisar..." 
                  value={searchTerm} 
                  onChange={e => setSearchTerm(e.target.value)} 
                  className="w-full bg-ink-900 border border-white/10 rounded-2xl pl-12 pr-4 py-4 focus:border-gold-500 outline-none text-white placeholder:text-gray-500 font-medium transition-all"
                />
             </div>
             <div className="flex-1 w-full flex gap-2 overflow-x-auto pb-2">
                <button 
                  onClick={() => setSelectedCategory('all')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${selectedCategory === 'all' ? 'bg-gold-500/10 border border-gold-500 text-gold-500' : 'bg-white/5 text-gray-500 border border-white/5 hover:bg-white/10 hover:text-white'}`}
                >
                  Todos
                </button>
                {settings?.categories.map(cat => (
                  <button 
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${selectedCategory === cat ? 'bg-gold-500/10 border border-gold-500 text-gold-500' : 'bg-white/5 text-gray-500 border border-white/5 hover:bg-white/10 hover:text-white'}`}
                  >
                    {cat}
                  </button>
                ))}
             </div>
          </div>

          <div className="flex flex-col sm:flex-row justify-between items-center bg-white/5 p-4 rounded-3xl border border-white/5 gap-4">
             <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-2">
               <span className="w-2 h-2 bg-gold-500 rounded-full animate-pulse" />
               Mostrando <span className="text-white">{products.length}</span> de <span className="text-white">{totalCount}</span> produtos
             </p>
             <div className="flex items-center gap-4">
                <button 
                 disabled={currentPage === 1}
                 onClick={() => { setCurrentPage(p => Math.max(1, p - 1)); window.scrollTo(0, 0); }}
                 className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-10 transition-all active:scale-90"
                >
                   <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black text-white uppercase tabular-nums tracking-widest">Pág {currentPage}</span>
                  <span className="text-[8px] text-gray-600 font-bold uppercase">de {totalPages || 1}</span>
                </div>
                <button 
                 disabled={currentPage >= totalPages}
                 onClick={() => { setCurrentPage(p => p + 1); window.scrollTo(0, 0); }}
                 className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-10 transition-all active:scale-90"
                >
                   <ChevronRight className="w-5 h-5" />
                </button>
             </div>
          </div>

          <div className="hidden md:block bg-ink-900 border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <table className="w-full">
              <thead>
                  <tr className="bg-white/5 text-left">
                    <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">Produto</th>
                    <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">Cat.</th>
                    <th className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase">Preço Varejo</th>
                    <th className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase">Preço Atacado</th>
                    <th
                      className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase"
                      title="Saldo disponível na Loja Fish House. Para ver Indústria/Câmara Fria, acesse Gestão de Estoque."
                    >
                      Estoque <span className="text-[10px] text-gray-500 font-medium normal-case">(Loja)</span>
                    </th>
                    <th className="px-6 py-4 text-right text-xs font-bold text-gray-400 uppercase">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {products.map(p => (
                    <tr key={p.id} className="hover:bg-white/5 transition-all group">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <img 
                            src={getOptimizedImageUrl(p.image_url)} 
                            alt={p.name} 
                            onError={(e) => {
                              const target = e.currentTarget;
                              if (!target.dataset.triedFallback && p.image_url) {
                                target.dataset.triedFallback = 'true';
                                const fileName = p.image_url.split('/').pop();
                                target.src = `https://mqktczeqkynqqgzkbrno.supabase.co/storage/v1/object/public/products/${fileName}`;
                              } else {
                                target.src = 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&q=80';
                              }
                            }}
                            className="w-10 h-10 rounded-lg object-contain bg-gray-50/5" 
                          />
                          <div>
                            <p className="font-bold text-sm text-white">{p.name}</p>
                            {p.is_combo && <span className="text-[8px] bg-gold-500 text-ink-950 px-1 rounded font-black">COMBO</span>}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs text-gray-500">{p.category}</td>
                      <td className="px-6 py-4 text-center font-bold text-gold-500">R$ {p.price.toFixed(2)}</td>
                      <td className="px-6 py-4 text-center font-bold text-amber-500">
                        {(() => {
                          let calculatedWholesale = p.price_wholesale;
                          let isGlobal = false;
                          if ((calculatedWholesale === null || calculatedWholesale === undefined || Number(calculatedWholesale) === 0) && settings?.wholesale_discount_type && settings.wholesale_discount_type !== 'none') {
                            const val = Number(settings.wholesale_discount_value) || 0;
                            if (settings.wholesale_discount_type === 'percentage') {
                              calculatedWholesale = p.price * (1 - val / 100);
                              isGlobal = true;
                            } else if (settings.wholesale_discount_type === 'fixed') {
                              calculatedWholesale = Math.max(0, p.price - val);
                              isGlobal = true;
                            }
                          }

                          return calculatedWholesale && Number(calculatedWholesale) > 0 ? (
                            <div className="flex flex-col items-center">
                              <span>R$ {Number(calculatedWholesale).toFixed(2)}</span>
                              {isGlobal && <span className="text-[8px] font-black text-gray-500 uppercase tracking-tighter mt-0.5 leading-none">(Global)</span>}
                            </div>
                          ) : '—';
                        })()}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex items-center justify-center gap-3">
                          <span className={`text-xs font-bold whitespace-nowrap min-w-[60px] ${isProductLowStock(p) ? 'text-red-500 animate-pulse' : 'text-green-500'}`}>
                            {p.stock} {p.unit}
                          </span>
                          <div className="flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-all">
                            <input 
                              type="number" 
                              placeholder="+ Qtd" 
                              value={replenishValues[p.id] || ''}
                              onChange={e => setReplenishValues(prev => ({ ...prev, [p.id]: Number(e.target.value) }))}
                              className="w-16 bg-ink-950 border border-white/5 rounded-lg px-2 py-1 text-[10px] text-white focus:border-gold-500 focus:outline-none"
                            />
                            <button 
                              onClick={() => handleQuickReplenish(p.id, p.stock)}
                              className="bg-gold-500 text-ink-950 p-1.5 rounded-lg hover:scale-105 active:scale-95 transition-all"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-1">
                        <button 
                          type="button"
                          onClick={() => toggleAvailability(p.id, p.is_available)} 
                          className={`p-2.5 rounded-xl active:scale-90 transition-all ${p.is_available ? 'text-green-500 hover:bg-green-500/10' : 'text-gray-500 hover:text-white hover:bg-white/10'}`}
                          title={p.is_available ? 'Produto ativo no catálogo. Clique para desativar.' : 'Produto pausado. Clique para ativar.'}
                        >
                          {p.is_available ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                        </button>
                        <button onClick={() => { setSelectedProduct(p); if (p.is_combo) fetchComboItems(p.id); setIsModalOpen(true); }} className="p-2 text-gray-400 hover:text-white"><Edit2 className="w-4 h-4" /></button>
                        <button onClick={() => handleDuplicate(p)} className="p-2 text-gold-500 hover:scale-105"><Copy className="w-4 h-4" /></button>
                        <button onClick={() => handleDelete(p.id)} className="p-2 text-red-500 hover:scale-105"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-4 md:hidden">
            {products.map((p) => (
              <div key={p.id} className="bg-ink-900 border border-white/10 rounded-3xl p-5 space-y-4 shadow-xl">
                <div className="flex items-center gap-4">
                  <img src={getOptimizedImageUrl(p.image_url)} alt="" className="w-16 h-16 rounded-2xl object-contain bg-gray-50/5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-white truncate">{p.name}</p>
                      <button 
                        type="button"
                        onClick={() => toggleAvailability(p.id, p.is_available)}
                        className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all ${p.is_available ? 'bg-green-500/10 text-green-500 border border-green-500/20' : 'bg-gray-500/10 text-gray-400 border border-white/5'}`}
                        title={p.is_available ? 'Clique para desativar' : 'Clique para ativar'}
                      >
                        {p.is_available ? <Eye className="w-3.5 h-3.5 text-green-500" /> : <EyeOff className="w-3.5 h-3.5 text-gray-400" />}
                        {p.is_available ? 'Ativo' : 'Pausado'}
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-500 uppercase tracking-widest mt-1">{p.category}</p>
                    <p className="text-gold-500 font-bold mt-1">R$ {p.price.toFixed(2)}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 items-center pt-2 border-t border-white/5">
                  <div className="space-y-1">
                    <p className="text-[8px] text-gray-500 font-black uppercase tracking-[0.2em]">Estoque</p>
                    <p className={`text-sm font-black ${isProductLowStock(p) ? 'text-red-500' : 'text-white'}`}>
                      {p.stock} <span className="text-[10px] opacity-40 uppercase">{p.unit}</span>
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button 
                      type="button"
                      onClick={() => toggleAvailability(p.id, p.is_available)} 
                      className={`p-3 rounded-2xl active:scale-95 transition-all ${p.is_available ? 'bg-green-500/10 text-green-500 border border-green-500/20' : 'bg-white/5 text-gray-500 border border-white/5'}`}
                      title={p.is_available ? 'Desativar / Pausar' : 'Ativar produto'}
                    >
                      {p.is_available ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    </button>
                    <button onClick={() => { setSelectedProduct(p); if (p.is_combo) fetchComboItems(p.id); setIsModalOpen(true); }} className="p-3 bg-white/5 rounded-2xl text-gray-400 active:scale-95 transition-all"><Edit2 className="w-4 h-4" /></button>
                    <button onClick={() => handleDuplicate(p)} className="p-3 bg-gold-400/10 rounded-2xl text-gold-500 active:scale-95 transition-all"><Copy className="w-4 h-4" /></button>
                    <button onClick={() => handleDelete(p.id)} className="p-3 bg-red-400/10 rounded-2xl text-red-500 active:scale-95 transition-all"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>

                <div className="bg-ink-950/50 rounded-2xl p-3 flex items-center justify-between gap-3 border border-white/5">
                  <p className="text-[10px] font-black text-gray-500 uppercase">Reposição Rápida</p>
                  <div className="flex items-center gap-2">
                    <input 
                      type="number" 
                      placeholder="+ Qtd" 
                      value={replenishValues[p.id] || ''}
                      onChange={e => setReplenishValues(prev => ({ ...prev, [p.id]: Number(e.target.value) }))}
                      className="w-16 bg-ink-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white text-center"
                    />
                    <button 
                      onClick={() => handleQuickReplenish(p.id, p.stock)}
                      className="bg-gold-500 text-ink-950 p-2 rounded-lg font-black"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'low_stock' && (() => {
        const allLowStock = allProducts.filter(isProductLowStock);
        const zeroStockCount = allLowStock.filter(p => Number(p.stock || 0) <= 0).length;
        const unitCount = allLowStock.filter(p => (p.unit || '').trim().toLowerCase() !== 'kg').length;
        const kgCount = allLowStock.filter(p => (p.unit || '').trim().toLowerCase() === 'kg').length;

        const normalize = (str: string) => 
          str ? str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() : '';
        const cleanSearch = normalize(lowStockSearch);

        const filteredList = allLowStock.filter(p => {
          if (lowStockFilter === 'zero' && Number(p.stock || 0) > 0) return false;
          if (lowStockFilter === 'unit' && (p.unit || '').trim().toLowerCase() === 'kg') return false;
          if (lowStockFilter === 'kg' && (p.unit || '').trim().toLowerCase() !== 'kg') return false;
          
          if (cleanSearch) {
            const matchesSearch = normalize(p.name).includes(cleanSearch) || 
              (p.barcode && p.barcode.includes(cleanSearch)) ||
              (p.plu_codigo && p.plu_codigo.includes(cleanSearch));
            if (!matchesSearch) return false;
          }
          return true;
        });

        // Ordenação inteligente: Primeiro os zerados, depois pelo menor estoque
        filteredList.sort((a, b) => {
          const sA = Number(a.stock || 0);
          const sB = Number(b.stock || 0);
          if (sA <= 0 && sB > 0) return -1;
          if (sA > 0 && sB <= 0) return 1;
          if (sA !== sB) return sA - sB;
          return (a.name || '').localeCompare(b.name || '');
        });

        return (
          <div className="space-y-4">
            {/* Header & Ações */}
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500">
                    <TrendingDown className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
                      Estoque Baixo & Reposição
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-red-500/20 text-red-400 border border-red-500/30">
                        {allLowStock.length} {allLowStock.length === 1 ? 'item' : 'itens'}
                      </span>
                    </h2>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Critério: Unidades/pacotes ≤ 6 un • Pesáveis ≤ 5 kg • Respeita estoque mínimo da ficha.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleCopyLowStockList}
                  className="bg-gold-500 hover:bg-gold-400 text-ink-950 px-5 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-gold-500/20 transition-all active:scale-95 shrink-0"
                >
                  {copiedListToast ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-ink-950" />
                      Copiado p/ WhatsApp!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copiar Lista de Compras
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Barra de Filtros e Busca Rápida */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-ink-900/60 p-3 rounded-2xl border border-white/5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setLowStockFilter('all')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                    lowStockFilter === 'all'
                      ? 'bg-gold-500 text-ink-950'
                      : 'bg-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  Todos ({allLowStock.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLowStockFilter('zero')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                    lowStockFilter === 'zero'
                      ? 'bg-red-500 text-white shadow-lg shadow-red-500/20'
                      : 'bg-white/5 text-red-400 hover:bg-red-500/10'
                  }`}
                >
                  Zerados / Esgotados ({zeroStockCount})
                </button>
                <button
                  type="button"
                  onClick={() => setLowStockFilter('unit')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                    lowStockFilter === 'unit'
                      ? 'bg-gold-500 text-ink-950'
                      : 'bg-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  Unidades / Pacotes ({unitCount})
                </button>
                <button
                  type="button"
                  onClick={() => setLowStockFilter('kg')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                    lowStockFilter === 'kg'
                      ? 'bg-gold-500 text-ink-950'
                      : 'bg-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  Pesáveis KG ({kgCount})
                </button>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                <input
                  type="text"
                  placeholder="Filtrar por nome ou cód..."
                  value={lowStockSearch}
                  onChange={e => setLowStockSearch(e.target.value)}
                  className="w-full bg-ink-950 border border-white/10 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white placeholder:text-gray-500 focus:border-gold-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Tabela de Produtos com Estoque Baixo */}
            <div className="bg-ink-900 border border-white/10 rounded-3xl shadow-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="bg-white/5 text-left">
                      <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">Produto</th>
                      <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">Categoria</th>
                      <th className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase">Estoque Atual</th>
                      <th className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase">Mínimo</th>
                      <th className="px-6 py-4 text-center text-xs font-bold text-gray-400 uppercase">Reposição Rápida</th>
                      <th className="px-6 py-4 text-right text-xs font-bold text-gray-400 uppercase">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-6 py-12 text-center text-gray-500">
                          {allLowStock.length === 0 ? (
                            <div className="space-y-2">
                              <CheckCircle2 className="w-12 h-12 text-green-500 mx-auto opacity-70" />
                              <p className="text-sm font-bold text-white">Estoque 100% em dia!</p>
                              <p className="text-xs text-gray-500">Nenhum produto está abaixo do limite de segurança no momento.</p>
                            </div>
                          ) : (
                            <p className="text-xs">Nenhum produto encontrado para o filtro selecionado.</p>
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredList.map((p) => {
                        const isZero = Number(p.stock || 0) <= 0;
                        const min = getProductMinStock(p);
                        const isCustomMin = p.estoque_minimo !== undefined && p.estoque_minimo !== null && Number(p.estoque_minimo) > 0;

                        return (
                          <tr key={p.id} className="hover:bg-white/5 transition-all group">
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <img 
                                  src={getOptimizedImageUrl(p.image_url)} 
                                  alt="" 
                                  className="w-11 h-11 rounded-xl object-contain bg-gray-50/5 border border-white/5 shrink-0" 
                                />
                                <div>
                                  <p className="font-bold text-sm text-white">{p.name}</p>
                                  <div className="flex items-center gap-2 mt-0.5">
                                    {p.barcode && (
                                      <span className="font-mono text-[10px] text-gray-500">
                                        EAN: {p.barcode}
                                      </span>
                                    )}
                                    {p.plu_codigo && (
                                      <span className="font-mono text-[10px] text-amber-500 bg-amber-500/10 px-1.5 rounded">
                                        PLU: {p.plu_codigo}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-lg bg-white/5 text-gray-400 border border-white/5">
                                {p.category}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-center">
                              {isZero ? (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-red-500/15 text-red-400 border border-red-500/30 animate-pulse whitespace-nowrap">
                                  0 {p.unit} • ESGOTADO
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                                  {p.stock} {p.unit} • BAIXO
                                </span>
                              )}
                            </td>
                            <td className="px-6 py-4 text-center">
                              <div className="flex flex-col items-center">
                                <span className="text-xs font-mono font-bold text-gray-300">
                                  {min} {p.unit}
                                </span>
                                <span className="text-[8px] font-bold text-gray-500 uppercase tracking-wider">
                                  {isCustomMin ? '(Ficha)' : '(Padrão)'}
                                </span>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                <input 
                                  type="number" 
                                  placeholder="+ Qtd" 
                                  value={replenishValues[p.id] || ''}
                                  onChange={e => setReplenishValues(prev => ({ ...prev, [p.id]: Number(e.target.value) }))}
                                  className="w-20 bg-ink-950 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white text-center font-bold focus:border-gold-500 focus:outline-none"
                                />
                                <button 
                                  type="button"
                                  onClick={() => handleQuickReplenish(p.id, p.stock)}
                                  disabled={!replenishValues[p.id] || replenishValues[p.id] <= 0}
                                  className="bg-gold-500 hover:bg-gold-400 disabled:opacity-30 text-ink-950 px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1 transition-all active:scale-95"
                                  title="Adicionar ao estoque"
                                >
                                  <Plus className="w-3.5 h-3.5" /> Repor
                                </button>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-right">
                              <button 
                                onClick={() => { setSelectedProduct(p); setIsModalOpen(true); }} 
                                className="text-xs font-bold text-gray-400 hover:text-white uppercase tracking-wider px-3.5 py-1.5 rounded-xl border border-white/10 hover:border-gold-500/50 hover:bg-white/5 transition-all"
                              >
                                Ficha
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'duplicates' && (() => {
        const normalize = (str: string) =>
          str ? str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : '';
        const cleanSearch = normalize(dupSearch);
        const filteredGroups = duplicateGroups.filter(g => {
          if (!cleanSearch) return true;
          return g.items.some(
            it =>
              normalize(it.name).includes(cleanSearch) ||
              (it.barcode && it.barcode.includes(cleanSearch))
          );
        });
        const exactCount = duplicateGroups.filter(
          g => g.reason === 'barcode' || g.reason === 'exact_name'
        ).length;

        return (
          <div className="space-y-6">
            <div className="bg-ink-900 border border-amber-500/20 rounded-3xl p-6 shadow-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <GitMerge className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-xl font-display font-bold text-white flex items-center gap-2 flex-wrap">
                    Produtos Duplicados & Unificação
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      {duplicateGroups.length} {duplicateGroups.length === 1 ? 'grupo' : 'grupos'}
                    </span>
                  </h2>
                  <p className="text-xs text-gray-400 mt-1">
                    Identifica produtos repetidos (mesmo código de barras, nome idêntico normalizado ou similaridade ≥ 85%).
                    Ao unificar, os estoques são somados, os dados faltantes são preservados e todo histórico de vendas/compras é reapontado com segurança.
                  </p>
                </div>
              </div>

              {exactCount > 0 && (
                <button
                  type="button"
                  onClick={handleMergeAllExact}
                  disabled={isMergingAllExact || !!mergingGroupId}
                  className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-ink-950 px-5 py-3 rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-all shrink-0 cursor-pointer"
                >
                  {isMergingAllExact ? (
                    <>
                      <RefreshCcw className="w-4 h-4 animate-spin" /> Unificando...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" /> Unificar Todos os Exatos ({exactCount})
                    </>
                  )}
                </button>
              )}
            </div>

            {duplicateGroups.length > 0 && (
              <div className="relative max-w-md">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                <input
                  type="text"
                  placeholder="Filtrar grupos duplicados por nome ou EAN..."
                  value={dupSearch}
                  onChange={e => setDupSearch(e.target.value)}
                  className="w-full bg-ink-900 border border-white/10 rounded-2xl pl-11 pr-4 py-3 text-sm text-white placeholder:text-gray-500 focus:border-amber-500 outline-none"
                />
              </div>
            )}

            {filteredGroups.length === 0 ? (
              <div className="bg-ink-900 border border-white/10 rounded-3xl p-12 text-center space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
                <p className="text-lg font-bold text-white">
                  {duplicateGroups.length === 0
                    ? 'Nenhum produto duplicado detectado!'
                    : 'Nenhum grupo corresponde à busca.'}
                </p>
                <p className="text-xs text-gray-500">
                  As próximas importações de XML também usam correspondência inteligente para evitar novos duplicados.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredGroups.map(group => {
                  const chosenId = selectedPrimaryMap[group.id] || group.suggestedPrimaryId;
                  const totalStock = Number(
                    group.items.reduce((acc, it) => acc + Math.max(0, Number(it.stock || 0)), 0).toFixed(3)
                  );
                  const chosenItem = group.items.find(i => i.id === chosenId) || group.items[0];
                  const isBusy = mergingGroupId === group.id || isMergingAllExact;

                  return (
                    <div
                      key={group.id}
                      className="bg-ink-900 border border-white/10 rounded-3xl p-5 shadow-xl space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5 pb-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          {group.reason === 'barcode' ? (
                            <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-red-500/15 text-red-400 border border-red-500/30">
                              Mesmo EAN / Código de Barras
                            </span>
                          ) : group.reason === 'exact_name' ? (
                            <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Nome Idêntico (Normalizado)
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-sky-500/15 text-sky-300 border border-sky-500/30">
                              Nome Similar ({Math.round(group.confidence * 100)}%)
                            </span>
                          )}
                          <span className="text-xs text-gray-400">
                            {group.items.length} registros • Estoque somado:{' '}
                            <strong className="text-emerald-400">
                              {totalStock} {chosenItem.unit}
                            </strong>
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleMergeSingleGroup(group)}
                          disabled={isBusy}
                          className="bg-gold-500 hover:bg-gold-400 disabled:opacity-40 text-ink-950 px-4 py-2 rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer shrink-0"
                        >
                          {mergingGroupId === group.id ? (
                            <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <GitMerge className="w-3.5 h-3.5" />
                          )}
                          Unificar Este Grupo
                        </button>
                      </div>

                      <div className="space-y-2">
                        {group.items.map(item => {
                          const isSelected = chosenId === item.id;
                          return (
                            <label
                              key={item.id}
                              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl border cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-gold-500/10 border-gold-500/50'
                                  : 'bg-ink-950/60 border-white/5 hover:border-white/20'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <input
                                  type="radio"
                                  name={`primary_${group.id}`}
                                  checked={isSelected}
                                  onChange={() =>
                                    setSelectedPrimaryMap(prev => ({ ...prev, [group.id]: item.id }))
                                  }
                                  className="accent-amber-500 w-4 h-4 shrink-0"
                                />
                                <img
                                  src={getOptimizedImageUrl(item.image_url)}
                                  alt=""
                                  className="w-10 h-10 rounded-xl object-contain bg-white/5 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="text-sm font-bold text-white truncate">{item.name}</p>
                                    {isSelected && (
                                      <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-gold-500 text-ink-950">
                                        MANTER COMO PRINCIPAL
                                      </span>
                                    )}
                                    {item.id === group.suggestedPrimaryId && !isSelected && (
                                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/10 text-gray-300">
                                        Sugerido
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-gray-400 mt-0.5">
                                    <span>{item.category}</span>
                                    {item.barcode && <span className="font-mono">EAN: {item.barcode}</span>}
                                    {item.plu_codigo && <span className="font-mono text-amber-400">PLU: {item.plu_codigo}</span>}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-4 pl-7 sm:pl-0 shrink-0 text-right">
                                <div>
                                  <p className="text-[9px] text-gray-500 uppercase font-bold">Varejo</p>
                                  <p className="text-sm font-bold text-gold-500">
                                    R$ {Number(item.price || 0).toFixed(2)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[9px] text-gray-500 uppercase font-bold">Estoque</p>
                                  <p className="text-sm font-bold text-emerald-400">
                                    {Number(item.stock || 0)} {item.unit}
                                  </p>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {activeTab === 'waitlist' && (
        <div className="bg-ink-900 border border-white/10 rounded-3xl shadow-2xl overflow-hidden">
          <div className="p-6 border-b border-white/5">
            <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
              <Zap className="w-5 h-5 text-amber-500" /> Lista de Espera 
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-white/5 text-left">
                  <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">Produto</th>
                  <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase">WhatsApp</th>
                  <th className="px-6 py-4 text-right text-xs font-bold text-gray-400 uppercase">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {waitlist.map((w) => (
                  <tr key={w.id} className="hover:bg-white/5 transition-all">
                    <td className="px-6 py-4 font-bold text-sm text-white">{w.products?.name}</td>
                    <td className="px-6 py-4 font-mono text-xs text-gray-400">{w.whatsapp}</td>
                    <td className="px-6 py-4 text-right">
                      <a 
                        href={`https://wa.me/${w.whatsapp.replace(/\D/g, '')}?text=Olá! O produto ${w.products?.name} que você estava esperando já está disponível na Fish House! Reserve o seu agora.`}
                        target="_blank" rel="noreferrer"
                        className="bg-green-500/10 text-green-500 px-4 py-2 rounded-xl text-[10px] font-black uppercase"
                      >
                        Avisar
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AnimatePresence>
        {isModalOpen && selectedProduct && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div onClick={() => setIsModalOpen(false)} className="absolute inset-0 bg-black/80" />
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="relative w-full max-w-4xl bg-ink-900 border border-white/10 rounded-[2.5rem] p-8 overflow-y-auto max-h-[90vh] custom-scrollbar">
              <h2 className="text-2xl font-display font-bold text-white mb-8">
                {selectedProduct.id ? 'Editar Produto' : 'Novo Produto'}
              </h2>
              <form onSubmit={handleSave} className="space-y-8">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                  {/* Left Column: Photo and Status */}
                  <div className="lg:col-span-4 space-y-6">
                    <div className="space-y-4">
                      <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest flex items-center gap-2 ml-1">
                        <Camera className="w-4 h-4 text-gold-500" /> Foto do Produto
                      </label>
                      
                      <div className="relative group w-full aspect-square bg-ink-950 border-2 border-dashed border-white/10 rounded-[2.5rem] overflow-hidden flex items-center justify-center shadow-2xl transition-all hover:border-gold-500/30">
                        {selectedProduct.image_url ? (
                          <>
                            <img src={selectedProduct.image_url} alt="" className="w-full h-full object-contain transition-transform duration-500 group-hover:scale-110" />
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-sm">
                              <Upload className="text-white w-8 h-8" />
                            </div>
                          </>
                        ) : (
                          <div className="text-center p-6">
                            <div className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform">
                              <Upload className="w-8 h-8 text-gray-600" />
                            </div>
                            <p className="text-xs text-gray-500 font-bold uppercase tracking-widest leading-tight">Escolha ou<br/>Arraste uma foto</p>
                          </div>
                        )}
                        
                        <input type="file" ref={fileInputRef} accept="image/*" onChange={handleImageUpload} className="hidden" disabled={isUploading} />
                        <input type="file" ref={cameraInputRef} accept="image/*" capture="environment" onChange={handleImageUpload} className="hidden" disabled={isUploading} />
                        
                        <div className="absolute inset-0 flex flex-col">
                           <button type="button" onClick={() => fileInputRef.current?.click()} className="flex-1 w-full bg-transparent" />
                           <button 
                             type="button"
                             onClick={() => cameraInputRef.current?.click()}
                             className="h-14 w-full bg-gold-500 text-ink-950 flex items-center justify-center gap-2 font-black text-[10px] uppercase tracking-[0.2em] hover:bg-gold-400 transition-all active:scale-95"
                           >
                             <Camera className="w-4 h-4" /> Tirar Foto
                           </button>
                        </div>

                        {isUploading && (
                          <div className="absolute inset-0 bg-ink-950/90 flex flex-col items-center justify-center z-50 backdrop-blur-md">
                            <RefreshCcw className="w-8 h-8 text-gold-500 animate-spin mb-2" />
                            <span className="text-[10px] font-black text-gold-500 uppercase tracking-widest">Enviando...</span>
                          </div>
                        )}
                      </div>

                      <label className="flex items-center gap-3 p-4 bg-white/5 border border-white/5 rounded-2xl cursor-pointer group hover:bg-white/10 transition-all">
                        <div className="relative flex items-center">
                          <input 
                            type="checkbox" 
                            checked={selectedProduct.is_illustrative || false}
                            onChange={e => setSelectedProduct({...selectedProduct, is_illustrative: e.target.checked})}
                            className="sr-only peer"
                          />
                          <div className="w-6 h-6 border-2 border-white/10 rounded-lg transition-all peer-checked:bg-gold-500 peer-checked:border-gold-500 flex items-center justify-center group-hover:border-gold-500/50">
                            <CheckCircle2 className={`w-4 h-4 text-ink-950 transition-opacity ${selectedProduct.is_illustrative ? 'opacity-100' : 'opacity-0'}`} />
                          </div>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-[10px] font-black text-white uppercase tracking-widest">Imagem Ilustrativa</span>
                          <span className="text-[9px] text-gray-500 uppercase font-bold">Ative se não for a foto real</span>
                        </div>
                      </label>
                    </div>

                    <div className="space-y-3">
                      <button 
                        type="button" 
                        onClick={() => setSelectedProduct({...selectedProduct, is_featured: !selectedProduct.is_featured})}
                        className={`w-full flex items-center justify-between p-4 rounded-2xl border transition-all ${selectedProduct.is_featured ? 'bg-gold-500/10 border-gold-500/50 text-gold-500' : 'bg-white/5 border-white/5 text-gray-500 hover:bg-white/10'}`}
                      >
                        <div className="flex items-center gap-3">
                          <Star className={`w-5 h-5 ${selectedProduct.is_featured ? 'fill-current' : ''}`} />
                          <span className="text-[10px] font-black uppercase tracking-widest">Destaque na Home</span>
                        </div>
                        <div className={`w-10 h-5 rounded-full relative transition-colors ${selectedProduct.is_featured ? 'bg-gold-500' : 'bg-white/20'}`}>
                          <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${selectedProduct.is_featured ? 'left-6' : 'left-1'}`} />
                        </div>
                      </button>

                      <button 
                        type="button" 
                        onClick={() => setSelectedProduct({...selectedProduct, is_combo: !selectedProduct.is_combo})}
                        className={`w-full flex items-center justify-between p-4 rounded-2xl border transition-all ${selectedProduct.is_combo ? 'bg-indigo-500/10 border-indigo-500/50 text-indigo-400' : 'bg-white/5 border-white/5 text-gray-500 hover:bg-white/10'}`}
                      >
                        <div className="flex items-center gap-3">
                          <Zap className={`w-5 h-5 ${selectedProduct.is_combo ? 'fill-current' : ''}`} />
                          <span className="text-[10px] font-black uppercase tracking-widest">Produto é um Combo</span>
                        </div>
                        <div className={`w-10 h-5 rounded-full relative transition-colors ${selectedProduct.is_combo ? 'bg-indigo-500' : 'bg-white/20'}`}>
                          <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${selectedProduct.is_combo ? 'left-6' : 'left-1'}`} />
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-8 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="md:col-span-2 space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Nome do Produto</label>
                        <input 
                          type="text" 
                          placeholder="Ex: Salmão Premium do Alasca"
                          value={selectedProduct.name || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, name: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white text-lg font-bold focus:border-gold-500 outline-none transition-all placeholder:text-gray-700" 
                          required 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Categoria</label>
                        <div className="relative">
                          <Tag className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
                          <select 
                            value={selectedProduct.category || ''} 
                            onChange={e => setSelectedProduct({...selectedProduct, category: e.target.value})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 pl-12 text-white font-bold focus:border-gold-500 outline-none appearance-none cursor-pointer"
                            required
                          >
                            <option value="">Selecione...</option>
                            {settings?.categories.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Unidade de Medida</label>
                        <div className="relative">
                          <Package className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
                          <select 
                            value={selectedProduct.unit || 'kg'} 
                            onChange={e => setSelectedProduct({...selectedProduct, unit: e.target.value})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 pl-12 text-white font-bold focus:border-gold-500 outline-none appearance-none cursor-pointer"
                          >
                            <option value="kg">Quilo (kg)</option>
                            <option value="un">Unidade (un)</option>
                            <option value="pacote">Pacote</option>
                          </select>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1 flex items-center gap-2">
                          <DollarSign className="w-3.5 h-3.5 text-gold-500" /> Preço de Venda
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gold-500 font-black text-sm">R$</span>
                          <input 
                            type="number" 
                            step="0.01" 
                            value={selectedProduct.price === undefined || selectedProduct.price === null ? '' : selectedProduct.price} 
                            onChange={e => setSelectedProduct({...selectedProduct, price: e.target.value === '' ? undefined : Number(e.target.value)})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 pl-12 text-white font-black text-xl focus:border-gold-500 outline-none transition-all" 
                            required 
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1 flex items-center gap-2">
                          <RefreshCcw className="w-3.5 h-3.5 text-gold-500" /> Estoque Atual
                        </label>
                        <div className="relative">
                          <input 
                            type="number" 
                            step="0.01" 
                            value={selectedProduct.stock === undefined || selectedProduct.stock === null ? '' : selectedProduct.stock} 
                            onChange={e => setSelectedProduct({...selectedProduct, stock: e.target.value === '' ? undefined : Number(e.target.value)})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold focus:border-gold-500 outline-none transition-all" 
                            required 
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] text-gray-600 font-black uppercase">{selectedProduct.unit || 'kg'}</span>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1 flex items-center gap-2">
                          <DollarSign className="w-3.5 h-3.5 text-amber-500" /> Preço de Atacado (B2B)
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-amber-500 font-black text-sm">R$</span>
                          <input 
                            type="number" 
                            step="0.01" 
                            placeholder="Vazio p/ desativar"
                            value={selectedProduct.price_wholesale === undefined || selectedProduct.price_wholesale === null ? '' : selectedProduct.price_wholesale} 
                            onChange={e => setSelectedProduct({...selectedProduct, price_wholesale: e.target.value === '' ? null : Number(e.target.value)})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 pl-12 text-white font-black text-xl focus:border-gold-500 outline-none transition-all placeholder:text-gray-700" 
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1 flex items-center gap-2">
                          <Package className="w-3.5 h-3.5 text-amber-500" /> Qtd Mínima Atacado
                        </label>
                        <div className="relative">
                          <input 
                            type="number" 
                            step="0.001" 
                            value={selectedProduct.wholesale_min_qty === undefined || selectedProduct.wholesale_min_qty === null ? '' : selectedProduct.wholesale_min_qty} 
                            onChange={e => setSelectedProduct({...selectedProduct, wholesale_min_qty: e.target.value === '' ? null : Number(e.target.value)})} 
                            className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold focus:border-gold-500 outline-none transition-all" 
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] text-gray-600 font-black uppercase">{selectedProduct.unit || 'kg'}</span>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Info Adicional (Peso/Tam)</label>
                        <input 
                          type="text" 
                          placeholder="Ex: Aprox. 500g / Limpo"
                          value={selectedProduct.package_info || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, package_info: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1 flex items-center gap-2">
                          <Barcode className="w-3.5 h-3.5 text-gold-500" /> Código de Barras
                        </label>
                        <input 
                          type="text" 
                          placeholder="Escaneie ou digite..."
                          value={selectedProduct.barcode || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, barcode: e.target.value})} 
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                            }
                          }}
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all font-mono placeholder:text-gray-800" 
                        />
                      </div>

                      {/* ERP & Fiscal fields */}
                      <div className="md:col-span-2 border-t border-white/5 pt-4 mt-2">
                        <h4 className="text-xs text-gold-500 font-bold uppercase tracking-wider mb-2">Dados de ERP & Fiscal</h4>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Código Interno / SKU</label>
                        <input 
                          type="text" 
                          placeholder="Ex: SAL-PREM-01"
                          value={selectedProduct.codigo_interno || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, codigo_interno: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Tipo de Produto</label>
                        <select 
                          value={selectedProduct.tipo_produto || 'unidade'} 
                          onChange={e => setSelectedProduct({...selectedProduct, tipo_produto: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold focus:border-gold-500 outline-none appearance-none cursor-pointer"
                        >
                          <option value="unidade">Por Unidade</option>
                          <option value="peso">Por Peso</option>
                          <option value="fracionado">Fracionado</option>
                          <option value="congelado">Congelado</option>
                          <option value="fresco">Fresco</option>
                          <option value="revenda">Item de Revenda</option>
                          <option value="producao_interna">Produção Interna</option>
                        </select>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Custo Médio (R$)</label>
                        <input 
                          type="number" 
                          step="0.01" 
                          placeholder="0.00"
                          value={selectedProduct.custo_medio === undefined || selectedProduct.custo_medio === null ? '' : selectedProduct.custo_medio} 
                          onChange={e => setSelectedProduct({...selectedProduct, custo_medio: e.target.value === '' ? undefined : Number(e.target.value)})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Estoque Mínimo</label>
                        <input 
                          type="number" 
                          step="0.001" 
                          placeholder="0.000"
                          value={selectedProduct.estoque_minimo === undefined || selectedProduct.estoque_minimo === null ? '' : selectedProduct.estoque_minimo} 
                          onChange={e => setSelectedProduct({...selectedProduct, estoque_minimo: e.target.value === '' ? undefined : Number(e.target.value)})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gold-500 uppercase font-black tracking-widest ml-1">Código NCM Fiscal</label>
                        <input 
                          type="text" 
                          placeholder="Padrão: 03028990"
                          value={selectedProduct.ncm || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, ncm: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-mono focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gold-500 uppercase font-black tracking-widest ml-1">CFOP Fiscal</label>
                        <input 
                          type="text" 
                          placeholder="Padrão: 5102"
                          value={selectedProduct.cfop || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, cfop: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-mono focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Local de Saída Padrão</label>
                        <select 
                          value={selectedProduct.local_saida_padrao_id || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, local_saida_padrao_id: e.target.value || undefined})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold focus:border-gold-500 outline-none appearance-none cursor-pointer"
                        >
                          <option value="">Selecione...</option>
                          {locations.map(loc => (
                            <option key={loc.id} value={loc.id}>{loc.nome}</option>
                          ))}
                        </select>
                      </div>

                      {/* Scale Settings */}
                      <div className="md:col-span-2 border-t border-white/5 pt-4 mt-2">
                        <h4 className="text-xs text-gold-500 font-bold uppercase tracking-wider mb-2">Configurações da Balança (Toledo)</h4>
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Código PLU</label>
                        <input 
                          type="text" 
                          placeholder="Ex: 10 (Se vazio, usa Código Interno)"
                          value={selectedProduct.plu_codigo || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, plu_codigo: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Validade (Dias)</label>
                        <input 
                          type="number" 
                          placeholder="Ex: 5"
                          value={selectedProduct.validade_dias === undefined || selectedProduct.validade_dias === null ? '' : selectedProduct.validade_dias} 
                          onChange={e => setSelectedProduct({...selectedProduct, validade_dias: e.target.value === '' ? 0 : Number(e.target.value)})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all" 
                        />
                      </div>

                      <div className="space-y-2 md:col-span-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Tara Associada</label>
                        <select 
                          value={selectedProduct.tara_id || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, tara_id: e.target.value || undefined})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold focus:border-gold-500 outline-none appearance-none cursor-pointer"
                          style={{ colorScheme: 'dark' }}
                        >
                          <option value="">Nenhuma tara associada (Sem tara)</option>
                          {taras.map(tara => (
                            <option key={tara.id} value={tara.id}>
                              [{tara.codigo}] {tara.descricao} ({(Number(tara.peso) * 1000).toFixed(0)}g)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-2 space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Observações Internas</label>
                        <input 
                          type="text" 
                          placeholder="Ex: Observações de compra/armazenamento..."
                          value={selectedProduct.observacoes || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, observacoes: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white focus:border-gold-500 outline-none transition-all placeholder:text-gray-800" 
                        />
                      </div>

                      <div className="md:col-span-2 space-y-2">
                        <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Descrição Completa</label>
                        <textarea 
                          placeholder="Descreva os detalhes do produto, origem, frescor..."
                          value={selectedProduct.description || ''} 
                          onChange={e => setSelectedProduct({...selectedProduct, description: e.target.value})} 
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white h-32 focus:border-gold-500 outline-none transition-all resize-none placeholder:text-gray-800" 
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Gestão de Itens do Combo */}
                <AnimatePresence>
                  {selectedProduct.is_combo && (
                    <motion.div 
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="space-y-4 border-t border-white/5 pt-6"
                    >
                      <div className="flex items-center justify-between">
                        <label className="text-xs text-gold-500 uppercase font-bold flex items-center gap-2">
                          <PackageCheck className="w-4 h-4" /> Composição do Combo
                        </label>
                        <span className="text-[10px] text-gray-500 font-bold uppercase">{comboItems.length} Itens adicionados</span>
                      </div>

                      <div className="space-y-2">
                        {comboItems.map((item, idx) => (
                          <div key={idx} className="flex items-center gap-3 bg-white/5 p-3 rounded-xl border border-white/5">
                            <div className="flex-1">
                              <p className="text-xs font-bold text-white">{item.product_name || products.find(p => p.id === item.child_product_id)?.name || 'Produto'}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <input 
                                type="number" 
                                value={item.quantity} 
                                onChange={e => {
                                  const newItems = [...comboItems];
                                  newItems[idx].quantity = Number(e.target.value);
                                  setComboItems(newItems);
                                }}
                                className="w-16 bg-ink-950 border border-white/10 rounded-lg p-2 text-xs text-white text-center focus:border-gold-500 outline-none"
                              />
                              <button 
                                type="button"
                                onClick={() => setComboItems(comboItems.filter((_, i) => i !== idx))}
                                className="p-2 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="relative">
                        <input 
                          type="text" 
                          placeholder="Buscar produto para adicionar ao combo..."
                          className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 pl-12 text-sm text-white focus:border-gold-500 outline-none"
                          onChange={(e) => setComboSearchTerm(e.target.value)}
                          value={comboSearchTerm}
                        />
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
                        
                        {comboSearchTerm && (
                          <div className="absolute top-full left-0 right-0 mt-2 bg-ink-900 border border-white/10 rounded-2xl shadow-2xl z-50 max-h-60 overflow-y-auto custom-scrollbar">
                            {allProducts
                              .filter(p => {
                                const normalize = (str: string) => 
                                  str ? str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() : '';
                                return normalize(p.name).includes(normalize(comboSearchTerm)) && p.id !== selectedProduct.id;
                              })
                              .map(p => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => {
                                    setComboItems([...comboItems, { child_product_id: p.id, quantity: 1, product_name: p.name }]);
                                    setComboSearchTerm('');
                                  }}
                                  className="w-full flex items-center justify-between p-4 hover:bg-white/5 text-left border-b border-white/5 last:border-0"
                                >
                                  <span className="text-gray-300">{p.name}</span>
                                  <Plus className="w-3 h-3 text-gold-500" />
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                
                <div className="pt-4">
                  <button 
                    type="submit" 
                    disabled={isSubmitting || isUploading} 
                    className="w-full bg-gold-500 text-ink-950 py-5 rounded-[2rem] font-bold uppercase tracking-widest text-sm shadow-xl shadow-gold-500/10 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                  >
                    {isSubmitting ? (
                      <>
                        <RefreshCcw className="w-5 h-5 animate-spin" />
                        Salvando...
                      </>
                    ) : (
                      <>
                        <ShoppingBag className="w-5 h-5" />
                        {selectedProduct.id ? 'Salvar Alterações' : 'Criar Produto'}
                      </>
                    )}
                  </button>
                </div>

              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {deletingProductId && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <div onClick={() => setDeletingProductId(null)} className="absolute inset-0 bg-black/80" />
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="relative w-full max-w-md bg-ink-900 p-8 rounded-3xl text-center">
              <Trash2 className="w-12 h-12 text-red-500 mx-auto mb-4" />
              <h3 className="text-xl font-bold text-white mb-2">Excluir Produto?</h3>
              <p className="text-gray-400">Esta ação não pode ser desfeita e removerá o produto permanentemente do catálogo.</p>
              <div className="flex gap-4 mt-6">
                <button onClick={() => setDeletingProductId(null)} className="flex-1 bg-white/5 py-3 rounded-xl text-gray-400 font-bold">Cancelar</button>
                <button onClick={confirmDelete} className="flex-1 bg-red-600 py-3 rounded-xl text-white font-bold">Excluir</button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
