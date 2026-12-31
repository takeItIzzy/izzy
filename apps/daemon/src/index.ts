import fs from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { createDaemonContainer } from './app';
import { ensureLayoutDirs, loadDaemonConfig } from './config';
import { attachWsUpgrade } from './http/wsHub';
import { detectPrimaryLanIpv4 } from './mobile/networkDetector';
import {
  createShareNodeRequestListener,
  createShareUpgradeGuard,
} from './shares/shareHostDispatcher';

// Disable Electron's virtual .asar fs interception when running under ELECTRON_RUN_AS_NODE
// so worktree trash cleanup and workspace fs operations treat .asar files as regular files.
(process as NodeJS.Process & { noAsar?: boolean }).noAsar = true;

function detectDefaultWebDistDir(): string | undefined {
  const candidates = [
    path.resolve(import.meta.dirname, '../web'),
    path.resolve(import.meta.dirname, '../../web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
}

function listenOnPort(server: HttpServer, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to determine bound daemon port'));
        return;
      }
      resolve(addr.port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

async function main(): Promise<void> {
  const envWebDistDir = process.env.IZZY_WEB_DIST_DIR?.trim();
  const webDistDir = envWebDistDir ? path.resolve(envWebDistDir) : detectDefaultWebDistDir();
  const config = loadDaemonConfig(webDistDir ? { webDistDir } : {});
  await ensureLayoutDirs(config);

  const isLanExposed = config.host === '0.0.0.0' || config.host === '::';
  let listeningPort = config.port;

  const container = createDaemonContainer(config, {
    getListeningPort: () => listeningPort,
    lanOriginProvider: isLanExposed
      ? () => {
          const ip = detectPrimaryLanIpv4();
          return ip && listeningPort > 0 ? `http://${ip}:${listeningPort}` : null;
        }
      : undefined,
  });
  await container.mcpBridge.start();

  const mainListener = getRequestListener(container.app.fetch);
  const server = createServer(
    createShareNodeRequestListener({
      mainListener,
      getDomainConfig: () => container.shareService.getDomainConfig(),
      shareGateway: container.shareModule.shareGateway,
      remotePreviewGateway: container.remotePreviewGateway,
      probeRegistry: container.shareModule.probeRegistry,
    }),
  );
  try {
    listeningPort = await listenOnPort(server, config.host, config.port);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EADDRINUSE' && config.port !== 0) {
      listeningPort = await listenOnPort(server, config.host, 0);
    } else {
      throw err;
    }
  }

  const loopbackHost = isLanExposed ? '127.0.0.1' : config.host;
  const baseUrl = `http://${loopbackHost}:${listeningPort}`;
  // Refresh model catalog, sweep orphaned worktree trash, and keep Tailscale Serve alive
  void container.modelCatalogService.refreshAll().catch(() => {});
  void container.worktreeService.sweepTrash().catch(() => {});
  if (config.autoServeTailscale) {
    void container.mobileAuthService.ensureTailscaleAutoServe().catch(() => {});
  }
  process.stdout.write(
    `${JSON.stringify({ ready: true, host: loopbackHost, port: listeningPort, baseUrl })}\n`,
  );

  const wss = attachWsUpgrade(
    server,
    container.eventBus,
    container.mobileAuthService,
    new Map([
      ['/api/speech/stream', (req, socket, head) => container.speechWsHandler.handleUpgrade(req, socket, head)],
    ]),
    createShareUpgradeGuard({
      getDomainConfig: () => container.shareService.getDomainConfig(),
      shareGateway: container.shareModule.shareGateway,
      remotePreviewGateway: container.remotePreviewGateway,
    }),
  );

  const shutdown = () => {
    wss.close();
    container.speechWsHandler.close();
    server.close(() => {
      void container.close().finally(() => process.exit(0));
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[daemon] fatal startup error:', err);
  process.exit(1);
});
