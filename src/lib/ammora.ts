import {
  createPublicClient,
  createWalletClient,
  custom,
  formatEther,
  formatUnits,
  http,
  parseUnits,
  type Address,
  type Hash,
  type Hex,
} from 'viem';
import * as AmmoraSDK from '@ammora-protocol/sdk';
import {
  GIWA_CHAIN_ID,
  GIWA_RPC_URL,
  giwaSepolia,
} from '../config/giwaSepolia';

export const LAUNCH_TOKEN_DECIMALS = 9;
export const QUOTE_WETH_DECIMALS = 18;

export interface TxPlan {
  title: string;
  description: string;
  to: Address;
  data: Hex;
  value: bigint;
  expectedFeeBps: number;
  estimatedGas?: bigint;
  approvalRequired?: {
    token: Address;
    spender: Address;
    amount: bigint;
  };
}

export interface DeploymentSummary {
  sdkVersion: string;
  chainId: number;
  rpcUrl: string;
  registryAddress: string;
  launchFactoryAddress: string;
  wethAddress: string;
  rawCatalogKeys: string[];
}

function toSafeBigInt(val: unknown, fallback = 0n): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return BigInt(Math.trunc(val));
  }
  if (typeof val === 'string' && val.trim() !== '') {
    try {
      return BigInt(val.trim());
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeDecimals(raw: unknown): number {
  const num = Number(raw ?? LAUNCH_TOKEN_DECIMALS);
  if (!Number.isInteger(num) || num < 0 || num > 9) {
    throw new Error(
      'launch.tokenDecimals must be an unsigned integer no greater than 9'
    );
  }
  return num;
}

export const publicClient = createPublicClient({
  chain: giwaSepolia,
  transport: http(GIWA_RPC_URL),
});

export function getWalletClient() {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) {
    throw new Error('EVM wallet not found. Please install MetaMask or Rabby.');
  }
  return createWalletClient({
    chain: giwaSepolia,
    transport: custom(eth),
  });
}

export async function switchToGiwaSepolia(): Promise<void> {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) {
    throw new Error('EVM wallet not found.');
  }
  const hexChainId = `0x${GIWA_CHAIN_ID.toString(16)}`;
  try {
    await eth.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (err: any) {
    if (err?.code === 4902) {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: giwaSepolia.name,
            nativeCurrency: giwaSepolia.nativeCurrency,
            rpcUrls: [GIWA_RPC_URL],
            blockExplorerUrls: [giwaSepolia.blockExplorers.default.url],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export function inspectAmmoraDeployment(): DeploymentSummary {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const catalog =
    sdkAny.AMMORA_DEPLOYMENTS ||
    sdkAny.RELEASE_MANIFESTS ||
    sdkAny.DEPLOYMENTS ||
    {};

  const giwaEntry =
    catalog[GIWA_CHAIN_ID] ||
    catalog[String(GIWA_CHAIN_ID)] ||
    catalog['giwa-sepolia'] ||
    catalog['giwaSepolia'] ||
    {};

  return {
    sdkVersion: '0.4.2',
    chainId: GIWA_CHAIN_ID,
    rpcUrl: GIWA_RPC_URL,
    registryAddress:
      giwaEntry.registry ||
      giwaEntry.Registry ||
      giwaEntry.contracts?.registry ||
      '0x0000000000000000000000000000000000000000',
    launchFactoryAddress:
      giwaEntry.launchFactory ||
      giwaEntry.LaunchFactory ||
      giwaEntry.contracts?.launchFactory ||
      '0x0000000000000000000000000000000000000000',
    wethAddress:
      giwaEntry.weth ||
      giwaEntry.WETH ||
      giwaEntry.contracts?.weth ||
      '0x4200000000000000000000000000000000000006',
    rawCatalogKeys: Object.keys(sdkAny),
  };
}

export async function planRegisterConfig(params: {
  owner: Address;
  partnerFeeRecipient: Address;
  partnerLpRecipient: Address;
  ownerFeeBps: number;
  totalSupplyTokens: string;
  graduationTargetEth: string;
  tokenDecimals?: number;
}): Promise<TxPlan> {
  try {
    const sdkAny = AmmoraSDK as Record<string, any>;
    const deployment = inspectAmmoraDeployment();

    const decimals = normalizeDecimals(params.tokenDecimals);
    const totalSupplyRaw = parseUnits(
      params.totalSupplyTokens || '1000000000',
      decimals
    );
    const graduationTargetRaw = parseUnits(
      params.graduationTargetEth || '2',
      QUOTE_WETH_DECIMALS
    );

    if (typeof sdkAny.buildCreateAmmoraV4Config === 'function') {
      const built = await sdkAny.buildCreateAmmoraV4Config({
        chainId: GIWA_CHAIN_ID,
        owner: params.owner,
        partnerFeeRecipient: params.partnerFeeRecipient,
        partnerLpRecipient: params.partnerLpRecipient,
        partnerFeeBps: params.ownerFeeBps,
        tokenDecimals: decimals,
        totalSupply: totalSupplyRaw,
        graduationTarget: graduationTargetRaw,
      });

      const txObj = built?.tx ?? built?.transaction ?? built ?? {};

      return {
        title: 'Register Launchpad Config (V4)',
        description: `Owner: ${params.owner}, decimals: ${decimals}, fee: ${(params.ownerFeeBps / 100).toFixed(2)}%, graduation target: ${params.graduationTargetEth} WETH`,
        to: (txObj.to || built?.to || deployment.registryAddress) as Address,
        data: (txObj.data || built?.data || '0x') as Hex,
        value: toSafeBigInt(txObj.value ?? built?.value, 0n),
        expectedFeeBps: params.ownerFeeBps,
      };
    }

    throw new Error(
      'buildCreateAmmoraV4Config not found in @ammora-protocol/sdk.'
    );
  } catch (err) {
    console.error('planRegisterConfig error:', err);
    throw err;
  }
}

export async function planCreateLaunch(params: {
  creator: Address;
  configId: string;
  name: string;
  symbol: string;
  metadataUri: string;
  feeBps: number;
  tokenDecimals?: number;
}): Promise<TxPlan> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const deployment = inspectAmmoraDeployment();
  const decimals = normalizeDecimals(params.tokenDecimals);

  const rawIdStr = params.configId.trim();
  const parsedConfigId = /^\d+$/.test(rawIdStr) ? BigInt(rawIdStr) : 0n;

  if (typeof sdkAny.buildCreateAmmoraV4Launch !== 'function') {
    throw new Error(
      'buildCreateAmmoraV4Launch not found in @ammora-protocol/sdk.'
    );
  }

  const payloads: Array<{ label: string; input: Record<string, any> }> = [
    {
      label: 'launch-object',
      input: {
        chainId: GIWA_CHAIN_ID,
        creator: params.creator,
        configId: parsedConfigId,
        launch: {
          name: params.name,
          symbol: params.symbol,
          metadataUri: params.metadataUri,
          tokenDecimals: decimals,
        },
      },
    },
    {
      label: 'flat-object',
      input: {
        chainId: GIWA_CHAIN_ID,
        creator: params.creator,
        configId: parsedConfigId,
        name: params.name,
        symbol: params.symbol,
        metadataUri: params.metadataUri,
        tokenDecimals: decimals,
      },
    },
  ];

  let lastError: unknown;

  for (const candidate of payloads) {
    try {
      const built = await sdkAny.buildCreateAmmoraV4Launch(candidate.input);
      console.log(
        `buildCreateAmmoraV4Launch [${candidate.label}] result:`,
        built
      );

      const txObj = built?.tx ?? built?.transaction ?? built ?? {};
      return {
        title: `Launch Token ${params.name} (${params.symbol})`,
        description: `Config ID: ${parsedConfigId.toString()} · Decimals: ${decimals} · Metadata: ${params.metadataUri || 'none'}`,
        to: (txObj.to || built?.to || deployment.launchFactoryAddress) as Address,
        data: (txObj.data || built?.data || '0x') as Hex,
        value: toSafeBigInt(txObj.value ?? built?.value, 0n),
        expectedFeeBps: params.feeBps,
      };
    } catch (err) {
      lastError = err;
      console.warn(
        `buildCreateAmmoraV4Launch [${candidate.label}] failed:`,
        err
      );
    }
  }

  console.error('planCreateLaunch final error:', lastError);
  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to build launch transaction with @ammora-protocol/sdk.');
}

export async function quoteAndPlanCurveTrade(params: {
  trader: Address;
  curveAddress: Address;
  side: 'buy' | 'sell';
  amountDecimal: string;
  slippageBps: number;
  feeBps: number;
  tokenDecimals?: number;
}): Promise<{
  quotedOutFormatted: string;
  minOutFormatted: string;
  plan: TxPlan;
}> {
  try {
    const sdkAny = AmmoraSDK as Record<string, any>;
    const tokenDecimals = normalizeDecimals(params.tokenDecimals);

    const inDecimals =
      params.side === 'buy' ? QUOTE_WETH_DECIMALS : tokenDecimals;
    const outDecimals =
      params.side === 'buy' ? tokenDecimals : QUOTE_WETH_DECIMALS;

    const amountInRaw = parseUnits(params.amountDecimal, inDecimals);

    if (sdkAny.AmmoraV4LaunchCurveClient) {
      const curveClient = new sdkAny.AmmoraV4LaunchCurveClient({
        publicClient,
        curveAddress: params.curveAddress,
        chainId: GIWA_CHAIN_ID,
      });

      const quote =
        params.side === 'buy'
          ? await curveClient.quoteBuy({ amountIn: amountInRaw })
          : await curveClient.quoteSell({ amountIn: amountInRaw });

      const expectedOut = toSafeBigInt(
        quote?.amountOut ?? quote?.outputAmount ?? quote?.outAmount,
        0n
      );
      const minOut =
        (expectedOut * BigInt(Math.max(0, 10000 - params.slippageBps))) / 10000n;

      const tx =
        params.side === 'buy'
          ? await curveClient.buildBuy({
              recipient: params.trader,
              amountIn: amountInRaw,
              minAmountOut: minOut,
            })
          : await curveClient.buildSell({
              recipient: params.trader,
              amountIn: amountInRaw,
              minAmountOut: minOut,
            });

      const txObj = tx?.tx ?? tx?.transaction ?? tx ?? {};

      return {
        quotedOutFormatted: formatUnits(expectedOut, outDecimals),
        minOutFormatted: formatUnits(minOut, outDecimals),
        plan: {
          title:
            params.side === 'buy'
              ? `Buy on Curve (${params.amountDecimal} input)`
              : `Sell on Curve (${params.amountDecimal} tokens)`,
          description: `Curve: ${params.curveAddress} · Slippage: ${(params.slippageBps / 100).toFixed(2)}%`,
          to: (txObj.to || tx?.to || params.curveAddress) as Address,
          data: (txObj.data || tx?.data || '0x') as Hex,
          value: toSafeBigInt(txObj.value ?? tx?.value, 0n),
          expectedFeeBps: params.feeBps,
        },
      };
    }

    throw new Error(
      'AmmoraV4LaunchCurveClient not found in @ammora-protocol/sdk.'
    );
  } catch (err) {
    console.error('quoteAndPlanCurveTrade error:', err);
    throw err;
  }
}

export async function planCurveMigration(params: {
  caller: Address;
  curveAddress: Address;
  feeBps: number;
}): Promise<TxPlan> {
  try {
    const sdkAny = AmmoraSDK as Record<string, any>;
    const blockNumber = await publicClient.getBlockNumber();

    if (typeof sdkAny.planMigrateAtBlock === 'function') {
      const migration = await sdkAny.planMigrateAtBlock({
        publicClient,
        curveAddress: params.curveAddress,
        caller: params.caller,
        blockNumber,
      });

      const txObj = migration?.tx ?? migration?.transaction ?? migration ?? {};

      return {
        title: 'Migrate Curve to Liquidity Pool (Graduation)',
        description: `ALC Curve: ${params.curveAddress} · Block: ${blockNumber.toString()}`,
        to: (txObj.to || migration?.to || params.curveAddress) as Address,
        data: (txObj.data || migration?.data || '0x') as Hex,
        value: toSafeBigInt(txObj.value ?? migration?.value, 0n),
        expectedFeeBps: params.feeBps,
      };
    }

    throw new Error('planMigrateAtBlock not found in @ammora-protocol/sdk.');
  } catch (err) {
    console.error('planCurveMigration error:', err);
    throw err;
  }
}

export async function executeConfirmedTx(
  account: Address,
  plan: TxPlan
): Promise<{ hash: Hash; status: 'success' | 'reverted' }> {
  const walletClient = getWalletClient();

  await publicClient.call({
    account,
    to: plan.to,
    data: plan.data,
    value: plan.value,
  });

  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: plan.to,
    data: plan.data,
    value: plan.value,
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return {
    hash,
    status: receipt.status,
  };
}

export function formatEthBalance(wei: bigint): string {
  return Number(formatEther(wei)).toFixed(5);
}
