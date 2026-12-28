import { useState } from 'react';
import type { BuildInfo } from '../data/data.ts';
import { BuildContext } from './BuildContext.ts';
import { HoverProvider } from './Hover.tsx';
import { ModulePage } from './ModuleView.tsx';
import { Overview } from './Overview.tsx';
import { RefsView } from './RefsView.tsx';
import { href, navigate, parseRoute, useHash } from './router.ts';
import { SearchView } from './SearchView.tsx';

function HeaderSearch() {
  const [text, setText] = useState('');
  return (
    <form className="header-search" onSubmit={(e) => { e.preventDefault(); if (text.trim()) navigate(href.search(text)); }}>
      <input value={text} placeholder="Search" onChange={(e) => setText(e.target.value)} />
    </form>
  );
}

export function App({ build }: { build: BuildInfo }) {
  const route = parseRoute(useHash());
  let body;
  switch (route.view) {
    case 'overview': body = <Overview />; break;
    case 'module':
    case 'decl': body = <ModulePage route={route} />; break;
    case 'search': body = <SearchView q={route.q} kinds={route.in} />; break;
    case 'refs': body = <RefsView name={route.name} />; break;
    case 'notFound': body = <p className="error page">No page at {route.hash}.</p>; break;
  }
  return (
    <BuildContext value={build}>
      <HoverProvider>
        <header className="top">
          <a className="home" href={href.overview()}>{build.projectName}</a>
          {route.view !== 'search' && <HeaderSearch />}
        </header>
        <main>{body}</main>
      </HoverProvider>
    </BuildContext>
  );
}
