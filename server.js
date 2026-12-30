const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const progression = require('./progression');

const filename = path.join(__dirname, 'survival-progression.json');
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
const routes = {
  '/': ['editor.html', 'text/html'],
  '/game': ['index.html', 'text/html'],
  '/editor.js': ['editor.js', 'text/javascript'],
  '/progression.js': ['progression.js', 'text/javascript'],
};
let lastWrite = Promise.resolve();

async function readConfig() {
  const raw = await fs.readFile(filename, 'utf8');
  const config = JSON.parse(raw.replace(/^\uFEFF/, ''));
  progression.validate(config);
  return { config, revision: createHash('sha256').update(raw).digest('hex') };
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function saveConfig(req) {
  if (req.headers['content-type'] !== 'application/json' ||
      req.headers.origin !== 'http://' + req.headers.host) {
    fail(403, 'Use the local editor to save progression.');
  }
  let size = 0;
  const buffers = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) fail(413, 'Progression file is too large.');
    buffers.push(chunk);
  }
  let config;
  try {
    config = JSON.parse(Buffer.concat(buffers).toString('utf8'));
    progression.validate(config);
  } catch (error) {
    fail(400, error.message);
  }
  const write = lastWrite.then(async () => {
    // A malformed disk file is surfaced to the editor instead of being overwritten.
    const current = await readConfig();
    if (req.headers['if-match'] !== '"' + current.revision + '"') {
      fail(409, 'The file changed on disk. Copy any unsaved changes, then reload before saving.');
    }
    const temp = filename + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temp, filename);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return readConfig();
  });
  lastWrite = write.catch(() => {});
  return write;
}

const server = http.createServer(async (req, res) => {
  function send(status, type, body) {
    res.writeHead(status, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }
  try {
    const expectedPort = server.address().port;
    if (![host + ':' + expectedPort, 'localhost:' + expectedPort].includes(req.headers.host)) {
      fail(403, 'Use the loopback URL printed by the server.');
    }
    const pathname = new URL(req.url, 'http://' + host).pathname;
    if (pathname === '/api/progression' && ['GET', 'PUT'].includes(req.method)) {
      const result = req.method === 'GET' ? await readConfig() : await saveConfig(req);
      send(200, 'application/json', JSON.stringify(result));
    } else if (pathname === '/game-config.js' && req.method === 'GET') {
      const { config } = await readConfig();
      send(200, 'text/javascript', 'globalThis.survivalConfig = JSON.parse(' + JSON.stringify(JSON.stringify(config)) + ');');
    } else if (Object.hasOwn(routes, pathname) && req.method === 'GET') {
      const [file, type] = routes[pathname];
      send(200, type, await fs.readFile(path.join(__dirname, file)));
    } else {
      fail(404, 'Page not found.');
    }
  } catch (error) {
    if (!error.status) console.error(error);
    send(error.status || 500, 'application/json', JSON.stringify({
      error: error.status ? error.message : 'Could not read or write survival-progression.json. Check the server console.',
    }));
  }
});

server.listen(port, host, () => {
  console.log('Progression editor http://' + host + ':' + server.address().port);
});
