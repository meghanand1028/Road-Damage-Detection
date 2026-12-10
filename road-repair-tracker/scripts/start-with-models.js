const { spawn } = require('child_process');
const http = require('http');
const os = require('os');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const serverScript = path.join(
  projectRoot,
  'model info and model in binary formate',
  'inference_server.py'
);

function detectLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const addr of addrs || []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // ignore APIPA link-local
      const lower = name.toLowerCase();
      const score = lower.includes('wi-fi') || lower.includes('wifi') ? 3 : lower.includes('ethernet') ? 2 : 1;
      candidates.push({ address: addr.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || null;
}

function checkHealth(callback) {
  const req = http.get('http://127.0.0.1:8000/health', { timeout: 1000 }, (res) => {
    callback(res.statusCode === 200);
    res.resume();
  });
  req.on('error', () => callback(false));
  req.on('timeout', () => {
    req.destroy();
    callback(false);
  });
}

let modelProc = null;

function startExpo() {
  const expoCli = require.resolve('expo/bin/cli');
  const expoArgs = [expoCli, 'start', ...process.argv.slice(2)];
  const env = { ...process.env };
  if (!env.REACT_NATIVE_PACKAGER_HOSTNAME) {
    const lanIp = detectLanIp();
    if (lanIp) {
      env.REACT_NATIVE_PACKAGER_HOSTNAME = lanIp;
      console.log(`[CivicRoad] Using LAN IP for Expo QR: ${lanIp}`);
    }
  }
  const expoProc = spawn(process.execPath, expoArgs, {
    cwd: projectRoot,
    env,
    stdio: 'inherit',
  });

  const cleanup = () => {
    if (modelProc && !modelProc.killed) {
      try {
        modelProc.kill();
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  expoProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
}

checkHealth((alreadyRunning) => {
  if (!alreadyRunning) {
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    modelProc = spawn(pyBin, [serverScript], {
      cwd: projectRoot,
      stdio: 'ignore',
      detached: false,
    });
    modelProc.on('error', () => {
      // Do not block Expo if Python is unavailable
    });
  }
  startExpo();
});
