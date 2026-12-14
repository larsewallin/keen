// Score a company: a ticker, scored from its latest SEC 10-K .
import { href } from '../lib/router.js';
import { Footer, ScoreForm } from '../components/ui.jsx';
import { PRODUCT_NAME } from '../content/product.js';

export default function ScoreCompanyPage() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Score a company</h1>
          <div className="meta">Enter a US-listed company's ticker. {PRODUCT_NAME} reads the annual statements of its latest 10-K from SEC EDGAR and scores it.</div>
        </div>
      </div>
      <section className="card" aria-labelledby="score-h">
        <h2 id="score-h" className="sr-only">Ticker</h2>
        <ScoreForm idPrefix="score" />
        <p className="small muted" style={{ margin: 0 }}>
          No statements, no score: if SEC cannot serve a filing (no 10-K, a foreign filer, a required line missing), {PRODUCT_NAME} says why
          instead of estimating. Sources are listed under <a href={href('/connectors')}>Connectors</a>.
          Every company you score is listed under <a href={href('/files')}>Scored companies</a>.
        </p>
      </section>
      <Footer />
    </>
  );
}
