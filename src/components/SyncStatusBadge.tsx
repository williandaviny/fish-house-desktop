import React, { useState, useEffect } from 'react';
import { syncEngine } from '../services/local/syncEngine';
import { LocalSyncStatus } from '../services/local/localDb';
import { RefreshCw, CheckCircle2, CloudUpload, CloudDownload, HardDrive } from 'lucide-react';
import { isDesktop } from '../utils/isDesktop';

export default function SyncStatusBadge() {
  const [status, setStatus] = useState<LocalSyncStatus>({
    last_synced_at: null,
    is_syncing: false,
    pending_count: 0,
    error: null
  });
  const [webPulling, setWebPulling] = useState(false);
  const [webLastMsg, setWebLastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;

    // Backup local -> nuvem a cada 30 min e escuta pedidos da versão Web via Realtime
    syncEngine.startBackgroundSync(1800000);
    const stopRemote = syncEngine.startRemoteSyncListener();
    const unsubscribe = syncEngine.subscribe(setStatus);
    return () => {
      unsubscribe();
      stopRemote();
    };
  }, []);

  const formatLastSync = (iso: string | null) => {
    if (!iso) return 'Nunca';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Recente';
    }
  };

  // Versão Web: botão para solicitar backup ao PC da loja e atualizar a visão Web
  if (!isDesktop) {
    const handlePullFromPc = async () => {
      if (webPulling) return;
      setWebPulling(true);
      setWebLastMsg(null);
      try {
        const res = await syncEngine.requestPcBackupFromWeb(15000);
        if (res.success) {
          window.dispatchEvent(new CustomEvent('fishhouse:products-updated'));
          setWebLastMsg(`Backup recebido (${res.count ?? 0} itens)`);
          setTimeout(() => setWebLastMsg(null), 5000);
          if (res.failedCount && res.failedCount > 0) {
            alert(
              `Backup recebido parcialmente: ${res.count ?? 0} produto(s) atualizados na nuvem, mas ${res.failedCount} falharam.`
            );
          }
        } else {
          alert(
            res.error ||
              'Não foi possível obter resposta do aplicativo Desktop. Verifique se o PC do caixa está ligado e com o Fish House Desktop aberto.'
          );
        }
      } catch (e: any) {
        alert('Erro ao solicitar backup do PC: ' + (e?.message || 'Tente novamente.'));
      } finally {
        setWebPulling(false);
      }
    };

    return (
      <button
        type="button"
        onClick={handlePullFromPc}
        disabled={webPulling}
        title="Solicita ao aplicativo Desktop do caixa que envie o backup local mais recente para a nuvem e atualiza esta tela Web."
        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
          webLastMsg
            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
            : 'bg-sky-500/10 text-sky-400 border-sky-500/30 hover:bg-sky-500/20'
        }`}
      >
        {webPulling ? (
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-gold-500" />
        ) : webLastMsg ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
        ) : (
          <CloudDownload className="w-3.5 h-3.5 text-sky-400" />
        )}
        <span className="hidden sm:inline">
          {webPulling ? 'Puxando do PC...' : webLastMsg || 'Puxar Backup do PC'}
        </span>
      </button>
    );
  }

  // Versão Desktop: banco local é a fonte principal e faz backup para o Supabase
  const handleManualBackup = async () => {
    if (status.is_syncing) return;
    const res = await syncEngine.pushFullCatalogBackupToCloud();
    if (!res.success && res.error) {
      alert(`Falha no backup para a nuvem: ${res.error}`);
    }
  };

  return (
    <button
      type="button"
      onClick={handleManualBackup}
      disabled={status.is_syncing}
      title={
        status.error
          ? `Backup pendente: ${status.error}. Clique para enviar backup para a nuvem.`
          : `Banco Local Ativo (fonte principal). Último backup na nuvem: ${formatLastSync(status.last_synced_at)}. Clique para enviar backup agora.`
      }
      className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
        status.error
          ? 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
          : status.pending_count > 0
          ? 'bg-blue-500/10 text-blue-400 border-blue-500/30 hover:bg-blue-500/20 animate-pulse'
          : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
      }`}
    >
      <HardDrive className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">
        {status.is_syncing
          ? 'Enviando BKP...'
          : status.pending_count > 0
          ? `${status.pending_count} pendente(s)`
          : 'Local • BKP Nuvem'}
      </span>

      {status.is_syncing ? (
        <RefreshCw className="w-3.5 h-3.5 animate-spin text-gold-500" />
      ) : status.pending_count > 0 ? (
        <CloudUpload className="w-3.5 h-3.5 text-blue-400" />
      ) : (
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
      )}
    </button>
  );
}
