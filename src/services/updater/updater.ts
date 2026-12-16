export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  body?: string;
  downloadUrl?: string;
  publishedAt?: string;
  error?: string;
}

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.6.5';
const GITHUB_REPO = 'williandaviny/fish-house-desktop';

export class UpdaterService {
  public static getCurrentVersion(): string {
    return APP_VERSION;
  }

  /**
   * Checa se ha nova versao comparando a tag da ultima release no GitHub
   */
  public static async checkForUpdates(): Promise<UpdateInfo> {
    try {
      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github.v3+json'
        }
      });

      if (!res.ok) {
        const msg = res.status === 403
          ? 'Limite temporário de consultas ao GitHub atingido. Tente novamente em alguns minutos.'
          : `Falha ao consultar atualizações (HTTP ${res.status}).`;
        return {
          hasUpdate: false,
          currentVersion: APP_VERSION,
          latestVersion: APP_VERSION,
          error: msg
        };
      }

      const data = await res.json();
      const latestTag = (data.tag_name || '').replace(/^v/, '').trim();
      const current = APP_VERSION.replace(/^v/, '').trim();

      const hasUpdate = this.compareVersions(latestTag, current) > 0;

      // Busca o executavel de download nas assets (.exe ou .msi)
      const exeAsset = data.assets?.find((a: any) =>
        a.name.endsWith('.exe') || a.name.endsWith('.msi')
      );

      return {
        hasUpdate,
        currentVersion: APP_VERSION,
        latestVersion: latestTag || APP_VERSION,
        body: data.body || 'Nova versao otimizada com melhorias de desempenho e sincronizacao.',
        downloadUrl: exeAsset?.browser_download_url || data.html_url,
        publishedAt: data.published_at
      };
    } catch (err) {
      console.log('Verificacao de update offline ou indisponivel:', err);
      return {
        hasUpdate: false,
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        error: 'Sem conexão com o servidor de atualizações.'
      };
    }
  }

  private static compareVersions(v1: string, v2: string): number {
    const parts1 = v1.split('.').map(Number);
    const parts2 = v2.split('.').map(Number);

    for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
      const p1 = parts1[i] || 0;
      const p2 = parts2[i] || 0;
      if (p1 > p2) return 1;
      if (p1 < p2) return -1;
    }
    return 0;
  }
}
