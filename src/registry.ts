import type { CartridgeManifest } from '../packages/arcade-sdk';

export const CARTRIDGE_REGISTRY: CartridgeManifest[] = [
  {
    slug: 'paperwork',
    title: 'UNIVERSAL PAPERWORK',
    tagline:
      'Universal Paperclips-style 4-Era strategy incremental: D.C. COBOL → National Debt Zero → Alien Bureaucracies → 100B Galaxies.',
    author: 'U.S. Tech Force',
    runtime: 'typescript-react',
    tags: ['4-ERA INCREMENTAL', 'GAME THEORY', 'QUANTUM COMPUTE', '16-BIT'],
    bannerImage: '/assets/stage-dc.png',
    accentColor: '#38bdf8',
  },
  {
    slug: 'deficit-zero',
    title: 'DEFICIT ZERO',
    tagline:
      'SimCity × Factorio inside the federal bureaucracy: clear clogged agency packet pipelines, solve the Gigawatt energy wall, and zero the $36.2T Debt Clock.',
    author: 'U.S. Tech Force',
    runtime: 'typescript-canvas',
    tags: ['SIMCITY × FACTORIO', 'DEBT CLOCK', 'AI AUTONOMY', '16-BIT'],
    bannerImage: '/assets/title-bg.png',
    accentColor: '#34d399',
  },
  {
    slug: 'treasury-run',
    title: 'TREASURY RUN',
    tagline: 'Roam an open Treasury district in an armored truck, or take a bond delivery against the clock by any route.',
    author: 'Jason Cantor',
    runtime: 'typescript-react',
    tags: ['3D DRIVING', 'OPEN WORLD', 'GAMEPAD'],
    bannerImage: '/assets/treasury-run.webp',
    accentColor: '#355c49',
  },
];
