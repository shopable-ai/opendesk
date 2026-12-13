import { buildMirrorConfig } from './mirrorConfig.js';
import { createSiteAServer } from './siteA.js';
import { createSiteBServer } from './siteB.js';

async function main() {
  const mode = process.argv[2] || 'all';
  const cfg = buildMirrorConfig();

  const siteA = mode === 'b-only' ? null : createSiteAServer(cfg.siteAPort, cfg.bindHost);
  const siteB = mode === 'a-only' ? null : createSiteBServer(cfg);

  if (siteA) {
    await siteA.start();
    console.log(`[Site A] listening at http://${cfg.bindHost}:${cfg.siteAPort}`);
  }
  if (siteB) {
    await siteB.start();
    console.log(
      `[Site B] listening at http://${cfg.bindHost}:${cfg.siteBPort} -> upstream ${cfg.upstreamOrigin}`,
    );
  }

  const shutdown = async () => {
    if (siteB) await siteB.stop();
    if (siteA) await siteA.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
