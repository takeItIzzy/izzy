import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ShareLintDiagnostic } from '@izzy/shared';
import type { BrowserControllerService } from '../../browser/browserControllerService';
import { requestLoopbackHttp } from '../../proxy/loopbackConnect';

const PROBE_TIMEOUT_MS = 2_000;
const VITE_CONFIG_NAMES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];
const HMR_HARDCODED_HOST_RE = /hmr\s*:\s*\{[^}]*\bhost\s*:\s*["'](?:localhost|127\.0\.0\.1)["']/i;
const LOCALHOST_PORT_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)/i;

function probeLoopbackRoot(port: number, initialPath: string): Promise<{
  readonly reachable: boolean;
  readonly status?: number;
  readonly contentType?: string;
  readonly location?: string;
}> {
  return new Promise((resolve) => {
    const req = requestLoopbackHttp(
      {
        port,
        method: 'GET',
        path: initialPath || '/',
        headers: { host: `localhost:${port}`, accept: 'text/html' },
        timeout: PROBE_TIMEOUT_MS,
        keepAlive: false,
      },
      (res) => {
        res.resume();
        resolve({
          reachable: true,
          status: res.statusCode,
          contentType: String(res.headers['content-type'] ?? ''),
          location: res.headers.location ? String(res.headers.location) : undefined,
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false });
    });
    req.on('error', () => resolve({ reachable: false }));
    req.end();
  });
}

export async function lintLocalServerForShare(opts: {
  readonly port: number;
  readonly initialPath: string;
  readonly workspaceRoot?: string;
  readonly workspaceId?: string;
  readonly daemonPort?: number;
  readonly mcpPort?: number | null;
  readonly runRuntimeProbe?: boolean;
  readonly browserController?: BrowserControllerService;
}): Promise<{
  readonly errors: ShareLintDiagnostic[];
  readonly warnings: ShareLintDiagnostic[];
}> {
  const errors: ShareLintDiagnostic[] = [];
  const warnings: ShareLintDiagnostic[] = [];

  if (opts.port === opts.daemonPort || (opts.mcpPort && opts.port === opts.mcpPort)) {
    errors.push({
      code: 'SHARE_DEV_DAEMON_PORT_FORBIDDEN',
      severity: 'error',
      message: `禁止分享 Izzy 服务自身端口 ${opts.port}`,
      fixHint: '请改用业务开发服务器端口',
    });
    return { errors, warnings };
  }

  const probe = await probeLoopbackRoot(opts.port, opts.initialPath);
  if (!probe.reachable) {
    errors.push({
      code: 'SHARE_DEV_UNREACHABLE',
      severity: 'error',
      message: `无法连接 localhost:${opts.port}`,
      fixHint: '先启动并保持开发服务器后台运行，再重试分享',
    });
    return { errors, warnings };
  }

  if (probe.status && probe.status >= 300 && probe.status < 400 && probe.location) {
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(probe.location)) {
      errors.push({
        code: 'SHARE_DEV_LOCALHOST_REDIRECT',
        severity: 'error',
        message: `根路径重定向到了本机地址 ${probe.location}`,
        evidence: `Location: ${probe.location}`,
        fixHint: '改为相对路径跳转（如 /login），或读取 X-Forwarded-Host 构造重定向',
      });
    }
  } else if (probe.contentType && !probe.contentType.toLowerCase().includes('text/html')) {
    warnings.push({
      code: 'SHARE_DEV_NON_HTML_ROOT',
      severity: 'warning',
      message: `入口路径返回类型不是 text/html（当前：${probe.contentType}）`,
      fixHint: '确认 initialPath 指向网页入口路由',
    });
  }

  if (opts.workspaceRoot) {
    for (const fileName of VITE_CONFIG_NAMES) {
      const fullPath = path.join(opts.workspaceRoot, fileName);
      const content = await fsp.readFile(fullPath, 'utf8').catch(() => null);
      if (!content) continue;
      const match = HMR_HARDCODED_HOST_RE.exec(content);
      if (match) {
        warnings.push({
          code: 'SHARE_DEV_HMR_HARDCODED_HOST',
          severity: 'warning',
          message: `${fileName} 中写死了 hmr.host 为 localhost`,
          file: fileName,
          evidence: match[0].slice(0, 140),
          fixHint: '移除 server.hmr.host 硬编码，让客户端默认连接当前访问域名',
        });
      }
      break;
    }
  }

  if (opts.runRuntimeProbe && opts.browserController && opts.workspaceId) {
    try {
      const inspected = await opts.browserController.inspect(opts.workspaceId, {
        include: ['network'],
        interactiveOnly: false,
        maxNodes: 20,
        consoleLimit: 50,
        consoleClear: false,
        networkFailedOnly: false,
        networkLimit: 100,
        networkClear: false,
      });
      const requests = inspected.network?.entries ?? [];
      const crossPorts = new Set<number>();
      for (const req of requests) {
        const m = LOCALHOST_PORT_RE.exec(req.url ?? '');
        if (!m) continue;
        const reqPort = Number(m[1]);
        if (reqPort && reqPort !== opts.port) {
          crossPorts.add(reqPort);
        }
      }
      for (const otherPort of crossPorts) {
        errors.push({
          code: 'SHARE_DEV_CROSS_PORT_CALL',
          severity: 'error',
          message: `页面在运行时直连了另一本机端口 localhost:${otherPort}，外部访问会失败`,
          evidence: `http://localhost:${otherPort}`,
          fixHint: `在开发服务器 proxy 配置中转发该 API 前缀到 127.0.0.1:${otherPort}，前端改为相对路径请求`,
        });
      }
    } catch {
      // Built-in browser unavailable or not mounted; skip optional runtime probe silently.
    }
  }

  return { errors, warnings };
}
