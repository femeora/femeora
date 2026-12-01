#!/usr/bin/env bash
set -euo pipefail

network="${1:-}"
operation="${2:-}"
# Optional third argument selects the chain served by the mainnet environment. `plasma` supports
# deploy, safe, timelock, prepare-handover and verify-handover and reads PLASMA_RPC_URL from .env.mainnet.
chain="${3:-}"
if [[ "$network" != "testnet" && "$network" != "mainnet" ]]; then
  echo "usage: ./script/run-network-script.sh <testnet|mainnet> <deploy|safe|timelock|prepare-handover|verify-handover|prepare-accounting|prepare-accounting-schedule|create-initial-pool|prepare-swap-migration|prepare-swap-migration-schedule|verify-swap-migration|prepare-tail-fee-migration|prepare-tail-fee-schedule|verify-tail-fee-migration|prepare-launchpad-shares|prepare-launchpad-shares-schedule|verify-launchpad-shares|deploy-fem-buyback|prepare-fem-buyback-schedule|verify-fem-buyback|deploy-prediction-markets|verify-prediction-markets|deploy-launch>" >&2
  exit 1
fi
if [[ "$operation" != "deploy" && "$operation" != "safe" && "$operation" != "timelock" && "$operation" != "prepare-handover" && "$operation" != "verify-handover" && "$operation" != "prepare-accounting" && "$operation" != "prepare-accounting-schedule" && "$operation" != "create-initial-pool" && "$operation" != "prepare-swap-migration" && "$operation" != "prepare-swap-migration-schedule" && "$operation" != "verify-swap-migration" && "$operation" != "prepare-tail-fee-migration" && "$operation" != "prepare-tail-fee-schedule" && "$operation" != "verify-tail-fee-migration" && "$operation" != "prepare-launchpad-shares" && "$operation" != "prepare-launchpad-shares-schedule" && "$operation" != "verify-launchpad-shares" && "$operation" != "deploy-fem-buyback" && "$operation" != "prepare-fem-buyback-schedule" && "$operation" != "verify-fem-buyback" && "$operation" != "deploy-prediction-markets" && "$operation" != "verify-prediction-markets" && "$operation" != "deploy-launch" ]]; then
  echo "unsupported deployment operation" >&2
  exit 1
fi
contracts_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
workspace_root="$(cd "$contracts_root/../.." && pwd)"
env_file="$workspace_root/.env.$network"
if [[ ! -f "$env_file" ]]; then
  echo "missing selected network env file" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$env_file"
set +a
if [[ "${APP_NETWORK:-}" != "$network" ]]; then
  echo "APP_NETWORK does not match the selected env file" >&2
  exit 1
fi
if [[ -z "${RPC_URL:-}" ]]; then
  echo "RPC_URL is required" >&2
  exit 1
fi
if [[ "$chain" == "plasma" ]]; then
  case "$operation" in
    deploy|safe|timelock|prepare-handover|verify-handover|deploy-launch) ;;
    *) echo "plasma supports deploy, safe, timelock, prepare-handover, verify-handover and deploy-launch only" >&2; exit 1 ;;
  esac
  [[ "$network" == "mainnet" ]] || { echo "plasma runs on mainnet only" >&2; exit 1; }
  [[ -n "${PLASMA_RPC_URL:-}" ]] || { echo "PLASMA_RPC_URL is required" >&2; exit 1; }
  RPC_URL="$PLASMA_RPC_URL"
  export CHAIN_ID=9745
  export DEPLOYMENT_MANIFEST_NAME=plasma-mainnet
  if [[ "$operation" == "deploy-launch" ]]; then
    # Launch quote assets on Plasma: USDT0 and Stargate WETH. More (for example FEM) are added later through governance.
    export LAUNCH_QUOTE_TOKENS="${LAUNCH_QUOTE_TOKENS:-0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb,0x9895d81bb462a195b4922ed7de0e3acd007c32cb}"
    # Public address of the identity signer; the same signer already used by the API on Robinhood.
    export LAUNCH_IDENTITY_TRUSTED_SIGNER="${LAUNCH_IDENTITY_TRUSTED_SIGNER:-0xD7f66280fa5e6dDbD4969164B54B3667394cCff0}"
  fi
  if [[ "$operation" == "timelock" ]]; then
    # The timelock's proposer is the Plasma Safe written by the `safe` step, never Robinhood's.
    safe_manifest="$contracts_root/deployments/plasma-mainnet-safe.json"
    [[ -f "$safe_manifest" ]] || { echo "run the plasma safe step first (missing plasma-mainnet-safe.json)" >&2; exit 1; }
    GOVERNANCE_SAFE_ADDRESS="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["address"])' "$safe_manifest")"
    export GOVERNANCE_SAFE_ADDRESS
  fi
elif [[ -n "$chain" ]]; then
  echo "unsupported chain selector" >&2
  exit 1
fi
export ETH_RPC_URL="$RPC_URL"
export FOUNDRY_ETH_RPC_URL="$RPC_URL"

cd "$contracts_root"
case "$operation" in
  deploy)
    ./script/preflight-deployment.sh
    forge script script/Deploy.s.sol:Deploy --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  safe)
    forge script script/DeployGovernanceSafe.s.sol:DeployGovernanceSafe --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  timelock)
    forge script script/DeployTimelock.s.sol:DeployTimelock --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-handover)
    forge script script/PrepareGovernanceHandover.s.sol:PrepareGovernanceHandover
    ;;
  verify-handover)
    forge script script/VerifyGovernanceHandover.s.sol:VerifyGovernanceHandover
    ;;
  prepare-accounting)
    forge script script/PrepareAccountingUpgrade.s.sol:PrepareAccountingUpgrade --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-accounting-schedule)
    forge script script/PrepareAccountingSchedule.s.sol:PrepareAccountingSchedule
    ;;
  create-initial-pool)
    forge script script/CreateInitialPool.s.sol:CreateInitialPool --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-swap-migration)
    WRITE_SWAP_MIGRATION_MANIFEST=true forge script script/PrepareSwapMigration.s.sol:PrepareSwapMigration --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-swap-migration-schedule)
    WRITE_SWAP_MIGRATION_SCHEDULE=true forge script script/PrepareSwapMigrationSchedule.s.sol:PrepareSwapMigrationSchedule
    ;;
  verify-swap-migration)
    forge script script/VerifySwapMigration.s.sol:VerifySwapMigration
    ;;
  prepare-tail-fee-migration)
    [[ "$network" == "mainnet" ]] || { echo "tail fee migration is mainnet-only" >&2; exit 1; }
    WRITE_TAIL_FEE_MIGRATION_MANIFEST=true forge script script/PrepareTailFeeMigration.s.sol:PrepareTailFeeMigration --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-tail-fee-schedule)
    [[ "$network" == "mainnet" ]] || { echo "tail fee migration is mainnet-only" >&2; exit 1; }
    WRITE_TAIL_FEE_MIGRATION_SCHEDULE=true forge script script/PrepareTailFeeMigrationSchedule.s.sol:PrepareTailFeeMigrationSchedule
    ;;
  verify-tail-fee-migration)
    [[ "$network" == "mainnet" ]] || { echo "tail fee migration is mainnet-only" >&2; exit 1; }
    WRITE_TAIL_FEE_VERIFICATION=true forge script script/VerifyTailFeeMigration.s.sol:VerifyTailFeeMigration
    ;;
  prepare-launchpad-shares)
    [[ "$network" == "mainnet" ]] || { echo "launchpad shares deployment is mainnet-only" >&2; exit 1; }
    WRITE_LAUNCHPAD_SHARES_MANIFEST=true forge script script/PrepareLaunchpadSharesDeployment.s.sol:PrepareLaunchpadSharesDeployment --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-launchpad-shares-schedule)
    [[ "$network" == "mainnet" ]] || { echo "launchpad shares governance is mainnet-only" >&2; exit 1; }
    WRITE_LAUNCHPAD_SHARES_SCHEDULE=true forge script script/PrepareLaunchpadSharesSchedule.s.sol:PrepareLaunchpadSharesSchedule
    ;;
  verify-launchpad-shares)
    [[ "$network" == "mainnet" ]] || { echo "launchpad shares verification is mainnet-only" >&2; exit 1; }
    forge script script/VerifyLaunchpadShares.s.sol:VerifyLaunchpadShares
    ;;
  deploy-fem-buyback)
    [[ "$network" == "mainnet" ]] || { echo "FEM buyback deployment is mainnet-only" >&2; exit 1; }
    WRITE_FEM_BUYBACK_MANIFEST=true forge script script/PrepareFemBuybackDeployment.s.sol:PrepareFemBuybackDeployment --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  prepare-fem-buyback-schedule)
    [[ "$network" == "mainnet" ]] || { echo "FEM buyback governance is mainnet-only" >&2; exit 1; }
    WRITE_FEM_BUYBACK_SCHEDULE=true forge script script/PrepareFemBuybackSchedule.s.sol:PrepareFemBuybackSchedule
    ;;
  verify-fem-buyback)
    [[ "$network" == "mainnet" ]] || { echo "FEM buyback verification is mainnet-only" >&2; exit 1; }
    forge script script/VerifyFemBuyback.s.sol:VerifyFemBuyback
    ;;
  deploy-prediction-markets)
    [[ "$network" == "mainnet" ]] || { echo "prediction deployment is mainnet-only" >&2; exit 1; }
    WRITE_PREDICTION_MANIFEST=true forge script script/PreparePredictionMarketDeployment.s.sol:PreparePredictionMarketDeployment --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
  verify-prediction-markets)
    [[ "$network" == "mainnet" ]] || { echo "prediction verification is mainnet-only" >&2; exit 1; }
    forge script script/VerifyPredictionMarketDeployment.s.sol:VerifyPredictionMarketDeployment
    ;;
  deploy-launch)
    [[ "$chain" == "plasma" ]] || { echo "deploy-launch is for the plasma selector only" >&2; exit 1; }
    forge script script/PrepareLaunchStackDeployment.s.sol:PrepareLaunchStackDeployment --sender "$DEPLOYER_ADDRESS" --broadcast
    ;;
esac
