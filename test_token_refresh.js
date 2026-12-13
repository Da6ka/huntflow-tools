// Run the real CLI with a scripted HTTPS transport and isolated credential storage.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (require.main === module) {
  const cases = [
    // initial status, error title, refresh status, expected CLI exit, expected calls
    [404, 'error.robot_token.not_found', 200, 0, 'GET POST GET'],
    [401, 'unauthorized', 200, 0, 'GET POST GET'],
    [404, 'applicant.not_found', 200, 1, 'GET'],
    [404, 'error.robot_token.not_found', 400, 2, 'GET POST'],
    [404, 'error.robot_token.not_found', 503, 1, 'GET POST'],
    [404, 'error.robot_token.not_found', 0, 2, 'GET'],
  ];
  for (const [status, title, refresh, exit, calls] of cases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huntflow-auth-'));
    try {
      const result = spawnSync(process.execPath, ['-r', __filename, path.join(__dirname, 'huntflow.js'), 'me', '--json'], {
        encoding: 'utf8',
        env: { HOME: dir, USERPROFILE: dir, HUNTFLOW_ACCOUNT_ID: '1', HUNTFLOW_ACCESS_TOKEN: 'old',
          HUNTFLOW_REFRESH_TOKEN: refresh ? 'refresh' : '', SCENARIO: JSON.stringify({ status, title, refresh }) },
      });
      assert.equal(result.status, exit, result.stderr);
      const trace = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim();
      assert.equal(trace, calls);
      if (exit) assert.equal(JSON.parse(result.stderr).code, exit === 2 ? 'auth_expired' : 'error');
      else assert.equal(JSON.parse(result.stdout).id, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
} else {
  const scenario = JSON.parse(process.env.SCENARIO);
  require('node:child_process').execFileSync = () => { throw new Error('Keychain unavailable'); };
  require('node:https').request = (opts, callback) => {
    fs.appendFileSync(path.join(os.homedir(), 'calls'), opts.method + ' ');
    const req = new EventEmitter();
    req.write = () => {};
    req.end = () => {
      const res = new EventEmitter();
      let body;
      if (opts.path === '/v2/token/refresh') {
        res.statusCode = scenario.refresh;
        body = res.statusCode === 200 ? { access_token: 'new', refresh_token: 'next' } : { errors: [] };
      } else {
        assert.equal(opts.path, '/v2/me');
        res.statusCode = opts.headers.Authorization === 'Bearer new' ? 200 : scenario.status;
        body = res.statusCode === 200 ? { id: 1 } : { errors: [{ title: scenario.title }] };
      }
      callback(res);
      res.emit('data', JSON.stringify(body));
      res.emit('end');
    };
    return req;
  };
}
