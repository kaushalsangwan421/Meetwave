const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const backendDir = path.join(__dirname, '..', 'backend-spring');
const isWindows = process.platform === 'win32';
const wrapperPath = path.join(backendDir, isWindows ? 'mvnw.cmd' : 'mvnw');
const args = process.argv.slice(2);

if (!fs.existsSync(wrapperPath)) {
  console.error(`Spring wrapper not found at ${wrapperPath}.`);
  process.exit(1);
}

const commandArgs = args.length > 0 ? args : ['spring-boot:run'];
const child = isWindows
  ? spawn('cmd.exe', ['/d', '/s', '/c', wrapperPath, ...commandArgs], {
      cwd: backendDir,
      stdio: 'inherit'
    })
  : spawn(wrapperPath, commandArgs, {
      cwd: backendDir,
      stdio: 'inherit'
    });

child.on('error', (error) => {
  console.error(`Failed to start Spring Boot: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
