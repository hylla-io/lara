// The comparison site: one page that shows the three forms in practice. GET only, plus POST /compile.
import { referenceTasks } from './content/index.ts';
import { compileRequest, MAX_BODY } from './site/compile.ts';
import { digest } from './site/digest.ts';
import { hostHeaderOk, originOk, parseServeArgs, SERVE_USAGE } from './site/host.ts';
import { toHtml } from './site/html.ts';
import { buildPage } from './site/page.ts';
import { STYLE } from './site/style.ts';

const SECURITY = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const reply = (body: string, status: number, type: string, extra: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { ...SECURITY, 'Content-Type': type, ...extra } });
const text = (body: string, status: number, extra: Record<string, string> = {}): Response => reply(body, status, 'text/plain; charset=utf-8', extra);

async function main(): Promise<number> {
  const args = parseServeArgs(Bun.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.error}\n${SERVE_USAGE}`);
    return 2;
  }
  const { port, host, allowHosts, behindHttps } = args.value;
  const access = { host, port, allowHosts, behindHttps };
  const resultsPath = args.value.results ?? `${import.meta.dir}/../../../data/former/run2.jsonl`;
  const f = Bun.file(resultsPath);
  const resultsText = (await f.exists()) ? await f.text() : null;
  const name = resultsPath.split('/').pop() ?? resultsPath;
  const page = `<!doctype html>\n${toHtml(buildPage(digest(resultsText, referenceTasks()), name))}`;
  const built = await Bun.build({ entrypoints: [`${import.meta.dir}/site/client.ts`], target: 'browser', minify: true });
  if (!built.success || built.outputs.length === 0) {
    console.error('could not bundle the page script', built.logs);
    return 1;
  }
  const appJs = await built.outputs[0]!.text();

  const server = Bun.serve({
    hostname: host,
    port,
    maxRequestBodySize: MAX_BODY,
    async fetch(req) {
      if (!hostHeaderOk(req.headers.get('host'), host, port, allowHosts)) return text('wrong host\n', 421);
      const path = new URL(req.url).pathname;
      if (path === '/compile') {
        if (req.method !== 'POST') return text('use POST\n', 405, { Allow: 'POST' });
        const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        if (type !== 'application/json') return text('Content-Type must be application/json\n', 415);
        // A browser names the page that sent a write; one from any other page is refused.
        if (!originOk(req.headers.get('origin'), access)) return text('wrong origin\n', 403);
        const declared = Number(req.headers.get('content-length') ?? '0');
        if (declared > MAX_BODY) return text('body too large\n', 413);
        const raw = await req.text();
        if (raw.length > MAX_BODY) return text('body too large\n', 413);
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return reply(JSON.stringify({ ok: false, error: 'the body is not JSON' }), 400, 'application/json');
        }
        const r = compileRequest(body);
        return reply(JSON.stringify(r.reply), r.status, 'application/json');
      }
      if (req.method !== 'GET') return text('GET only\n', 405, { Allow: 'GET' });
      if (path === '/') return reply(page, 200, 'text/html; charset=utf-8');
      if (path === '/app.js') return reply(appJs, 200, 'text/javascript; charset=utf-8');
      if (path === '/style.css') return reply(STYLE, 200, 'text/css; charset=utf-8');
      return text('not found\n', 404);
    },
    error() {
      return text('server error\n', 500);
    },
  });
  const shown = host.includes(':') ? `[${host}]` : host;
  console.log(`serving on http://${shown}:${server.port}/ (results: ${resultsText === null ? 'none found' : name})`);
  for (const n of allowHosts) console.log(`also answering as ${behindHttps ? 'https' : 'http'}://${n}:${server.port}/`);
  return 0;
}

const code = await main();
if (code !== 0) process.exit(code);
