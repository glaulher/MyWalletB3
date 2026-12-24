import { describe, expect, it } from 'bun:test';
import { Sidebar, SidebarItem } from '../../ui/components/Sidebar.ts';

const SAMPLE_ITEMS: SidebarItem[] = [
  { id: 'wallet', label: 'Carteira', icon: '<svg>w</svg>' },
  { id: 'darf', label: 'Calculadora DARF', icon: '<svg>d</svg>' },
  { id: 'backup', label: 'Backup & Dados', icon: '<svg>b</svg>' },
];

describe('Sidebar component (Rubble-style)', () => {
  it('should generate collapsed sidebar HTML with tooltips and active item state', () => {
    const html = Sidebar.generateHtml({
      items: SAMPLE_ITEMS,
      activeId: 'wallet',
      collapsed: true,
    });

    expect(html).toContain('id="sidebar"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('id="sidebarToggle"');
    expect(html).toContain('aria-expanded="false"');

    expect(html).toContain('data-tab-id="wallet"');
    expect(html).toContain('sidebar-link-active');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('class="sidebar-tooltip"');
    expect(html).toContain('Backup &amp; Dados');
  });

  it('should reflect expanded state when collapsed is false', () => {
    const html = Sidebar.generateHtml({
      items: SAMPLE_ITEMS,
      activeId: 'darf',
      collapsed: false,
    });

    expect(html).toContain('data-collapsed="false"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-tab-id="darf"');
  });

  it('should bind toggle and item selection callbacks cleanly', () => {
    type Listener = () => void;
    const listeners = new Map<string, Listener[]>();

    const makeClassList = (initial: string[]) => {
      const set = new Set(initial);
      return {
        add: (...cls: string[]) => cls.forEach((c) => set.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => set.delete(c)),
        contains: (c: string) => set.has(c),
      };
    };

    const toggleAttrs: Record<string, string> = { 'aria-expanded': 'false' };
    const toggleBtn = {
      innerHTML: '',
      setAttribute: (k: string, v: string) => {
        toggleAttrs[k] = v;
      },
      getAttribute: (k: string) => toggleAttrs[k],
      addEventListener: (ev: string, fn: Listener) => {
        listeners.set(`toggle:${ev}`, [...(listeners.get(`toggle:${ev}`) ?? []), fn]);
      },
    };

    const linkButtons = SAMPLE_ITEMS.map((item) => {
      const isActive = item.id === 'wallet';
      const attrs: Record<string, string> = {
        'aria-selected': isActive ? 'true' : 'false',
      };
      return {
        dataset: { tabId: item.id },
        classList: makeClassList(
          isActive ? ['sidebar-link', 'sidebar-link-active'] : ['sidebar-link'],
        ),
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
        getAttribute: (k: string) => attrs[k],
        addEventListener: (ev: string, fn: Listener) => {
          listeners.set(`link:${item.id}:${ev}`, [
            ...(listeners.get(`link:${item.id}:${ev}`) ?? []),
            fn,
          ]);
        },
      };
    });

    const sidebarEl = {
      dataset: { collapsed: 'true' },
      style: { width: '56px' },
      querySelector: (sel: string) => {
        if (sel === '#sidebarToggle') return toggleBtn;
        if (sel === '#sidebarToggleIcon') return null;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === '.sidebar-link') return linkButtons;
        return [];
      },
    } as unknown as HTMLElement;

    const selected: string[] = [];
    const collapseEvents: boolean[] = [];

    Sidebar.bind(sidebarEl, {
      collapsed: true,
      onSelect: (id) => selected.push(id),
      onToggleCollapse: (collapsed) => collapseEvents.push(collapsed),
    });

    // Clicking active link does nothing
    listeners.get('link:wallet:click')?.forEach((fn) => fn());
    expect(selected).toEqual([]);

    // Clicking inactive link switches active class and notifies callback
    listeners.get('link:darf:click')?.forEach((fn) => fn());
    expect(selected).toEqual(['darf']);
    expect(linkButtons[0].classList.contains('sidebar-link-active')).toBe(false);
    expect(linkButtons[1].classList.contains('sidebar-link-active')).toBe(true);
    expect(linkButtons[1].getAttribute('aria-selected')).toBe('true');

    // Clicking toggle button expands and then collapses
    listeners.get('toggle:click')?.forEach((fn) => fn());
    expect(sidebarEl.dataset.collapsed).toBe('false');
    expect(toggleAttrs['aria-expanded']).toBe('true');
    expect(collapseEvents).toEqual([false]);

    listeners.get('toggle:click')?.forEach((fn) => fn());
    expect(sidebarEl.dataset.collapsed).toBe('true');
    expect(toggleAttrs['aria-expanded']).toBe('false');
    expect(collapseEvents).toEqual([false, true]);
  });
});
