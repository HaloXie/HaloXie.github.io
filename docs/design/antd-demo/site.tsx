import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import { DesktopNavigation, MobileNavigation, SiteTheme, LanguageMenu, ThemeMenu, HighlightToggle, useDesktopNavigation, type SidebarGroup } from './site-ui';
import { SearchDialog } from './search';
import { PostPagination } from './post-pagination';

declare global {
  interface Window {
    Theme: { update(mode: string): void; isSystemTheme: boolean; resolvedTheme: string };
    ReadingHighlights?: { takeControl(): { enabled: boolean; setEnabled(value: boolean): void } | undefined };
  }
}

function SiteSidebar({ groups, orgs, source, label, mobileHost }: {
  groups: SidebarGroup[]; orgs?: SidebarGroup; source: HTMLElement; label: string; mobileHost: HTMLElement;
}) {
  const desktop = useDesktopNavigation();
  const [mode, setMode] = useState(() => window.Theme?.isSystemTheme ? 'system' : window.Theme?.resolvedTheme);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('halo.sidebar') === 'collapsed'; }
    catch (error) { console.warn('Sidebar preference unavailable', error); return false; }
  });
  const toggle = () => {
    setCollapsed(!collapsed);
    try { localStorage.setItem('halo.sidebar', collapsed ? 'expanded' : 'collapsed'); }
    catch (error) { console.warn('Sidebar preference unavailable', error); }
  };
  const home = source.querySelector<HTMLAnchorElement>('.site-title')!;
  const avatar = source.querySelector<HTMLImageElement>('#avatar img');
  const modes = [...source.querySelectorAll<HTMLElement>('button[data-theme-mode]')].map(button =>
    ({key:button.dataset.themeMode!, label:button.textContent!.trim()}));
  const contacts = [...source.querySelectorAll<HTMLAnchorElement>('.sidebar-bottom > a')];
  const footer = <>
    {modes.length > 0 && window.Theme && <ThemeMenu modes={modes} label={source.querySelector('#mode-toggle')!.getAttribute('aria-label')!}
      selected={mode} onSelect={key => {window.Theme.update(key); setMode(key);}}/>}
    {contacts.map(link => <Button key={link.href} type="text"
      href={link.getAttribute('href')!} target={link.target} rel={link.rel}
      aria-label={link.getAttribute('aria-label')!} title={link.getAttribute('aria-label')!}
      icon={<i className={link.querySelector('i')!.className} aria-hidden="true"/>}/>)}
  </>;
  if (!desktop) return createPortal(
    <MobileNavigation groups={groups} title={home.textContent!} label={label} orgs={orgs} footer={footer}/>, mobileHost
  );
  return <DesktopNavigation groups={groups} label={label} home={home.href} title={home.textContent!}
    subtitle={source.querySelector('.site-subtitle')?.textContent ?? undefined} avatar={avatar?.src}
    collapsed={collapsed} onToggle={toggle} orgs={orgs} footer={footer}/>;
}

function SiteHighlights({controller, source}: {
  controller: { enabled:boolean; setEnabled(value:boolean):void }; source:HTMLElement;
}) {
  const [enabled, setEnabled] = useState(controller.enabled);
  return <HighlightToggle enabled={enabled} enabledLabel={source.dataset.enabledLabel!} disabledLabel={source.dataset.disabledLabel!}
    onChange={value => {controller.setEnabled(value); setEnabled(value);}}/>;
}

function mountSiteControls() {
  const sidebar = document.getElementById('sidebar');
  const trigger = document.getElementById('sidebar-trigger');
  const actions = document.getElementById('topbar-actions');
  const dialog = document.getElementById('command-search-dialog');
  if (!sidebar || !trigger || !actions || !dialog) return;

  const readGroups = (selector: string): SidebarGroup[] => [...sidebar.querySelectorAll<HTMLUListElement>(selector)].map(list => ({
    label:list.getAttribute('aria-label') ?? undefined,
    links:[...list.querySelectorAll<HTMLAnchorElement>('a.nav-link')].map(link => ({
      href:link.getAttribute('href')!, label:link.querySelector('span')!.textContent!, tag:link.querySelector('.nav-tag')?.textContent ?? undefined,
      current:link.parentElement!.classList.contains('active'), icon:link.querySelector('i')?.className,
      image:link.querySelector('img')?.src, external:link.target === '_blank'
    }))
  }));
  const language = actions.querySelector('.language-switcher');
  const languages = [...actions.querySelectorAll<HTMLAnchorElement>('a.language-link')].map(link => ({
    href:link.getAttribute('href')!, language:link.hreflang, preference:link.dataset.languagePreference,
    label:link.querySelector('span')!.textContent!.trim(), current:link.getAttribute('aria-current') === 'page'
  }));
  const languageLabel = language?.getAttribute('aria-label') || 'Language';
  const highlight = actions.querySelector<HTMLElement>('[data-reading-highlights-toggle]');
  const controller = highlight && window.ReadingHighlights?.takeControl?.();
  const postList = document.getElementById('post-list');
  const pagination = document.getElementById('post-pagination');
  const nextPage = pagination?.querySelector<HTMLAnchorElement>('[rel="next"]')?.href;
  const mobileHost = document.createElement('span');
  mobileHost.style.display = 'contents';
  trigger.replaceWith(mobileHost);

  // Portals share one theme and one set of observers while Jekyll owns the page layout.
  document.documentElement.dataset.searchUi = 'antd';
  dialog.remove();
  actions.replaceChildren();
  if (postList && pagination && nextPage) pagination.querySelector('[rel="next"]')?.remove();
  createRoot(sidebar.parentElement!).render(<SiteTheme>
    <SiteSidebar groups={readGroups('nav > ul')} orgs={readGroups('.sidebar-orgs > ul')[0]} source={sidebar} label={trigger.getAttribute('aria-label')!} mobileHost={mobileHost}/>
    {createPortal(<>
      {highlight && controller && <SiteHighlights controller={controller} source={highlight}/>}
      {languages.length > 0 && <nav className="language-switcher" aria-label={languageLabel} data-ui="antd">
        <LanguageMenu links={languages} label={languageLabel}/>
      </nav>}
      <SearchDialog pagefindUrl={dialog.dataset.pagefindUrl!} label={dialog.getAttribute('aria-label')!}
        cancelLabel={dialog.querySelector('#search-cancel')!.getAttribute('aria-label')!}/>
    </>, actions)}
    {postList && pagination && nextPage && createPortal(
      <PostPagination list={postList} navigation={pagination} firstUrl={nextPage}/>, pagination
    )}
  </SiteTheme>);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountSiteControls, {once:true});
else mountSiteControls();
