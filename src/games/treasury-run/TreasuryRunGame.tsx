import { memo, useEffect, useRef, useState } from 'react';
import { Camera, Maximize, Package, Pause, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { getArcadeHighScore, reportArcadeScore, TECHFORCE_APPLY_URL } from '../../../packages/arcade-sdk';
import { DROPS_PER_DELIVERY, DROP_BONUS_SECONDS, DrivingGame } from './engine';
import type { DriveMode } from './engine';
import { DROP_SITES, RAMPS, ROADS, clamp, headingOf, length, sub } from './map';
import type { DropSite, Vec2 } from './map';
import { GameInput } from './input';
import type { InputActions } from './input';
import { MotorAudio } from './audio';
import { TreasuryWorld } from './world';
import './treasury.css';

const slug = 'treasury-run';
const toPoints = (path: Vec2[]) => path.map(({ x, z }) => x.toFixed(1) + ',' + z.toFixed(1)).join(' ');
const streets = ROADS.map(road => ({ name: road.name, dirt: road.surface === 'dirt', points: toPoints(road.points) }));
const mapRange = 380;
const format = (seconds: number) => seconds.toFixed(1) + 's';
const bindings = [
  ['Steer', 'A / D or ← →', 'Left stick'],
  ['Accelerate', 'W or ↑', 'RT'],
  ['Brake / reverse', 'S or ↓', 'LT'],
  ['Handbrake', 'Space', 'B'],
  ['Boost', 'Shift', 'A / RB'],
  ['Camera', 'C', 'X'],
  ['Start delivery', 'F', 'D-pad up'],
  ['Look back', 'Q', 'LB'],
  ['Orbit', '—', 'Right stick'],
  ['Recover', 'R', 'Y'],
  ['Pause', 'P / Esc', 'Menu'],
  ['Resume / retry', 'Enter', 'A'],
  ['Back to title', 'B', 'B'],
  ['Sound', 'M', '—'],
];

const StreetMap = memo(function StreetMap() {
  return <>
    <rect x="-73" y="-44" width="146" height="98" fill="#928c80" />
    {streets.map(({ name, dirt, points }) => (
      <polyline key={name} points={points} fill="none" stroke={dirt ? '#a98f63' : '#141414'} strokeWidth={dirt ? 15 : 24} strokeLinejoin="round" />
    ))}
    {RAMPS.map(({ x, z }) => <rect key={x + ':' + z} x={x - 11} y={z - 11} width="22" height="22" fill="#d49a3a" />)}
    {DROP_SITES.map(({ name, x, z }) => <circle key={name} cx={x} cy={z} r="17" fill="#fff" stroke="#141414" strokeWidth="8" />)}
  </>;
});

function MapView({ position, heading, drops, route }: { position: Vec2; heading: number; drops: DropSite[]; route: Vec2[] }) {
  const { x, z } = position;
  return (
    <svg className="tr-map" viewBox={[x - mapRange, z - mapRange, mapRange * 2, mapRange * 2].join(' ')} aria-label="District map and delivery stops">
      <StreetMap />
      {route.length > 1 && <polyline points={toPoints(route)} fill="none" stroke="#c8372d" strokeWidth="15" strokeLinejoin="round" />}
      {drops.map(drop => (
        <circle key={drop.name} cx={clamp(drop.x, x - mapRange + 34, x + mapRange - 34)} cy={clamp(drop.z, z - mapRange + 34, z + mapRange - 34)}
          r="30" fill="#c8372d" stroke="white" strokeWidth="9" />
      ))}
      <path transform={`translate(${x} ${z}) rotate(${heading * 180 / Math.PI})`}
        d="M0 -46L30 34L0 20L-30 34Z" fill="#166534" stroke="white" strokeWidth="9" />
    </svg>
  );
}

function snapshot(game: DrivingGame) {
  const { phase, mode, position, heading, mph, gear, bonds, score, elapsed, timeRemaining, countdown, delivered,
    boostReserve, area, drops, route, target } = game;
  return { phase, mode, position, heading, mph, gear, bonds, score, elapsed, timeRemaining, countdown, delivered,
    boostReserve, area, drops, route, target };
}

type Controls = InputActions & {
  help: () => void;
  retry: () => void;
  roam: () => void;
  touch: GameInput['touch'];
};

export default function TreasuryRunGame() {
  const surface = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const controls = useRef<Controls | null>(null);
  const [hud, setHud] = useState(() => snapshot(new DrivingGame()));
  const [camera, setCamera] = useState('chase');
  const [muted, setMuted] = useState(true);
  const [help, setHelp] = useState(false);
  const [controller, setController] = useState('');
  const [notice, setNotice] = useState('');
  const [best, setBest] = useState(() => getArcadeHighScore(slug));
  const [error, setError] = useState('');

  useEffect(() => {
    if (error) return;
    const host = viewport.current!;
    const game = new DrivingGame();
    let world: TreasuryWorld;
    try {
      world = new TreasuryWorld(host, game);
    } catch {
      const failure = requestAnimationFrame(() => {
        setError('Enable hardware acceleration and open this page in a WebGL 2 browser.');
      });
      return () => cancelAnimationFrame(failure);
    }
    const audio = new MotorAudio();

    let showingHelp = false;
    let frame = 0;
    let previous = performance.now();
    let refreshAt = 0;
    let noticeUntil = 0;
    let dirty = true;
    let slowFrames = 0;
    function notify(message: string) {
      setNotice(message);
      noticeUntil = performance.now() + 1600;
    }
    function toggleHelp(open: boolean) {
      showingHelp = open;
      setHelp(open);
    }
    function focus() {
      surface.current?.focus({ preventScroll: true });
      previous = performance.now();
      void audio.unlock();
    }
    function start(mode: DriveMode) {
      toggleHelp(false);
      setNotice('');
      game.start(mode);
      world.resetCamera();
      focus();
    }
    function suspend() {
      game.pause();
      input.clear();
      audio.update(game);
      setHud(snapshot(game));
    }
    function resume() {
      toggleHelp(false);
      game.togglePause();
      focus();
    }
    function dispatch() {
      if (showingHelp || game.mode === 'delivery' && game.phase !== 'finished') return;
      if (game.phase === 'title') start('delivery');
      else if (game.phase === 'driving') {
        game.dispatch();
        focus();
      }
    }
    function retry() {
      if (game.mode === 'delivery') game.retryDelivery();
      else game.start();
      toggleHelp(false);
      world.resetCamera();
      focus();
    }
    function primary() {
      if (showingHelp) toggleHelp(false);
      else if (game.phase === 'title') start('free');
      else if (game.phase === 'finished') retry();
      else if (game.phase === 'paused') resume();
    }
    const actions: InputActions = {
      primary,
      pause() {
        if (showingHelp) toggleHelp(false);
        else if (game.phase === 'paused') resume();
        else suspend();
      },
      back() {
        if (showingHelp) toggleHelp(false);
        else if (game.phase === 'paused' || game.phase === 'finished') {
          game.toTitle();
          setNotice('');
        }
      },
      camera() {
        if (showingHelp) return;
        if (game.phase === 'title') start('delivery');
        else {
          world.cycleCamera();
          setCamera(world.cameraMode);
          dirty = true;
        }
      },
      recover() {
        if (game.phase !== 'driving') return;
        game.recover();
        world.resetCamera();
      },
      mute() {
        audio.toggle();
        setMuted(audio.muted);
      },
      delivery: dispatch,
      disconnected: suspend,
      suspended: suspend,
    };
    const input = new GameInput(actions);
    controls.current = {
      ...actions, touch: input.touch, retry,
      roam() {
        game.roam();
        focus();
      },
      help() {
        suspend();
        toggleHelp(!showingHelp);
      },
    };

    function tick(now: number) {
      if (refreshAt === 0) {
        setMuted(audio.muted);
        setCamera(world.cameraMode);
      }
      const dt = Math.max(0, Math.min((now - previous) / 1000, 0.25));
      previous = now;
      const state = input.poll();
      // Keep the race clock and physics together across slow frames.
      for (let remaining = dt; remaining > 0; remaining -= 0.05) game.step(remaining, state);
      const events = game.drainEvents();
      for (const event of events) {
        audio.play(event);
        const penalty = game.mode === 'delivery' ? ' −2s' : '';
        switch (event.type) {
          case 'collision': notify('Collision' + penalty); break;
          case 'recovered': notify('Recovered' + penalty); break;
          case 'bond': notify('Bond +10,000'); break;
          case 'dispatch': notify(DROPS_PER_DELIVERY + ' drops · any order, any route'); break;
          case 'drop': notify(event.name + ' delivered +' + DROP_BONUS_SECONDS + 's'); break;
          case 'landed': notify('Air ' + format(event.airtime)); break;
          case 'finish':
            if (game.delivered) {
              reportArcadeScore(slug, game.score);
              setBest(getArcadeHighScore(slug));
            }
            break;
        }
      }
      if (noticeUntil && now >= noticeUntil) {
        setNotice('');
        noticeUntil = 0;
      }
      if (dirty || game.phase !== 'paused' && game.phase !== 'finished') {
        if (dt > 0.045) slowFrames++;
        else slowFrames = 0;
        if (slowFrames === 8) {
          world.reduceQuality();
          slowFrames = 0;
        }
        world.update(game, dt, now / 1000, state);
        dirty = false;
      }
      audio.update(game);
      if (now >= refreshAt || events.length) {
        setHud(snapshot(game));
        setController(input.controllerName);
        refreshAt = now + 65;
      }
      frame = requestAnimationFrame(tick);
    }
    world.onResize = () => { dirty = true; };
    const canvas = world.renderer.domElement;
    function lost(event: Event) {
      event.preventDefault();
      setError('The graphics context was lost. Restart the cartridge to reconnect.');
    }
    canvas.addEventListener('webglcontextlost', lost);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', lost);
      controls.current = null;
      input.dispose();
      audio.dispose();
      world.dispose();
    };
  }, [error]);

  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await surface.current!.requestFullscreen();
    } catch {
      setNotice('Fullscreen unavailable');
      setTimeout(() => setNotice(''), 2000);
    }
  }

  const { phase, mode } = hud;
  const active = phase === 'driving' || phase === 'countdown';
  const timed = mode === 'delivery';
  const { target } = hud;
  const offset = target ? sub(target, hud.position) : null;
  const touchButton = (label: string, values: Partial<GameInput['touch']>) => (
    <button onPointerDown={event => {
      event.currentTarget.setPointerCapture(event.pointerId);
      Object.assign(controls.current!.touch, values);
    }} onLostPointerCapture={() => {
      const touch = controls.current?.touch;
      if (!touch) return;
      for (const [key, value] of Object.entries(values)) {
        if (touch[key as keyof typeof touch] === value) {
          Object.assign(touch, { [key]: typeof value === 'number' ? 0 : false });
        }
      }
    }}>{label}</button>
  );

  return (
    <main className="tr" ref={surface} tabIndex={-1} aria-label="Treasury Run">
      <div className="tr-viewport" ref={viewport} />
      {error ? <section className="tr-sheet">
        <h2>Graphics unavailable</h2><p>{error}</p>
        <button onClick={() => { setHelp(false); setNotice(''); setError(''); }}>Restart cartridge</button>
      </section> : <>
        <header className="tr-tools" onClick={() => { if (active) surface.current?.focus(); }}>
          {active && <>
            <button onClick={() => controls.current?.pause()}><Pause /> Pause</button>
            <button onClick={() => controls.current?.camera()}><Camera /> {camera}</button>
            <button onClick={() => controls.current?.recover()}><RotateCcw /> Recover</button>
            {!timed && <button onClick={() => controls.current?.delivery()}><Package /> Deliver</button>}
          </>}
          <button onClick={() => controls.current?.help()}>Controls</button>
          <button aria-label="Sound" aria-pressed={!muted} onClick={() => controls.current?.mute()}>
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button aria-label="Fullscreen" onClick={fullscreen}><Maximize /></button>
        </header>
        {notice && <div className="tr-notice" role="status">{notice}</div>}
        {active && <>
          <section className="tr-route">
            <b>{timed ? format(hud.timeRemaining) + ' LEFT' : 'FREE DRIVE'}</b>
            <span>{hud.area}</span>
            <span>{timed ? DROPS_PER_DELIVERY - hud.drops.length + '/' + DROPS_PER_DELIVERY + ' drops · ' : ''}{hud.bonds} bonds</span>
            {target && offset && <span className="tr-target">
              <i style={{ transform: `rotate(${headingOf(offset) - hud.heading}rad)` }}>↑</i>{target.name} · {Math.round(length(offset) / 10) * 10}m
            </span>}
          </section>
          <MapView position={hud.position} heading={hud.heading} drops={hud.drops} route={hud.route} />
          <section className="tr-speed">
            <strong>{hud.mph}</strong> MPH <b>{hud.gear}</b>
            <div>BOOST <progress max="100" value={hud.boostReserve} /></div>
          </section>
          {phase === 'countdown' && <strong className="tr-count">{Math.ceil(hud.countdown)}</strong>}
          <div className="tr-touch">
            <div>{touchButton('←', { steer: -1 })}{touchButton('→', { steer: 1 })}</div>
            <div>{touchButton('Slide', { handbrake: true })}{touchButton('Boost', { boost: true })}
              {touchButton('Brake', { brake: 1 })}{touchButton('Gas', { throttle: 1 })}</div>
          </div>
        </>}
        {!active && <section className="tr-sheet">
          <div className="tr-rule">U.S. TREASURY <span>TF–03</span></div>
          {help ? <>
            <h2>Driver controls</h2>
            <table><thead><tr><th>Action</th><th>Keyboard</th><th>Xbox</th></tr></thead>
              <tbody>{bindings.map(row => <tr key={row[0]}>{row.map(cell => <td key={cell}>{cell}</td>)}</tr>)}</tbody>
            </table>
            <p>Start a delivery anywhere. Reach all three red beacons in any order by any route. The first two drops add {DROP_BONUS_SECONDS}s each. Crashes and recovery cost 2s. Bonds, drifts and jumps refill boost.</p>
            <button onClick={() => controls.current?.back()}>Close controls</button>
          </> : phase === 'title' ? <>
            <h1 className="font-display">Treasury<br />Run</h1>
            <span className="tr-stamp">DISPATCH</span>
            <p>Roam the streets, hills and jumps in an armored truck. Take a bond delivery whenever you like, by any route.</p>
            <button className="tr-primary" onClick={() => controls.current?.primary()}>Free drive <small>Enter / A</small></button>
            <button onClick={() => controls.current?.delivery()}>Timed delivery <small>F / X</small></button>
            <footer>Jason Cantor <span>{controller || 'BEST ' + best.toLocaleString()}</span></footer>
          </> : <>
            <h2 className="font-display">{phase === 'paused' ? 'Paused' : hud.delivered ? 'Delivered' : 'Time expired'}</h2>
            <p>{timed ? 'Timed delivery' : 'Free drive'} · {format(hud.elapsed)} · {hud.bonds} bonds</p>
            {hud.delivered && <>
              <p>Score {hud.score.toLocaleString()} · Best {best.toLocaleString()}</p>
              <a href={TECHFORCE_APPLY_URL} target="_blank" rel="noreferrer">You Should Apply to U.S. Tech Force ↗</a>
            </>}
            {phase === 'paused' && <button className="tr-primary" onClick={() => controls.current?.primary()}>Resume <small>Enter / A</small></button>}
            {phase === 'finished' && <button className="tr-primary" onClick={() => controls.current?.roam()}>Keep driving</button>}
            <button onClick={() => controls.current?.retry()}>Retry {phase === 'finished' && <small>Enter / A</small>}</button>
            <button onClick={() => controls.current?.back()}>Title <small>B</small></button>
          </>}
        </section>}
      </>}
    </main>
  );
}
