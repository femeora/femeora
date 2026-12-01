// Starts one indexer process per configured chain inside a single Railway service.
//
// The primary chain uses the service environment unchanged. When PLASMA_INDEXER_RPC is set, a
// second process indexes Plasma with chain-specific overrides; the Robinhood-only contract
// addresses are blanked so the second process never indexes them. Either process exiting stops
// both, so Railway's restart policy brings the whole service back in a consistent state.
import { spawn } from 'node:child_process';

const children = [];
let stopping = false;

function launch(label, env) {
  const child = spawn(process.execPath, ['dist/index.js'], { env, stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    // eslint-disable-next-line no-console
    console.error(`Indexer process ${label} exited code=${code ?? signal}`);
    shutdown(code === 0 ? 1 : (code ?? 1));
  });
  children.push(child);
}

function shutdown(exitCode) {
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(exitCode), 10_000);
  const exited = children.map(child =>
    child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve()
      : new Promise(resolve => child.once('exit', resolve))
  );
  void Promise.all(exited).then(() => process.exit(exitCode));
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(0));

launch('primary', process.env);

if (process.env.PLASMA_INDEXER_RPC) {
  const robinhoodOnly = [
    'LAUNCHPAD_FACTORY_ADDRESS',
    'LAUNCHPAD_REGISTRY_ADDRESS',
    'LAUNCH_FACTORY_ADDRESS',
    'GRADUATOR_ADDRESS',
    'LAUNCHPAD_REVENUE_VAULT_FACTORY_ADDRESS',
    'FEM_BUYBACK_BURNER_ADDRESS',
    'PREDICTION_POSITION_MANAGER_ADDRESS',
    'PREDICTION_POSITION_MANAGER_DEPLOYMENT_BLOCK',
    'FUNDING_HISTORY_RPC_URL',
  ];
  const plasmaEnv = { ...process.env };
  for (const key of robinhoodOnly) delete plasmaEnv[key];
  Object.assign(plasmaEnv, {
    CHAIN_ID: '9745',
    CHAIN_NAME: 'Plasma',
    EXPLORER_URL: 'https://plasmascan.to',
    RPC_INDEXER: process.env.PLASMA_INDEXER_RPC,
    QUOTE_TOKEN_ADDRESS: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb',
    INDEXER_POLL_INTERVAL_MS: '2000',
  });
  launch('plasma', plasmaEnv);
}
