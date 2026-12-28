import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Button, ConfigProvider, Drawer, Dropdown, Flex, Layout, Menu, theme, type MenuProps } from 'antd';

export type SidebarLink = { href: string; label: string; tag?: string; current: boolean; icon?: string; image?: string; external?: boolean };
export type SidebarGroup = { label?: string; links: SidebarLink[] };

// Base remains the only production source of colors and typography.
function readTheme() {
  const style = getComputedStyle(document.documentElement);
  const value = (name: string) => style.getPropertyValue(name).trim();
  return {
    algorithm: style.colorScheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      fontFamily:value('--font-ui'), fontFamilyCode:value('--font-mono'), fontSize:parseFloat(style.fontSize),
      colorPrimary:value('--accent'), colorTextLightSolid:value('--accent-contrast'),
      colorSuccess:value('--success'), colorWarning:value('--warning'),
      colorText:value('--ink'), colorTextHeading:value('--ink-strong'), colorTextSecondary:value('--ink-muted'),
      colorBgContainer:value('--surface'), colorBgElevated:value('--surface'), colorBgLayout:value('--canvas'),
      colorBorder:value('--border-strong'), colorBorderSecondary:value('--border'),
      colorBgContainerDisabled:value('--surface-soft'), colorTextDisabled:value('--ink-muted'),
      borderRadius:parseFloat(value('--radius-md')) * parseFloat(style.fontSize), controlHeight:40,
      motion:!matchMedia('(prefers-reduced-motion: reduce)').matches
    },
    components: {
      Layout: {lightSiderBg:value('--surface-soft')},
      Menu: {itemHeight:36, itemMarginBlock:2, itemMarginInline:8, iconSize:16, collapsedIconSize:16, iconMarginInlineEnd:16,
        itemBg:'transparent', itemColor:value('--ink'), itemSelectedColor:value('--accent-hover'),
        itemSelectedBg:value('--surface-accent'), itemHoverBg:value('--sidebar-hover-bg')},
      Button: {
        defaultBg:value('--surface'), defaultColor:value('--ink'), defaultBorderColor:value('--border-strong'),
        defaultHoverBg:value('--surface-accent'), defaultHoverColor:value('--accent'), defaultHoverBorderColor:value('--accent'),
        primaryShadow:'none', defaultShadow:'none', primaryColor:value('--accent-contrast')
      }
    }
  };
}

export function SiteTheme({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState(readTheme);
  useEffect(() => {
    const update = () => setConfig(readTheme());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {attributes:true, attributeFilter:['data-bs-theme', 'data-theme', 'lang']});
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    scheme.addEventListener('change', update);
    motion.addEventListener('change', update);
    return () => {observer.disconnect();scheme.removeEventListener('change',update);motion.removeEventListener('change',update);};
  }, []);
  return <ConfigProvider button={{autoInsertSpace:false}} theme={config}>{children}</ConfigProvider>;
}

type LanguageLink = { language: string; label: string; current: boolean; href?: string; preference?: string };

// 菜单关掉时，焦点还在菜单里就还给打开它的按钮；用户已经点到别处则不抢。
function returnFocus(button: HTMLButtonElement | null) {
  if (document.activeElement?.closest('.ant-dropdown')) button?.focus({preventScroll:true});
}

export function LanguageMenu({links, label, onSelect}: {
  links: LanguageLink[]; label: string; onSelect?: (language:string) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return <Dropdown trigger={['click']} open={open} onOpenChange={next => {setOpen(next);if(!next) returnFocus(button.current);}} autoFocus menu={{
    selectedKeys:links.filter(link => link.current).map(link => link.language),
    onClick:({key}) => onSelect?.(key),
    items:links.map(link => ({key:link.language, label:link.href ?
      <a href={link.href} lang={link.language} hrefLang={link.language} data-language-preference={link.preference}
        aria-current={link.current ? 'page' : undefined}>{link.label}</a> : link.label}))
  }}>
    <Button ref={button} type="text" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
      onKeyDown={event => {if(event.key === 'ArrowDown'){event.preventDefault();setOpen(true);}}}
      icon={<i className="fas fa-language" aria-hidden="true"/>}/>
  </Dropdown>;
}

export function ThemeMenu({modes, label, selected, onSelect}: {
  modes: {key: string; label: string}[]; label: string; selected: string; onSelect: (mode:string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  return <Dropdown trigger={['click']} onOpenChange={open => {if(!open) returnFocus(button.current);}} autoFocus
    menu={{selectedKeys:[selected],items:modes,onClick:({key}) => onSelect(key)}}>
    <Button ref={button} type="text" id="mode-toggle" aria-label={label} title={label} aria-haspopup="menu"
      icon={<i className={selected === 'dark' ? 'fa-regular fa-moon' : selected === 'light' ? 'fa-regular fa-sun' : 'fa-solid fa-display'} aria-hidden="true"/>}/>
  </Dropdown>;
}

export function HighlightToggle({enabled, onChange, enabledLabel, disabledLabel}: {
  enabled:boolean; onChange:(value:boolean) => void; enabledLabel:string; disabledLabel:string;
}) {
  const label = enabled ? enabledLabel : disabledLabel;
  return <Button type="text" id="reading-highlights-toggle" className="topbar-reading-highlights-toggle" data-reading-highlights-toggle
    data-enabled-label={enabledLabel} data-disabled-label={disabledLabel} data-reading-highlights-ready=""
    aria-pressed={enabled} aria-label={label} title={label} icon={<i className="fas fa-highlighter" aria-hidden="true"/>}
    onClick={() => onChange(!enabled)}/>;
}

// 组名和间距的样式与首屏的静态侧栏共用，见 jekyll-theme-chirpy.scss 的“侧栏”一节。
function NavigationMenu({groups, label, collapsed, close}: {groups: SidebarGroup[]; label: string; collapsed?: boolean; close?: () => void}) {
  const item = (link: SidebarLink) => ({
    key:link.href, title:collapsed ? link.label : undefined,
    icon:link.image ? <img src={link.image} width={24} height={24} alt=""/> : <i className={link.icon} aria-hidden="true"/>,
    label:<a href={link.href} aria-current={link.current ? 'page' : undefined} onClick={close}
      {...link.external && {target:'_blank', rel:'noopener noreferrer'}}>{link.label}{link.tag && <small className="nav-tag">{link.tag}</small>}</a>
  });
  return <Menu mode="inline" inlineIndent={14} aria-label={label} style={{borderInlineEnd:0}}
    selectedKeys={groups.flatMap(group => group.links).filter(link => link.current).map(link => link.href)}
    tooltip={{color:'var(--ink-strong)', styles:{container:{color:'var(--canvas)'}}}}
    items={groups.flatMap((group): NonNullable<MenuProps['items']> => group.label ?
      [{type:'group', key:group.label, label:group.label, children:group.links.map(item)}] : group.links.map(item))}/>;
}

type NavigationProps = { groups: SidebarGroup[]; title: string; label: string; orgs?: SidebarGroup; footer?: React.ReactNode };

export function DesktopNavigation({ groups, label, title, home, avatar, subtitle, collapsed, onToggle, orgs, footer }: NavigationProps & {
  home: string; avatar?: string; subtitle?: string; collapsed: boolean; onToggle: () => void;
}) {
  const en = document.documentElement.lang === 'en';
  const action = collapsed ? (en ? 'Expand navigation' : '展开导航') : (en ? 'Collapse navigation' : '收起导航');
  return <Layout.Sider id="site-sidebar" aria-label={label} theme="light" width="var(--desktop-sidebar-width)"
    collapsible collapsed={collapsed} collapsedWidth={64} trigger={null}>
    <header className="profile-wrapper">
      <a id="avatar" href={home} aria-label={title}><Avatar src={avatar}>{title[0]}</Avatar></a>
      {!collapsed && <><a className="site-title" href={home}>{title}</a><p className="site-subtitle">{subtitle}</p></>}
    </header>
    <Button type="text" className="sidebar-toggle" aria-label={action} title={action} aria-expanded={!collapsed}
      onClick={onToggle} icon={<i className={collapsed ? 'fas fa-angles-right' : 'fas fa-angles-left'} aria-hidden="true"/>}/>
    <div className="sidebar-nav"><NavigationMenu groups={groups} label={label} collapsed={collapsed}/></div>
    {orgs && <div className="sidebar-orgs"><NavigationMenu groups={[{links:orgs.links}]} label={orgs.label ?? label} collapsed={collapsed}/></div>}
    {footer && <div className="sidebar-bottom">{footer}</div>}
  </Layout.Sider>;
}

const desktopNavigation = matchMedia('(min-width: 850px)');

export function useDesktopNavigation() {
  const [wide, setWide] = useState(desktopNavigation.matches);
  useEffect(() => {
    const update = () => setWide(desktopNavigation.matches);
    desktopNavigation.addEventListener('change', update);
    return () => desktopNavigation.removeEventListener('change', update);
  }, []);
  return wide;
}

export function MobileNavigation({groups, title, label, orgs, footer}: NavigationProps) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    // With reduced motion the drawer can close before its focus trap is released.
    requestAnimationFrame(() => document.getElementById('sidebar-trigger')?.focus({preventScroll:true}));
  };
  return <><Button type="text" id="sidebar-trigger" aria-label={label} aria-expanded={open} aria-controls="site-mobile-navigation"
    icon={<i className="fas fa-bars fa-fw" aria-hidden="true"/>} onClick={() => setOpen(true)}/>
    <Drawer title={title} placement="left" open={open} onClose={close} size="min(300px, 85vw)" styles={{body:{display:'flex', flexDirection:'column', justifyContent:'space-between', padding:'var(--space-2) 0'}}}
      footer={footer && <Flex align="center" justify="space-between">{footer}</Flex>}>
      <nav id="site-mobile-navigation" aria-label={label}><NavigationMenu groups={groups} label={label} close={() => setOpen(false)}/></nav>
      {orgs && <div className="sidebar-orgs"><NavigationMenu groups={[{links:orgs.links}]} label={orgs.label ?? label}/></div>}
    </Drawer></>;
}
