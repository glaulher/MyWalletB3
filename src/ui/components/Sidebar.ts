import { escapeHtml } from '../utils/sanitize.ts';
import { Icons } from './Icons.ts';

export interface SidebarItem {
  id: string;
  label: string;
  icon: string;
}

export interface SidebarHtmlProps {
  items: SidebarItem[];
  activeId: string;
  collapsed?: boolean;
}

export interface SidebarBindProps {
  collapsed?: boolean;
  onSelect: (tabId: string) => void;
  onToggleCollapse?: (collapsed: boolean) => void;
}

export class Sidebar {
  static generateHtml({ items, activeId, collapsed = true }: SidebarHtmlProps): string {
    const linksHtml = items
      .map((item) => {
        const isActive = item.id === activeId;
        const labelEscaped = escapeHtml(item.label);
        return `
          <button
            type="button"
            class="sidebar-link ${isActive ? 'sidebar-link-active selected' : ''}"
            data-tab-id="${escapeHtml(item.id)}"
            aria-selected="${isActive ? 'true' : 'false'}"
          >
            <span class="sidebar-icon">${item.icon}</span>
            <span class="sidebar-label">${labelEscaped}</span>
            <span class="sidebar-tooltip">${labelEscaped}</span>
          </button>
        `;
      })
      .join('');

    return `
      <aside id="sidebar" class="app-sidebar" data-collapsed="${collapsed ? 'true' : 'false'}">
        <button
          type="button"
          id="sidebarToggle"
          class="sidebar-toggle"
          aria-expanded="${collapsed ? 'false' : 'true'}"
          title="${collapsed ? 'Expandir menu' : 'Recolher menu'}"
        >
          ${collapsed ? Icons.menu(20) : Icons.close(20)}
        </button>
        <nav class="sidebar-nav" aria-label="Navegação principal">
          ${linksHtml}
        </nav>
      </aside>
    `;
  }

  static bind(sidebarEl: HTMLElement, props: SidebarBindProps): void {
    let isCollapsed = props.collapsed ?? sidebarEl.dataset.collapsed !== 'false';
    const toggleBtn = sidebarEl.querySelector('#sidebarToggle') as HTMLButtonElement | null;
    const links = sidebarEl.querySelectorAll<HTMLButtonElement>('.sidebar-link');

    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        isCollapsed = !isCollapsed;
        sidebarEl.dataset.collapsed = isCollapsed ? 'true' : 'false';
        toggleBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        toggleBtn.title = isCollapsed ? 'Expandir menu' : 'Recolher menu';
        toggleBtn.innerHTML = isCollapsed ? Icons.menu(20) : Icons.close(20);
        props.onToggleCollapse?.(isCollapsed);
      });
    }

    links.forEach((button) => {
      button.addEventListener('click', () => {
        if (button.classList.contains('sidebar-link-active')) return;
        const tabId = button.dataset.tabId;
        if (!tabId) return;

        links.forEach((link) => {
          link.classList.remove('sidebar-link-active', 'selected');
          link.setAttribute('aria-selected', 'false');
        });
        button.classList.add('sidebar-link-active', 'selected');
        button.setAttribute('aria-selected', 'true');
        props.onSelect(tabId);
      });
    });
  }
}
