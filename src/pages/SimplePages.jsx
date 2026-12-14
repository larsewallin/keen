// Short pages: Connectors and Not found. (About is AboutPage.jsx.)
import { href } from '../lib/router.js';
import { CONNECTORS } from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { Footer, Notice } from '../components/ui.jsx';

export function ConnectorsPage() {
  const card = (c, pill, extra) => (
    <section className="card" aria-labelledby={`conn-${pill}`}>
      <div className="card-head"><h2 id={`conn-${pill}`}>{c.name}</h2><span className={`pill pill-${pill === 'sec' ? 'agreed' : 'filed'}`}>{c.status}</span></div>
      <p style={{ margin: 0 }}>{fill(c.text)}</p>
      <p className="small muted" style={{ margin: 0 }}>{fill(c.detail)} <a href={href('/docs/sources')}>Data sources and limits</a></p>
      {extra}
    </section>
  );
  return (
    <>
      <div className="page-head"><div><h1>Connectors</h1><div className="meta">{fill(CONNECTORS.intro)}</div></div></div>
      <div className="two-col">
        {card(CONNECTORS.sec, 'sec', <p className="small" style={{ margin: 0 }}>In use for every company you score.</p>)}
      </div>
      <section className="card" aria-labelledby="conn-soon">
        <div className="card-head"><h2 id="conn-soon">{CONNECTORS.comingSoonTitle}</h2></div>
        <p className="small muted" style={{ margin: 0 }}>{CONNECTORS.comingSoonIntro}</p>
        <ul className="soon-list">
          {CONNECTORS.comingSoon.map(([name, line]) => (
            <li key={name}><span className="soon-name">{name}</span><span className="soon-line">{line}</span><span className="pill pill-filed">Coming soon</span></li>
          ))}
        </ul>
      </section>
      <Footer />
    </>
  );
}

export function NotFoundPage({ path }) {
  return (
    <>
      <div className="page-head"><div><h1>Page not found</h1></div></div>
      <Notice kind="info"><p style={{ margin: 0 }}>Nothing at <code>{path}</code>. Go to <a href={href('/files')}>Scored companies</a> or <a href={href('/score')}>score a company</a>.</p></Notice>
    </>
  );
}
