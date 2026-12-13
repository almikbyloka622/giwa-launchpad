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

export const publicClient = createPublicClient({
  chain: giwaSepolia,
  transport: http(GIWA_RPC_URL),
});

export function getWalletClient() {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) {
    throw new Error('EVM-кошелёк не найден. Установите MetaMask или Rabby.');
  }
  return createWalletClient({
    chain: giwaSepolia,
    transport: custom(eth),
  });
}

export async function switchToGiwaSepolia(): Promise<void> {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) {
    throw new Error('EVM-кошелёк не найден.');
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

/**
 * Читает встроенный каталог деплойментов и экспорты @ammora-protocol/sdk
 * для GIWA Sepolia (chainId 91342).
 */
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
      'Проверьте каталог SDK при запуске',
    launchFactoryAddress:
      giwaEntry.launchFactory ||
      giwaEntry.LaunchFactory ||
      giwaEntry.contracts?.launchFactory ||
      'Проверьте каталог SDK при запуске',
    wethAddress:
      giwaEntry.weth ||
      giwaEntry.WETH ||
      giwaEntry.contracts?.weth ||
      '0x4200000000000000000000000000000000000006',
    rawCatalogKeys: Object.keys(sdkAny),
  };
}

/**
 * Готовит план регистрации Config для оператора лаунчпада (без отправки в сеть).
 */
export async function planRegisterConfig(params: {
  owner: Address;
  partnerFeeRecipient: Address;
  partnerLpRecipient: Address;
  ownerFeeBps: number;
  totalSupplyTokens: string;
  graduationTargetEth: string;
}): Promise<TxPlan> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const deployment = inspectAmmoraDeployment();

  const totalSupplyRaw = parseUnits(params.totalSupplyTokens || '1000000000', 18);
  const graduationTargetRaw = parseUnits(params.graduationTargetEth || '2', 18);

  if (typeof sdkAny.buildCreateAmmoraV4Config === 'function') {
    const built = await sdkAny.buildCreateAmmoraV4Config({
      chainId: GIWA_CHAIN_ID,
      owner: params.owner,
      partnerFeeRecipient: params.partnerFeeRecipient,
      partnerLpRecipient: params.partnerLpRecipient,
      partnerFeeBps: params.ownerFeeBps,
      totalSupply: totalSupplyRaw,
      graduationTarget: graduationTargetRaw,
    });

    return {
      title: 'Регистрация Config лаунчпада (V4)',
      description: `Владелец: ${params.owner}, комиссия: ${(params.ownerFeeBps / 100).toFixed(2)}%, цель градуации: ${params.graduationTargetEth} WETH`,
      to: (built.to || deployment.registryAddress) as Address,
      data: (built.data || '0x') as Hex,
      value: BigInt(built.value || 0),
      expectedFeeBps: params.ownerFeeBps,
    };
  }

  throw new Error(
    'Метод buildCreateAmmoraV4Config не найден в текущем бандле. Проверьте версию @ammora-protocol/sdk@0.4.2.'
  );
}

/**
 * Готовит план создания токена по зарегистрированному Config ID.
 */
export async function planCreateLaunch(params: {
  creator: Address;
  configId: string;
  name: string;
  symbol: string;
  metadataUri: string;
  feeBps: number;
}): Promise<TxPlan> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const deployment = inspectAmmoraDeployment();

  if (typeof sdkAny.buildCreateAmmoraV4Launch === 'function') {
    const built = await sdkAny.buildCreateAmmoraV4Launch({
      chainId: GIWA_CHAIN_ID,
      creator: params.creator,
      configId: BigInt(params.configId),
      name: params.name,
      symbol: params.symbol,
      metadataUri: params.metadataUri,
    });

    return {
      title: `Выпуск токена ${params.name} (${params.symbol})`,
      description: `Config ID: ${params.configId} · Metadata: ${params.metadataUri || 'без URI'}`,
      to: (built.to || deployment.launchFactoryAddress) as Address,
      data: (built.data || '0x') as Hex,
      value: BigInt(built.value || 0),
      expectedFeeBps: params.feeBps,
    };
  }

  throw new Error(
    'Метод buildCreateAmmoraV4Launch не найден в текущем бандле.'
  );
}

/**
 * Котировка и подготовка транзакции покупки/продажи на bonding curve (ALC).
 */
export async function quoteAndPlanCurveTrade(params: {
  trader: Address;
  curveAddress: Address;
  side: 'buy' | 'sell';
  amountDecimal: string;
  slippageBps: number;
  feeBps: number;
}): Promise<{
  quotedOutFormatted: string;
  minOutFormatted: string;
  plan: TxPlan;
}> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const amountInRaw = parseUnits(params.amountDecimal, 18);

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

    const expectedOut = BigInt(quote.amountOut ?? quote.outputAmount ?? 0n);
    const minOut =
      (expectedOut * BigInt(10000 - params.slippageBps)) / 10000n;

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

    return {
      quotedOutFormatted: formatUnits(expectedOut, 18),
      minOutFormatted: formatUnits(minOut, 18),
      plan: {
        title:
          params.side === 'buy'
            ? `Покупка на кривой (${params.amountDecimal} WETH/ETH)`
            : `Продажа на кривой (${params.amountDecimal} токенов)`,
        description: `Кривая: ${params.curveAddress} · Slippage: ${(params.slippageBps / 100).toFixed(2)}%`,
        to: (tx.to || params.curveAddress) as Address,
        data: (tx.data || '0x') as Hex,
        value: BigInt(tx.value || 0),
        expectedFeeBps: params.feeBps,
      },
    };
  }

  throw new Error('AmmoraV4LaunchCurveClient не найден в @ammora-protocol/sdk.');
}

/**
 * Проверка готовности к градуации и подготовка отдельной транзакции миграции в пул ликвидности.
 */
export async function planCurveMigration(params: {
  caller: Address;
  curveAddress: Address;
  feeBps: number;
}): Promise<TxPlan> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const blockNumber = await publicClient.getBlockNumber();

  if (typeof sdkAny.planMigrateAtBlock === 'function') {
    const migration = await sdkAny.planMigrateAtBlock({
      publicClient,
      curveAddress: params.curveAddress,
      caller: params.caller,
      blockNumber,
    });

    return {
      title: 'Миграция кривой в пул ликвидности (Graduation)',
      description: `ALC кривая: ${params.curveAddress} · Блок проверки: ${blockNumber.toString()}`,
      to: (migration.to || params.curveAddress) as Address,
      data: (migration.data || '0x') as Hex,
      value: BigInt(migration.value || 0),
      expectedFeeBps: params.feeBps,
    };
  }

  throw new Error('Метод planMigrateAtBlock не найден в @ammora-protocol/sdk.');
}

/**
 * Отправка подтверждённого пользователем плана транзакции.
 */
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
