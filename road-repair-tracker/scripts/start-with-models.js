const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const serverScript = path.join(
  projectRoot,
  'model info and model in binary formate',
  'inference_server.py'
);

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
  const expoBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const expoArgs = ['expo', 'start', ...process.argv.slice(2)];
  const expoProc = spawn(expoBin, expoArgs, {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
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
