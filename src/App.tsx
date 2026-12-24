import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { CARTRIDGE_REGISTRY } from './registry';
import { TECHFORCE_APPLY_URL } from '../packages/arcade-sdk';
import PaperworkGame from './games/paperwork/PaperworkGame';
import DeficitZeroGame from './games/deficit-zero/DeficitZeroGame';

const TreasuryRunGame = lazy(() => import('./games/treasury-run/TreasuryRunGame'));

type RoutePath = '/treasury-run' | '/' | '/paperwork' | '/deficit-zero' | '/submit';

function normalizeRoute(pathname: string): RoutePath {
  if (pathname.startsWith('/paperwork')) return '/paperwork';
  if (pathname.startsWith('/deficit-zero')) return '/deficit-zero';
  if (pathname.startsWith('/treasury-run')) return '/treasury-run';
  if (pathname.startsWith('/submit')) return '/submit';
  return '/';
}

export function App() {
  const [route, setRoute] = useState<RoutePath>(() => normalizeRoute(window.location.pathname));

  useEffect(() => {
    const onPop = () => setRoute(normalizeRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (next: RoutePath) => {
    if (window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
    setRoute(next);
    window.scrollTo(0, 0);
  };

  if (route === '/paperwork' || route === '/deficit-zero' || route === '/treasury-run') {
    const activeTitle = route === '/treasury-run' ? 'FORM TF-03 // TREASURY RUN'
      : route === '/paperwork' ? 'FORM TF-01 // UNIVERSAL PAPERWORK' : 'FORM TF-02 // DEFICIT ZERO';
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
        <nav className={route === '/treasury-run' ? 'treasury-nav' : undefined}
          style={{
            background: '#faf8f3',
            borderBottom: '1.5px solid #141414',
            padding: '8px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            zIndex: 60,
          }}
        >
          <button
            className="mini-btn"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => navigate('/')}
          >
            <ArrowLeft size={13} /> ARCADE INDEX
          </button>

          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', color: '#59554d' }}>
            {activeTitle}
          </span>

          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <button className="mini-btn" onClick={() => navigate('/submit')}>
              SUBMIT CARTRIDGE
            </button>
            <a
              href={TECHFORCE_APPLY_URL}
              target="_blank"
              rel="noreferrer"
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#c8372d',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
              }}
            >
              TECHFORCE.GOV <ArrowUpRight size={13} />
            </a>
          </div>
        </nav>

        <div style={{ flex: 1 }}>
          {route === '/treasury-run' ? (
            <Suspense fallback={<p role="status">Loading Treasury Run…</p>}>
              <TreasuryRunGame />
            </Suspense>
          ) : route === '/paperwork' ? <PaperworkGame /> : <DeficitZeroGame />}
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', padding: '24px 24px 56px', maxWidth: 1120, margin: '0 auto' }}>
      {/* EDITORIAL MASTHEAD */}
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: 16,
          flexWrap: 'wrap',
          paddingBottom: 14,
          borderBottom: '2px solid #141414',
          marginBottom: 28,
        }}
      >
        <div style={{ cursor: 'pointer' }} onClick={() => navigate('/')}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: '#c8372d', letterSpacing: '0.1em' }}>
            U.S. TECH FORCE // PUBLIC SOFTWARE CATALOG
          </div>
          <h1 className="font-display" style={{ fontSize: 28, fontWeight: 700, color: '#141414', marginTop: 2 }}>
            Tech Force Arcade
          </h1>
        </div>

        <nav style={{ display: 'flex', gap: 18, alignItems: 'center', fontSize: 12, fontWeight: 600 }}>
          <button
            onClick={() => navigate('/')}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontFamily: 'inherit',
              fontSize: 12,
              fontWeight: 700,
              color: route === '/' ? '#141414' : '#59554d',
              borderBottom: route === '/' ? '2px solid #c8372d' : '2px solid transparent',
              paddingBottom: 2,
            }}
          >
            Games ({CARTRIDGE_REGISTRY.length})
          </button>
          <button
            onClick={() => navigate('/submit')}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontFamily: 'inherit',
              fontSize: 12,
              fontWeight: 700,
              color: route === '/submit' ? '#141414' : '#59554d',
              borderBottom: route === '/submit' ? '2px solid #c8372d' : '2px solid transparent',
              paddingBottom: 2,
            }}
          >
            Submit Cartridge
          </button>
          <a
            href={TECHFORCE_APPLY_URL}
            target="_blank"
            rel="noreferrer"
            style={{
              color: '#c8372d',
              textDecoration: 'none',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
            }}
          >
            techforce.gov <ArrowUpRight size={13} />
          </a>
        </nav>
      </header>

      {route === '/' ? (
        <>
          {/* EDITORIAL INTRO */}
          <section
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.5fr) minmax(240px, 0.7fr)',
              gap: 24,
              alignItems: 'end',
              paddingBottom: 28,
              borderBottom: '1px solid #c8c1b4',
              marginBottom: 28,
            }}
          >
            <div>
              <h2 className="font-display" style={{ fontSize: 38, fontWeight: 700, color: '#141414', marginBottom: 12 }}>
                Browser games about modernizing the federal machine.
              </h2>
              <p style={{ fontSize: 13.5, color: '#59554d', lineHeight: 1.65, maxWidth: 620 }}>
                Play strategy and simulation games built around real infrastructure bottlenecks — or
                contribute your own TypeScript or Rust/WASM cartridge via Pull Request.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button className="click-btn" onClick={() => navigate('/paperwork')}>
                Play Universal Paperwork
              </button>
              <div style={{ fontSize: 11, color: '#59554d', textAlign: 'center' }}>
                No sign-in · Auto-saves locally
              </div>
            </div>
          </section>

          {/* CLEAN 3-COLUMN CATALOG */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
              gap: 20,
            }}
          >
            {CARTRIDGE_REGISTRY.map((g, idx) => (
              <article
                key={g.slug}
                className="form-sheet"
                style={{ padding: 0, display: 'flex', flexDirection: 'column' }}
              >
                <div style={{ borderBottom: '1.5px solid #141414', height: 176, overflow: 'hidden', background: '#141414' }}>
                  <img
                    src={g.bannerImage}
                    alt={g.title}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                </div>

                <div style={{ padding: 16, display: 'flex', flexDirection: 'column', flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 10.5,
                      fontWeight: 700,
                      color: '#59554d',
                      marginBottom: 8,
                    }}
                  >
                    <span>NO. 0{idx + 1}</span>
                    <span>{g.tags[0]}</span>
                  </div>

                  <h3 className="font-display" style={{ fontSize: 21, fontWeight: 700, color: '#141414', marginBottom: 8 }}>
                    {g.title}
                  </h3>
                  <p style={{ fontSize: 12.5, color: '#59554d', lineHeight: 1.55, marginBottom: 18, flex: 1 }}>
                    {g.tagline}
                  </p>

                  {g.author !== 'U.S. Tech Force' && <p style={{ fontSize: 12, marginBottom: 12 }}>By {g.author}</p>}
                  <button
                    className="buy-btn"
                    style={{ textAlign: 'center', fontWeight: 700, fontSize: 12 }}
                    onClick={() => navigate(`/${g.slug}` as RoutePath)}
                  >
                    LAUNCH CARTRIDGE →
                  </button>
                </div>
              </article>
            ))}

            {/* OPEN CONTRIBUTOR SLOT */}
            <article
              className="form-sheet"
              style={{
                background: '#eae5da',
                borderStyle: 'dashed',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: 18,
              }}
            >
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#c8372d', marginBottom: 8 }}>
                  NO. 04 · OPEN SLOT
                </div>
                <h3 className="font-display" style={{ fontSize: 21, fontWeight: 700, color: '#141414', marginBottom: 8 }}>
                  Submit a Cartridge
                </h3>
                <p style={{ fontSize: 12.5, color: '#59554d', lineHeight: 1.6, marginBottom: 16 }}>
                  Build a civic-tech game in TypeScript or Rust/WebAssembly (Macroquad), add a{' '}
                  <code>cartridge.json</code>, and open a Pull Request to list it here.
                </p>
                <div style={{ fontSize: 11.5, color: '#141414', lineHeight: 1.8, borderTop: '1px solid #c8c1b4', paddingTop: 10 }}>
                  <div>• <code>templates/typescript-cartridge</code></div>
                  <div>• <code>templates/rust-wasm-cartridge</code></div>
                  <div>• <code>packages/arcade-sdk</code></div>
                </div>
              </div>

              <button
                className="buy-btn"
                style={{ textAlign: 'center', fontWeight: 700, fontSize: 12, marginTop: 18 }}
                onClick={() => navigate('/submit')}
              >
                READ CARTRIDGE SPEC →
              </button>
            </article>
          </div>
        </>
      ) : (
        /* CONTRIBUTOR SPEC (/submit) */
        <section className="form-sheet" style={{ padding: 24 }}>
          <div className="form-header">
            <span>CONTRIBUTOR SPECIFICATION</span>
            <span>TYPESCRIPT · RUST / WASM</span>
          </div>

          <h2 className="font-display" style={{ fontSize: 26, fontWeight: 700, marginBottom: 10 }}>
            Publish a cartridge in 5 minutes
          </h2>
          <p style={{ fontSize: 13, color: '#59554d', lineHeight: 1.65, marginBottom: 20, maxWidth: 720 }}>
            Each game lives in its own folder and registers a manifest in <code>src/registry.ts</code>.
            The host provides routing, high-score persistence via <code>packages/arcade-sdk</code>,
            and the <code>techforce.gov</code> CTA.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, marginBottom: 20 }}>
            <div className="stat-box" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#141414', marginBottom: 8 }}>
                A. TYPESCRIPT / REACT / CANVAS
              </div>
              <pre style={{ fontSize: 11.5, color: '#141414', overflowX: 'auto', lineHeight: 1.55 }}>
{`cp -r templates/typescript-cartridge \\
  src/games/my-game
# Register in src/registry.ts
npm run dev`}
              </pre>
            </div>

            <div className="stat-box" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#c8372d', marginBottom: 8 }}>
                B. RUST → WEBASSEMBLY (MACROQUAD)
              </div>
              <pre style={{ fontSize: 11.5, color: '#141414', overflowX: 'auto', lineHeight: 1.55 }}>
{`cd templates/rust-wasm-cartridge
rustup target add wasm32-unknown-unknown
cargo build --target wasm32-unknown-unknown --release`}
              </pre>
            </div>
          </div>

          <button className="mini-btn" onClick={() => navigate('/')}>
            ← BACK TO CATALOG
          </button>
        </section>
      )}
    </div>
  );
}

export default App;
