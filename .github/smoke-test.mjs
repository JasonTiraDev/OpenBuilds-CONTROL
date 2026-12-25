// Starts a built app and checks that it answers with the expected version, and that its pages and serial port
// support are in it. Usage: node smoke-test.mjs <path to the program> <version>
import { spawn } from 'node:child_process';

const [program, version] = process.argv.slice(2);
const base = 'http://127.0.0.1:3020';
let output = '';
const app = spawn(program, [], {
  env: Object.assign({}, process.env, {
    DEBUGCONTROL: 'true'
  })
});
app.stdout.on('data', data => output += data);
app.stderr.on('data', data => output += data);
app.on('error', error => finish('could not start: ' + error.message));

function finish(problem) {
  app.kill();
  console.log(problem ? 'FAILED: ' + problem + '\n' + output.slice(-4000) : 'The app starts and answers as ' + version);
  process.exit(problem ? 1 : 0);
}

async function get(path) {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(path + ' answers ' + response.status);
  return response.text();
}

(async () => {
  let api; // the page of the phone widget
  for (let i = 0; i < 60 && !api; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    api = await get('/').catch(() => false);
  }
  if (!api) return finish('no answer within a minute');
  if (!output.includes('Starting Guided CNC v' + version)) return finish('it is not version ' + version);
  const page = api;
  const scripts = [...page.matchAll(/<script[^>]+src="(?!https?:|\/\/)([^"]+)"/g)].map(match => match[1]);
  for (const script of scripts) await get('/' + script.replace(/^\.?\//, ''));
  const main = await get('/main.html');
  const guides = [...main.matchAll(/src="\.(\/js\/[^"]+)"/g)].map(match => match[1]);
  for (const script of guides) await get(script);
  if (!guides.includes('/js/jobcheck/jobcheck.js')) return finish('the guides are not in it');
  if (/Cannot find module|ERR_DLOPEN_FAILED|No native build/.test(output)) return finish('a module is missing');
  finish();
})().catch(error => finish(error.message));
