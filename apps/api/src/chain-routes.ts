import { tryGetFomeoraDeployment } from '@fomeora/contracts-sdk';
import type { ApiEnvironment } from '@fomeora/env';
import type { FastifyInstance } from 'fastify';
import type { Address, Hex } from 'viem';

import type { ApiChainClient } from './core/chain-client.js';
import type { OutboxWakeup } from './core/realtime/outbox.js';
import { registerCalloutRoutes } from './routes/callouts.js';
import { registerFeedRoutes } from './routes/feed.js';
import { registerFemBurnRoutes } from './routes/fem-burn.js';
import { registerLaunchRoutes } from './routes/launches.js';
import { registerLaunchpadShareRoutes } from './routes/launchpad-shares.js';
import { registerPoolCreationRoutes } from './routes/pool-creation.js';
import { registerPoolScreenerRoutes } from './routes/pool-screener.js';
import { registerPoolRoutes } from './routes/pools.js';
import { registerPositionActionRoutes } from './routes/position-actions.js';
import { registerPositionCreateRoutes } from './routes/position-create.js';
import { registerPositionRoutes } from './routes/positions.js';
import { registerPredictionMarketRoutes } from './routes/prediction-markets.js';
import { registerRealtimeRoutes } from './routes/realtime.js';
import { registerSocialRoutes } from './routes/social.js';
import { registerSwapRoutes } from './routes/swaps.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerTailPrepareRoutes } from './routes/tail-prepare.js';
import { registerTailRoutes } from './routes/tail.js';

/** Everything a single chain needs to serve the chain-scoped API surface. */
export interface ChainRuntime {
  readonly chainId: number;
  readonly chainName: string;
  readonly explorerUrl: string;
  readonly nativeCurrency: { readonly name: string; readonly symbol: string; readonly decimals: number };
  readonly client: ApiChainClient;
  /**
   * The home chain also serves launchpad, shares, prediction and buyback surfaces, which are
   * configured through chain-specific contract addresses. Additional chains start with the core
   * LP, swap and social surface only.
   */
  readonly fullSurface: boolean;
  /** Launch contracts for a chain that is not the full-surface home chain (Plasma). */
  readonly launch?: {
    readonly launchpadFactory: Address;
    readonly launchFactory: Address;
    readonly identityVerifier: Address;
    readonly graduator: Address;
    readonly identitySignerPrivateKey: Hex;
  };
}

export async function registerChainRoutes(
  app: FastifyInstance,
  environment: ApiEnvironment,
  runtime: ChainRuntime,
  outboxWakeup: OutboxWakeup
) {
  const { chainId, client: chainClient } = runtime;
  await registerCalloutRoutes(app, chainId);
  await registerFeedRoutes(app, chainId);
  await registerPoolScreenerRoutes(app, chainId);
  await registerPoolRoutes(app, chainId);
  await registerPoolCreationRoutes(app, chainId, chainClient);
  await registerPositionRoutes(app, chainId);
  await registerPositionCreateRoutes(app, chainId, chainClient);
  await registerPositionActionRoutes(app, chainId, chainClient);
  await registerRealtimeRoutes(app, chainId, outboxWakeup);
  await registerSocialRoutes(app, chainId);
  await registerTailRoutes(app, chainId);
  await registerTailPrepareRoutes(app, chainId, chainClient);
  await registerSystemRoutes(app, {
    network: environment.APP_NETWORK,
    chainId,
    chainName: runtime.chainName,
    explorerUrl: runtime.explorerUrl,
    nativeCurrency: runtime.nativeCurrency,
    protocolDeployed: Boolean(tryGetFomeoraDeployment(chainId)),
  });
  await registerSwapRoutes(app, chainId, chainClient);
  if (!runtime.fullSurface && runtime.launch) {
    await registerLaunchRoutes(app, chainId, chainClient, runtime.launch);
    // Launch pages read share data too; without a revenue vault factory they answer "not deployed".
    await registerLaunchpadShareRoutes(app, chainId, chainClient, undefined);
  }
  if (runtime.fullSurface) {
    await registerFemBurnRoutes(
      app,
      chainId,
      chainClient,
      environment.FEM_BUYBACK_BURNER_ADDRESS as Address | undefined
    );
    await registerLaunchRoutes(app, chainId, chainClient, {
      ...(environment.LAUNCHPAD_FACTORY_ADDRESS
        ? { launchpadFactory: environment.LAUNCHPAD_FACTORY_ADDRESS as Address }
        : {}),
      ...(environment.LAUNCH_FACTORY_ADDRESS
        ? { launchFactory: environment.LAUNCH_FACTORY_ADDRESS as Address }
        : {}),
      ...(environment.LAUNCH_IDENTITY_VERIFIER_ADDRESS
        ? { identityVerifier: environment.LAUNCH_IDENTITY_VERIFIER_ADDRESS as Address }
        : {}),
      ...(environment.GRADUATOR_ADDRESS
        ? { graduator: environment.GRADUATOR_ADDRESS as Address }
        : {}),
      ...(environment.LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY
        ? { identitySignerPrivateKey: environment.LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY as Hex }
        : {}),
    });
    await registerLaunchpadShareRoutes(
      app,
      chainId,
      chainClient,
      environment.LAUNCHPAD_REVENUE_VAULT_FACTORY_ADDRESS as Address | undefined
    );
    await registerPredictionMarketRoutes(
      app,
      chainId,
      chainClient,
      environment.PREDICTION_MARKET_FACTORY_ADDRESS as Address | undefined,
      environment.PREDICTION_MARKET_FACTORY_DEPLOYMENT_BLOCK,
      environment.PREDICTION_POSITION_MANAGER_ADDRESS as Address | undefined
    );
  }
}
