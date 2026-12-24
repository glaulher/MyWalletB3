import { Icons } from './Icons.ts';

export class Footer {
  static generateHtml(): string {
    return `
      <footer class="app-footer">
        <div class="app-footer-inner">
          <div class="footer-brand">
            <span class="footer-logo">${Icons.appLogo(36)}</span>
            <div>
              <h3 class="footer-title">MyWalletB3</h3>
              <p class="footer-subtitle">Gestão de Carteira e Fiscal B3</p>
            </div>
          </div>

          <div class="footer-info">
            <p class="footer-credit">
              Developed by <span class="footer-author">GRM Medeiros</span>
            </p>
            <p class="footer-email">glaulher.developer@gmail.com</p>
          </div>

          <div>
            <span class="footer-status-pill">
              <span class="footer-status-dot"></span>
              100% Local · SQLite
            </span>
          </div>
        </div>
      </footer>
    `;
  }
}
