import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Spin } from 'antd';
import { SearchController, pagefindModuleUrl, type SearchAPI, type SearchResult } from './search-controller';

export const SEARCH_DEBOUNCE_MS = 300;

export function SearchDialog({label, cancelLabel, pagefindUrl, sample}: {
  label:string; cancelLabel:string;
} & ({pagefindUrl:string; sample?:never} | {pagefindUrl?:never; sample:SearchAPI})) {
  const english = document.documentElement.lang === 'en';
  const text = english ? {loading:'Loading search…',empty:'No results found.',error:'Search is temporarily unavailable.',retry:'Retry',hint:'Search this language'} : {loading:'正在加载搜索…',empty:'没有找到结果。',error:'搜索暂时不可用。',retry:'重试',hint:'搜索当前语言'};
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [status, setStatus] = useState<'idle'|'loading'|'done'|'error'>('idle');
  const [retry, setRetry] = useState(0);
  const controller = useRef(new SearchController(async retry => {
    if (sample) return sample;
    const moduleUrl = pagefindModuleUrl(pagefindUrl, retry, location.origin);
    return import(/* @vite-ignore */ moduleUrl);
  }, document.documentElement.lang, location.href));
  const opener = useRef<HTMLElement | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const closeSearch = () => {controller.current.cancel();setOpen(false);setQuery('');setResults([]);setStatus('idle');};
  const show = (element:HTMLElement | null) => {
    opener.current = element;
    setOpen(true);
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!open && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        show(document.activeElement instanceof HTMLElement ? document.activeElement : null);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown',shortcut);
  }, [open]);
  useEffect(() => {
    controller.current.cancel();
    if (!open || !query.trim()) {setResults([]);setStatus('idle');return;}
    const timer = window.setTimeout(async () => {
      setStatus('loading');
      try {
        const data = await controller.current.search(query.trim());
        if (data === undefined) return;
        setResults(data);setStatus('done');
      } catch {setStatus('error');}
    }, SEARCH_DEBOUNCE_MS);
    return () => {window.clearTimeout(timer);controller.current.cancel();};
  }, [open,query,retry]);
  return <>
    <Button id="search-trigger" type="text" className="command-search-trigger" aria-label={label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls="command-search-dialog" aria-keyshortcuts="Meta+K Control+K"
      icon={<i className="fas fa-search fa-fw" aria-hidden="true"/>} onClick={event => show(event.currentTarget)}>
      {!sample && <span className="command-search-placeholder">{label}</span>}
      {!sample && <kbd className="command-search-shortcut" aria-hidden="true">
        <span className="command-search-shortcut-mac">⌘</span><span className="command-search-shortcut-other">Ctrl</span>K
      </kbd>}
    </Button>
    <Modal open={open} title={label} footer={null} onCancel={closeSearch} keyboard destroyOnHidden width="min(42rem, calc(100vw - 2rem))"
    closeIcon={<span aria-label={cancelLabel}>×</span>}
    afterClose={() => opener.current?.focus()}
    afterOpenChange={value => {if(value) document.getElementById('search-input')?.focus();}}>
    <div id="command-search-dialog">
      <Input id="search-input" type="search" autoComplete="off" aria-label={label} aria-controls="search-results" placeholder={`${label}…`} value={query}
        onChange={event => {controller.current.cancel();setResults([]);setStatus('idle');setQuery(event.target.value);}}
        onKeyDown={event => {
          if(event.key === 'Escape'){event.preventDefault();closeSearch();}
          if(event.key === 'ArrowDown'){event.preventDefault();resultsRef.current?.querySelector<HTMLAnchorElement>('a')?.focus();}
          if(event.key === 'Enter' && !event.nativeEvent.isComposing){event.preventDefault();resultsRef.current?.querySelector<HTMLAnchorElement>('a')?.click();}
        }}/>
      <div id="search-results" className="command-search-results" ref={resultsRef} role="list" aria-live="polite" aria-busy={status === 'loading'} style={{maxHeight:'min(60vh, 30rem)',overflowY:'auto',marginTop:16}}
        onKeyDown={event => {
          if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
          event.preventDefault();
          const links = [...resultsRef.current!.querySelectorAll<HTMLAnchorElement>('a')];
          const index = links.findIndex(link => link === document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1);
          if(index < 0) document.getElementById('search-input')?.focus(); else links[Math.min(index,links.length-1)]?.focus();
        }}>
        {results.map(result => <div key={result.url} role="listitem" className="command-search-result"><a href={result.url} onClick={sample ? closeSearch : undefined}>
          <span className="command-search-result-title">{result.meta.title}</span><span className="command-search-result-excerpt" dangerouslySetInnerHTML={{__html:result.excerpt}}/>
        </a></div>)}
      </div>
      <div role="status">{status === 'loading' ? <><Spin size="small"/> {text.loading}</> : status === 'done' && !results.length ? text.empty : null}</div>
      {status === 'error' && <Alert type="error" title={text.error} action={<Button onClick={() => setRetry(value => value + 1)}>{text.retry}</Button>}/>}
      <p>{sample ? '搜索本页示例' : text.hint}</p>
    </div>
    </Modal>
  </>;
}
