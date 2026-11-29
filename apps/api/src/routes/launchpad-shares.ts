import { launchpadRevenueVaultAbi, launchpadRevenueVaultFactoryAbi } from '@fomeora/contracts-sdk';
import { prisma } from '@fomeora/database';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  encodeFunctionData,
  formatUnits,
  getAddress,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
} from 'viem';
import { z } from 'zod';

import type { ApiChainClient } from '../core/chain-client.js';

const address = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/)
  .transform(value => getAddress(value));
const decimal = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .max(80);
const launchpadParams = z.object({ id: z.string().regex(/^\d+$/).transform(BigInt) });
const walletBody = z.object({ walletAddress: address }).strict();
const createBody = walletBody
  .extend({
    shareSymbol: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{2,12}$/),
    minimumOwnerBps: z.number().int().min(2_000).max(10_000),
  })
  .strict();
const saleBody = walletBody
  .extend({
    shares: decimal,
    pricePerShare: decimal,
    deadline: z.string().datetime(),
  })
  .strict();
const buyBody = walletBody.extend({ shares: decimal }).strict();
const transferBody = walletBody.extend({ recipient: address, shares: decimal }).strict();
const detailsQuery = z.object({ walletAddress: address.optional() });
const erc20Abi = parseAbi([
  'function allowance(address owner,address spender) view returns (uint256)',
  'function approve(address spender,uint256 amount) returns (bool)',
]);

class ShareRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code);
  }
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof ShareRouteError)
    return reply.status(error.status).send({ error: error.code });
  if (error instanceof RangeError) return reply.status(400).send({ error: 'INVALID_TOKEN_AMOUNT' });
  return reply.status(500).send({ error: 'LAUNCHPAD_SHARE_REQUEST_FAILED' });
}

function transaction(chainId: number, to: Address, data: Hex) {
  return { chainId, to, data, value: '0x0' as Hex };
}

async function launchpadRecord(chainId: number, launchpadId: bigint) {
  const launchpad = await prisma.launchpad.findFirst({
    where: { chainId, launchpadId, canonical: true },
    include: {
      revenueVault: {
        include: {
          balances: { where: { balance: { gt: 0 } }, orderBy: { balance: 'desc' }, take: 100 },
        },
      },
    },
  });
  if (!launchpad) throw new ShareRouteError(404, 'LAUNCHPAD_NOT_FOUND');
  return launchpad;
}

async function quoteMetadata(chainId: number, quoteToken: string) {
  const asset = await prisma.assetCatalog.findUnique({
    where: { chainId_address: { chainId, address: quoteToken.toLowerCase() } },
    select: { decimals: true, symbol: true, logoUrl: true },
  });
  return asset ?? { decimals: 18, symbol: 'QUOTE', logoUrl: null };
}

function launchpadLogo(metadataUri: string): string | null {
  try {
    const prefix = 'data:application/json;base64,';
    if (!metadataUri.startsWith(prefix)) return null;
    const metadata = JSON.parse(
      Buffer.from(metadataUri.slice(prefix.length), 'base64').toString('utf8')
    ) as { logo?: unknown };
    return typeof metadata.logo === 'string' ? metadata.logo : null;
  } catch {
    return null;
  }
}

export async function registerLaunchpadShareRoutes(
  app: FastifyInstance,
  chainId: number,
  client: ApiChainClient,
  factory?: Address
) {
  app.get('/v1/launchpad-shares/activity', async (request, reply) => {
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(50).default(20),
        launchpad: z
          .string()
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .optional(),
      })
      .safeParse(request.query);
    if (!query.success) return reply.status(400).send({ error: 'INVALID_SHARE_ACTIVITY' });
    try {
      const events = await prisma.launchpadShareEvent.findMany({
        where: {
          chainId,
          canonical: true,
          eventType: { in: ['vault_created', 'purchase', 'revenue_claimed'] },
          vault: {
            canonical: true,
            ...(query.data.launchpad ? { launchpad: { slug: query.data.launchpad } } : {}),
          },
        },
        include: { vault: { include: { launchpad: true } } },
        orderBy: [{ timestamp: 'desc' }, { logIndex: 'desc' }],
        take: query.data.limit,
      });
      const accounts = [...new Set(events.flatMap(event => (event.actor ? [event.actor] : [])))];
      const wallets = accounts.length
        ? await prisma.wallet.findMany({
            where: { address: { in: accounts } },
            include: {
              user: { select: { handle: true, name: true, avatarUrl: true, banned: true } },
            },
          })
        : [];
      const users = new Map(
        wallets.filter(wallet => !wallet.user.banned).map(wallet => [wallet.address, wallet.user])
      );
      const quoteMetadataByToken = new Map<string, Awaited<ReturnType<typeof quoteMetadata>>>();
      for (const token of [...new Set(events.map(event => event.vault.quoteToken))]) {
        quoteMetadataByToken.set(token, await quoteMetadata(chainId, token));
      }
      return {
        data: events.map(event => {
          const quote = quoteMetadataByToken.get(event.vault.quoteToken)!;
          const user = event.actor ? (users.get(event.actor) ?? null) : null;
          return {
            id: `${event.transactionHash}:${event.logIndex}`,
            type: event.eventType as 'vault_created' | 'purchase' | 'revenue_claimed',
            launchpadId: event.vault.launchpadId.toString(),
            launchpadName: event.vault.launchpad.name,
            launchpadSlug: event.vault.launchpad.slug,
            launchpadLogoUrl: launchpadLogo(event.vault.launchpad.metadataUri),
            account: getAddress(event.actor!),
            sharesRaw: event.shares?.toFixed(0) ?? null,
            quoteAmountRaw: event.quoteAmount?.toFixed(0) ?? '0',
            quoteSymbol: quote.symbol,
            quoteDecimals: quote.decimals,
            transactionHash: event.transactionHash,
            createdAt: event.timestamp.toISOString(),
            user: user ? { handle: user.handle, name: user.name, avatarUrl: user.avatarUrl } : null,
          };
        }),
      };
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.get('/v1/launchpad-shares/portfolio', async (request, reply) => {
    const query = z.object({ walletAddress: address }).safeParse(request.query);
    if (!query.success) return reply.status(400).send({ error: 'INVALID_SHARE_PORTFOLIO' });
    const account = query.data.walletAddress.toLowerCase();
    try {
      const balances = await prisma.launchpadShareBalance.findMany({
        where: { chainId, account, vault: { canonical: true } },
        include: { vault: { include: { launchpad: true } } },
        orderBy: { balance: 'desc' },
      });
      const projected = await Promise.all(
        balances.map(async item => {
          const quote = await quoteMetadata(chainId, item.vault.quoteToken);
          const claimable = await client.readContract({
            address: getAddress(item.vault.address),
            abi: launchpadRevenueVaultAbi,
            functionName: 'claimableRevenue',
            args: [query.data.walletAddress],
          });
          return {
            launchpadId: item.vault.launchpadId.toString(),
            launchpadName: item.vault.launchpad.name,
            launchpadSlug: item.vault.launchpad.slug,
            launchpadLogoUrl: launchpadLogo(item.vault.launchpad.metadataUri),
            vault: getAddress(item.vault.address),
            quoteToken: getAddress(item.vault.quoteToken),
            quoteSymbol: quote.symbol,
            quoteDecimals: quote.decimals,
            balanceRaw: item.balance.toFixed(0),
            claimableRaw: claimable.toString(),
          };
        })
      );
      const data = projected.filter(
        item => BigInt(item.balanceRaw) > 0n || BigInt(item.claimableRaw) > 0n
      );
      return { data };
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.get('/v1/launchpads/:id/shares', async (request, reply) => {
    const params = launchpadParams.safeParse(request.params);
    const query = detailsQuery.safeParse(request.query);
    if (!params.success || !query.success)
      return reply.status(400).send({ error: 'INVALID_SHARE_QUERY' });
    try {
      const launchpad = await launchpadRecord(chainId, params.data.id);
      const quote = await quoteMetadata(chainId, launchpad.quoteToken);
      const vault = launchpad.revenueVault;
      if (!vault?.canonical) {
        return {
          launchpadId: launchpad.launchpadId.toString(),
          enabled: Boolean(factory),
          vault: null,
          notice: 'Revenue from new launches only.',
        };
      }
      let viewerBalance = 0n;
      let viewerClaimable = 0n;
      const holderCount = await prisma.launchpadShareBalance.count({
        where: {
          chainId,
          vaultAddress: vault.address,
          balance: { gt: 0 },
          account: { not: vault.address },
        },
      });
      if (query.data.walletAddress) {
        [viewerBalance, viewerClaimable] = await Promise.all([
          client.readContract({
            address: getAddress(vault.address),
            abi: launchpadRevenueVaultAbi,
            functionName: 'balanceOf',
            args: [query.data.walletAddress],
          }),
          client.readContract({
            address: getAddress(vault.address),
            abi: launchpadRevenueVaultAbi,
            functionName: 'claimableRevenue',
            args: [query.data.walletAddress],
          }),
        ]);
      }
      return {
        launchpadId: launchpad.launchpadId.toString(),
        enabled: true,
        notice: 'Revenue from new launches only.',
        vault: {
          address: getAddress(vault.address),
          owner: getAddress(vault.owner),
          quoteToken: getAddress(vault.quoteToken),
          quoteSymbol: quote.symbol,
          quoteDecimals: quote.decimals,
          quoteLogoUrl: quote.logoUrl,
          totalSharesRaw: vault.totalShares.toFixed(0),
          minimumOwnerSharesRaw: vault.minimumOwnerShares.toFixed(0),
          sale: {
            sharesRemainingRaw: vault.saleSharesRemaining.toFixed(0),
            pricePerShareRaw: vault.salePricePerShare.toFixed(0),
            pricePerShare: formatUnits(BigInt(vault.salePricePerShare.toFixed(0)), quote.decimals),
            deadline: vault.saleDeadline?.toISOString() ?? null,
          },
          ownerLockedUntil: vault.ownerLockedUntil?.toISOString() ?? null,
          totalRevenueReceivedRaw: vault.totalRevenueReceived.toFixed(0),
          totalRevenueClaimedRaw: vault.totalRevenueClaimed.toFixed(0),
          holderCount,
          holders: vault.balances
            .filter(item => item.account !== vault.address)
            .map(item => ({
              account: getAddress(item.account),
              balanceRaw: item.balance.toFixed(0),
            })),
          viewer: {
            balanceRaw: viewerBalance.toString(),
            claimableRaw: viewerClaimable.toString(),
            claimable: formatUnits(viewerClaimable, quote.decimals),
          },
        },
      };
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.post(
    '/v1/launchpads/:id/shares/create-prepare',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = createBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_VAULT_CREATION' });
      try {
        if (!factory) throw new ShareRouteError(503, 'LAUNCHPAD_SHARES_NOT_DEPLOYED');
        const launchpad = await launchpadRecord(chainId, params.data.id);
        if (launchpad.owner.toLowerCase() !== body.data.walletAddress.toLowerCase())
          throw new ShareRouteError(403, 'LAUNCHPAD_OWNER_REQUIRED');
        if (launchpad.revenueVault?.canonical)
          throw new ShareRouteError(409, 'REVENUE_VAULT_EXISTS');
        return {
          transaction: transaction(
            chainId,
            factory,
            encodeFunctionData({
              abi: launchpadRevenueVaultFactoryAbi,
              functionName: 'createRevenueVault',
              args: [
                launchpad.launchpadId,
                body.data.shareSymbol.toUpperCase(),
                body.data.minimumOwnerBps,
              ],
            })
          ),
          notice: 'Revenue from new launches only.',
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/launchpads/:id/shares/sale-prepare',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = saleBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_SHARE_SALE' });
      try {
        const launchpad = await launchpadRecord(chainId, params.data.id);
        const vault = launchpad.revenueVault;
        if (!vault?.canonical) throw new ShareRouteError(409, 'REVENUE_VAULT_REQUIRED');
        if (vault.owner.toLowerCase() !== body.data.walletAddress.toLowerCase())
          throw new ShareRouteError(403, 'LAUNCHPAD_OWNER_REQUIRED');
        const quote = await quoteMetadata(chainId, vault.quoteToken);
        const shares = parseUnits(body.data.shares, 18);
        const price = parseUnits(body.data.pricePerShare, quote.decimals);
        const deadline = Math.floor(new Date(body.data.deadline).getTime() / 1_000);
        if (shares === 0n || price === 0n || deadline <= Math.floor(Date.now() / 1_000))
          throw new ShareRouteError(400, 'INVALID_SHARE_SALE');
        return {
          transaction: transaction(
            chainId,
            getAddress(vault.address),
            encodeFunctionData({
              abi: launchpadRevenueVaultAbi,
              functionName: 'configureSale',
              args: [shares, price, deadline],
            })
          ),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/launchpads/:id/shares/cancel-prepare',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = walletBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_SHARE_SALE' });
      try {
        const launchpad = await launchpadRecord(chainId, params.data.id);
        const vault = launchpad.revenueVault;
        if (!vault?.canonical) throw new ShareRouteError(409, 'REVENUE_VAULT_REQUIRED');
        if (vault.owner.toLowerCase() !== body.data.walletAddress.toLowerCase())
          throw new ShareRouteError(403, 'LAUNCHPAD_OWNER_REQUIRED');
        return {
          transaction: transaction(
            chainId,
            getAddress(vault.address),
            encodeFunctionData({ abi: launchpadRevenueVaultAbi, functionName: 'cancelSale' })
          ),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/launchpads/:id/shares/buy-prepare',
    { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = buyBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_SHARE_PURCHASE' });
      try {
        const launchpad = await launchpadRecord(chainId, params.data.id);
        const vault = launchpad.revenueVault;
        if (!vault?.canonical) throw new ShareRouteError(409, 'REVENUE_VAULT_REQUIRED');
        const shares = parseUnits(body.data.shares, 18);
        const remaining = BigInt(vault.saleSharesRemaining.toFixed(0));
        const price = BigInt(vault.salePricePerShare.toFixed(0));
        if (
          shares === 0n ||
          shares > remaining ||
          price === 0n ||
          !vault.saleDeadline ||
          vault.saleDeadline <= new Date()
        )
          throw new ShareRouteError(409, 'SHARE_SALE_UNAVAILABLE');
        const quoteAmount = (shares * price + 10n ** 18n - 1n) / 10n ** 18n;
        const vaultAddress = getAddress(vault.address);
        const allowance = await client.readContract({
          address: getAddress(vault.quoteToken),
          abi: erc20Abi,
          functionName: 'allowance',
          args: [body.data.walletAddress, vaultAddress],
        });
        return {
          quoteAmountRaw: quoteAmount.toString(),
          approval:
            allowance < quoteAmount
              ? transaction(
                  chainId,
                  getAddress(vault.quoteToken),
                  encodeFunctionData({
                    abi: erc20Abi,
                    functionName: 'approve',
                    args: [vaultAddress, quoteAmount],
                  })
                )
              : null,
          transaction: transaction(
            chainId,
            vaultAddress,
            encodeFunctionData({
              abi: launchpadRevenueVaultAbi,
              functionName: 'buyShares',
              args: [shares, quoteAmount, body.data.walletAddress],
            })
          ),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/launchpads/:id/shares/transfer-prepare',
    { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = transferBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_SHARE_TRANSFER' });
      try {
        if (body.data.recipient.toLowerCase() === body.data.walletAddress.toLowerCase())
          throw new ShareRouteError(400, 'SHARE_RECIPIENT_MUST_DIFFER');
        const launchpad = await launchpadRecord(chainId, params.data.id);
        const vault = launchpad.revenueVault;
        if (!vault?.canonical) throw new ShareRouteError(409, 'REVENUE_VAULT_REQUIRED');
        const shares = parseUnits(body.data.shares, 18);
        if (shares === 0n) throw new ShareRouteError(400, 'INVALID_SHARE_TRANSFER');
        const balance = await client.readContract({
          address: getAddress(vault.address),
          abi: launchpadRevenueVaultAbi,
          functionName: 'balanceOf',
          args: [body.data.walletAddress],
        });
        if (shares > balance) throw new ShareRouteError(409, 'INSUFFICIENT_SHARE_BALANCE');
        if (vault.owner.toLowerCase() === body.data.walletAddress.toLowerCase()) {
          if (vault.ownerLockedUntil && vault.ownerLockedUntil > new Date())
            throw new ShareRouteError(409, 'SHARE_OWNER_LOCK_ACTIVE');
          if (balance - shares < BigInt(vault.minimumOwnerShares.toFixed(0)))
            throw new ShareRouteError(409, 'OWNER_STAKE_PROTECTED');
        }
        return {
          transaction: transaction(
            chainId,
            getAddress(vault.address),
            encodeFunctionData({
              abi: launchpadRevenueVaultAbi,
              functionName: 'transfer',
              args: [body.data.recipient, shares],
            })
          ),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/launchpads/:id/shares/claim-prepare',
    { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = launchpadParams.safeParse(request.params);
      const body = walletBody.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_REVENUE_CLAIM' });
      try {
        const launchpad = await launchpadRecord(chainId, params.data.id);
        const vault = launchpad.revenueVault;
        if (!vault?.canonical) throw new ShareRouteError(409, 'REVENUE_VAULT_REQUIRED');
        const claimable = await client.readContract({
          address: getAddress(vault.address),
          abi: launchpadRevenueVaultAbi,
          functionName: 'claimableRevenue',
          args: [body.data.walletAddress],
        });
        if (claimable === 0n) throw new ShareRouteError(409, 'NO_REVENUE_TO_CLAIM');
        return {
          claimableRaw: claimable.toString(),
          transaction: transaction(
            chainId,
            getAddress(vault.address),
            encodeFunctionData({
              abi: launchpadRevenueVaultAbi,
              functionName: 'claimRevenue',
              args: [body.data.walletAddress],
            })
          ),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );
}
