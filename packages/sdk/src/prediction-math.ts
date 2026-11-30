export const PREDICTION_PRICE_SCALE = 10n ** 18n;
export const MAX_PREDICTION_FEE_BPS = 1_000n;
const BPS = 10_000n;

function assertTick(tickX18: bigint): bigint {
  if (tickX18 <= 0n || tickX18 >= PREDICTION_PRICE_SCALE || PREDICTION_PRICE_SCALE % tickX18 !== 0n) {
    throw new RangeError('Prediction tick must divide the 0-to-1 price range exactly');
  }
  return tickX18;
}

function assertPrice(priceX18: bigint): bigint {
  if (priceX18 <= 0n || priceX18 >= PREDICTION_PRICE_SCALE) {
    throw new RangeError('Prediction price must be strictly between 0 and 1');
  }
  return priceX18;
}

export function predictionBinCount(tickX18: bigint): bigint {
  return PREDICTION_PRICE_SCALE / assertTick(tickX18);
}

export function predictionPriceFromBin(binId: bigint, tickX18: bigint): bigint {
  const count = predictionBinCount(tickX18);
  if (binId <= 0n || binId >= count) throw new RangeError('Prediction bin is outside the tradable range');
  return binId * tickX18;
}

export function predictionBinFromPrice(priceX18: bigint, tickX18: bigint): bigint {
  const count = predictionBinCount(tickX18);
  if (priceX18 < tickX18) return 1n;
  if (priceX18 >= PREDICTION_PRICE_SCALE - tickX18) return count - 1n;
  return priceX18 / tickX18;
}

export function outcomeForCollateral(collateralAmount: bigint, priceX18: bigint): bigint {
  return (collateralAmount * PREDICTION_PRICE_SCALE) / assertPrice(priceX18);
}

export function collateralForOutcome(outcomeAmount: bigint, priceX18: bigint): bigint {
  const numerator = outcomeAmount * assertPrice(priceX18);
  return (numerator + PREDICTION_PRICE_SCALE - 1n) / PREDICTION_PRICE_SCALE;
}

export function predictionLiquidityValue(
  outcomeAmount: bigint,
  collateralAmount: bigint,
  priceX18: bigint,
): bigint {
  return collateralAmount + (outcomeAmount * assertPrice(priceX18)) / PREDICTION_PRICE_SCALE;
}

export function predictionTimeFeeBps(
  remainingSeconds: bigint,
  windowSeconds: bigint,
  maxTimeFeeBps: bigint,
): bigint {
  if (windowSeconds <= 0n || maxTimeFeeBps < 0n || maxTimeFeeBps > MAX_PREDICTION_FEE_BPS) {
    throw new RangeError('Invalid prediction time-fee configuration');
  }
  if (remainingSeconds >= windowSeconds) return 0n;
  const elapsed = windowSeconds - remainingSeconds;
  const progressX18 = (elapsed * PREDICTION_PRICE_SCALE) / windowSeconds;
  return (maxTimeFeeBps * progressX18 * progressX18) /
    (PREDICTION_PRICE_SCALE * PREDICTION_PRICE_SCALE);
}

export function predictionTotalFeeBps(baseFeeBps: bigint, timeFeeBps: bigint, volatilityFeeBps: bigint): bigint {
  const values = [baseFeeBps, timeFeeBps, volatilityFeeBps];
  if (values.some(value => value < 0n || value > MAX_PREDICTION_FEE_BPS)) {
    throw new RangeError('Invalid prediction fee component');
  }
  const total = baseFeeBps + timeFeeBps + volatilityFeeBps;
  return total > MAX_PREDICTION_FEE_BPS ? MAX_PREDICTION_FEE_BPS : total;
}

export function predictionFeeAmount(amount: bigint, feeBps: bigint): bigint {
  if (amount < 0n || feeBps < 0n || feeBps > MAX_PREDICTION_FEE_BPS) {
    throw new RangeError('Invalid prediction fee amount');
  }
  return (amount * feeBps + BPS - 1n) / BPS;
}
