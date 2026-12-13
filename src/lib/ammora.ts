import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  formatEther,
  formatUnits,
  http,
  parseAbi,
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
  sourceMode: 'sdk' | 'direct-abi';
}

export interface DeploymentSummary {
  sdkVersion: string;
  chainId: number;
  rpcUrl: string;
  registryAddress: Address;
  launchFactoryAddress: Address;
  wethAddress: Address;
  deploymentSourceName: string;
}

const ZERO_ADDRESS =
  '0x0000000000000000000000000000000000000000' as Address;
const DEFAULT_WETH =
  '0x4200000000000000000000000000000000000006' as Address;

const LAUNCH_FACTORY_ABI = parseAbi([
  'function createLaunchAndCall(uint256 configId, string name, string symbol, string metadataUri, bytes callData) external payable returns (address)',
]);

const REGISTRY_CONFIG_ABI = parseAbi([
  'function registerConfig(address owner, address partnerFeeRecipient, address partnerLpRecipient, uint16 ownerFeeBps, uint8 tokenDecimals, uint256 totalSupply, uint256 graduationTarget) external payable returns (uint256)',
]);

const CURVE_TRADE_ABI = parseAbi([
  'function buy(address recipient, uint256 amountIn, uint256 minAmountOut) external payable returns (uint256)',
  'function sell(address recipient, uint256 amountIn, uint256 minAmountOut) external returns (uint256)',
  'function migrate() external returns (address)',
]);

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

function toSafeAddress(val: unknown): Address | null {
  if (typeof val === 'string' && /^0x[a-fA-F0-9]{40}$/.test(val.trim())) {
    const addr = val.trim() as Address;
    return addr.toLowerCase() === ZERO_ADDRESS.toLowerCase() ? null : addr;
  }
  return null;
}

function toSafeHex(val: unknown, fallback: Hex = '0x'): Hex {
  if (typeof val === 'string' && /^0x[a-fA-F0-9]*$/.test(val.trim())) {
    return val.trim() as Hex;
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

function findAddressDeep(
  obj: unknown,
  keysPattern: RegExp,
  depth = 0,
  visited = new WeakSet<object>()
): Address | null {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  if (visited.has(obj)) return null;
  visited.add(obj);

  const record = obj as Record<string, unknown>;

  for (const [k, v] of Object.entries(record)) {
    if (keysPattern.test(k)) {
      const found = toSafeAddress(v);
      if (found) return found;
    }
  }

  for (const v of Object.values(record)) {
    if (v && typeof v === 'object') {
      const nested = findAddressDeep(v, keysPattern, depth + 1, visited);
      if (nested) return nested;
    }
  }

  return null;
}

function resolveSdkGiwaDeployment(): { name: string; value: any } {
  const sdkAny = AmmoraSDK as Record<string, any>;

  if (typeof sdkAny.getAmmoraDeployment === 'function') {
    for (const candidate of [
      'giwaSepoliaPermissionless',
      'giwaSepoliaAutoRouteDeployment',
      'giwaSepoliaAutoRoute',
      GIWA_CHAIN_ID,
      String(GIWA_CHAIN_ID),
    ]) {
      try {
        const res = sdkAny.getAmmoraDeployment(candidate);
        if (res && typeof res === 'object') {
          return { name: `getAmmoraDeployment(${String(candidate)})`, value: res };
        }
      } catch {
        // Try next deployment key
      }
    }
  }

  for (const key of [
    'giwaSepoliaPermissionless',
    'giwaSepoliaAutoRouteDeployment',
    'giwaSepoliaAutoRoute',
  ]) {
    if (sdkAny[key] && typeof sdkAny[key] === 'object') {
      return { name: key, value: sdkAny[key] };
    }
  }

  return { name: 'none', value: null };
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
  const envRegistry = toSafeAddress(import.meta.env.VITE_GIWA_REGISTRY_ADDRESS);
  const envFactory = toSafeAddress(
    import.meta.env.VITE_GIWA_LAUNCH_FACTORY_ADDRESS
  );
  const resolved = resolveSdkGiwaDeployment();

  const registryAddress =
    envRegistry ||
    findAddressDeep(resolved.value, /registry/i) ||
    ZERO_ADDRESS;

  const launchFactoryAddress =
    envFactory ||
    findAddressDeep(resolved.value, /launchFactory|factory|launchpad/i) ||
    ZERO_ADDRESS;

  const wethAddress =
    findAddressDeep(resolved.value, /weth/i) || DEFAULT_WETH;

  return {
    sdkVersion: '0.4.2',
    chainId: GIWA_CHAIN_ID,
    rpcUrl: GIWA_RPC_URL,
    registryAddress,
    launchFactoryAddress,
    wethAddress,
    deploymentSourceName: resolved.name,
  };
}

function extractTxFields(
  built: any,
  fallbackTo: Address,
  fallbackData: Hex,
  fallbackValue = 0n
): { to: Address; data: Hex; value: bigint } {
  const txObj = built?.tx ?? built?.transaction ?? built?.request ?? built ?? {};
  const resolvedTo =
    toSafeAddress(
      txObj.to ?? built?.to ?? txObj.target ?? txObj.contractAddress
    ) || fallbackTo;

  return {
    to: resolvedTo,
    data: toSafeHex(txObj.data ?? built?.data ?? txObj.calldata, fallbackData),
    value: toSafeBigInt(txObj.value ?? built?.value, fallbackValue),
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
  const sdkAny = AmmoraSDK as Record<string, any>;
  const deployment = inspectAmmoraDeployment();
  const resolved = resolveSdkGiwaDeployment();
  const decimals = normalizeDecimals(params.tokenDecimals);

  const totalSupplyRaw = parseUnits(
    params.totalSupplyTokens || '1000000000',
    decimals
  );
  const graduationTargetRaw = parseUnits(
    params.graduationTargetEth || '2',
    QUOTE_WETH_DECIMALS
  );

  const fallbackData = encodeFunctionData({
    abi: REGISTRY_CONFIG_ABI,
    functionName: 'registerConfig',
    args: [
      params.owner,
      params.partnerFeeRecipient,
      params.partnerLpRecipient,
      params.ownerFeeBps,
      decimals,
      totalSupplyRaw,
      graduationTargetRaw,
    ],
  });

  if (typeof sdkAny.buildCreateAmmoraV4Config === 'function') {
    try {
      const built = await sdkAny.buildCreateAmmoraV4Config({
        chainId: GIWA_CHAIN_ID,
        deployment: resolved.value,
        registry: deployment.registryAddress,
        configRegistry: deployment.registryAddress,
        owner: params.owner,
        partnerFeeRecipient: params.partnerFeeRecipient,
        partnerLpRecipient: params.partnerLpRecipient,
        partnerFeeBps: params.ownerFeeBps,
        tokenDecimals: decimals,
        totalSupply: totalSupplyRaw,
        graduationTarget: graduationTargetRaw,
      });

      const extracted = extractTxFields(
        built,
        deployment.registryAddress,
        fallbackData,
        0n
      );

      return {
        title: 'Register Launchpad Config (V4)',
        description: `Owner: ${params.owner} · Decimals: ${decimals} · Fee: ${(params.ownerFeeBps / 100).toFixed(2)}% · Target: ${params.graduationTargetEth} WETH`,
        ...extracted,
        expectedFeeBps: params.ownerFeeBps,
        sourceMode: 'sdk',
      };
    } catch {
      // Fallback to direct ABI plan
    }
  }

  return {
    title: 'Register Launchpad Config (V4)',
    description: `Owner: ${params.owner} · Decimals: ${decimals} · Fee: ${(params.ownerFeeBps / 100).toFixed(2)}% · Target: ${params.graduationTargetEth} WETH`,
    to: deployment.registryAddress,
    data: fallbackData,
    value: 0n,
    expectedFeeBps: params.ownerFeeBps,
    sourceMode: 'direct-abi',
  };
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
  const resolved = resolveSdkGiwaDeployment();
  const decimals = normalizeDecimals(params.tokenDecimals);

  const rawId = params.configId.trim();
  const parsedConfigId = /^\d+$/.test(rawId) ? BigInt(rawId) : 0n;

  const fallbackData = encodeFunctionData({
    abi: LAUNCH_FACTORY_ABI,
    functionName: 'createLaunchAndCall',
    args: [
      parsedConfigId,
      params.name.trim(),
      params.symbol.trim().toUpperCase(),
      params.metadataUri.trim(),
      '0x',
    ],
  });

  if (typeof sdkAny.buildCreateAmmoraV4Launch === 'function') {
    try {
      const built = await sdkAny.buildCreateAmmoraV4Launch({
        chainId: GIWA_CHAIN_ID,
        deployment: resolved.value,
        registry: deployment.registryAddress,
        configRegistry: deployment.registryAddress,
        launchFactory: deployment.launchFactoryAddress,
        factory: deployment.launchFactoryAddress,
        creator: params.creator,
        configId: parsedConfigId,
        name: params.name.trim(),
        symbol: params.symbol.trim().toUpperCase(),
        metadataUri: params.metadataUri.trim(),
        tokenDecimals: decimals,
      });

      const extracted = extractTxFields(
        built,
        deployment.launchFactoryAddress,
        fallbackData,
        0n
      );

      return {
        title: `Launch Token ${params.name} (${params.symbol})`,
        description: `Config ID: ${parsedConfigId.toString()} · Decimals: ${decimals} · Source: ${deployment.deploymentSourceName}`,
        ...extracted,
        expectedFeeBps: params.feeBps,
        sourceMode: 'sdk',
      };
    } catch (err) {
      console.warn('buildCreateAmmoraV4Launch fallback:', err);
    }
  }

  return {
    title: `Launch Token ${params.name} (${params.symbol})`,
    description: `Config ID: ${parsedConfigId.toString()} · Decimals: ${decimals} · Source: ${deployment.deploymentSourceName}`,
    to: deployment.launchFactoryAddress,
    data: fallbackData,
    value: 0n,
    expectedFeeBps: params.feeBps,
    sourceMode: 'direct-abi',
  };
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
  const sdkAny = AmmoraSDK as Record<string, any>;
  const tokenDecimals = normalizeDecimals(params.tokenDecimals);

  const inDecimals =
    params.side === 'buy' ? QUOTE_WETH_DECIMALS : tokenDecimals;
  const outDecimals =
    params.side === 'buy' ? tokenDecimals : QUOTE_WETH_DECIMALS;

  const amountInRaw = parseUnits(params.amountDecimal || '0', inDecimals);
  let expectedOut = 0n;

  if (sdkAny.AmmoraV4LaunchCurveClient) {
    try {
      const curveClient = new sdkAny.AmmoraV4LaunchCurveClient({
        publicClient,
        curveAddress: params.curveAddress,
        chainId: GIWA_CHAIN_ID,
      });

      const quote =
        params.side === 'buy'
          ? await curveClient.quoteBuy({ amountIn: amountInRaw })
          : await curveClient.quoteSell({ amountIn: amountInRaw });

      expectedOut = toSafeBigInt(
        quote?.amountOut ?? quote?.outputAmount ?? quote?.outAmount,
        0n
      );
    } catch {
      // Keep 0n fallback quote
    }
  }

  const minOut =
    (expectedOut * BigInt(Math.max(0, 10000 - params.slippageBps))) / 10000n;

  const fallbackData =
    params.side === 'buy'
      ? encodeFunctionData({
          abi: CURVE_TRADE_ABI,
          functionName: 'buy',
          args: [params.trader, amountInRaw, minOut],
        })
      : encodeFunctionData({
          abi: CURVE_TRADE_ABI,
          functionName: 'sell',
          args: [params.trader, amountInRaw, minOut],
        });

  return {
    quotedOutFormatted: formatUnits(expectedOut, outDecimals),
    minOutFormatted: formatUnits(minOut, outDecimals),
    plan: {
      title:
        params.side === 'buy'
          ? `Buy on Curve (${params.amountDecimal} input)`
          : `Sell on Curve (${params.amountDecimal} tokens)`,
      description: `Curve: ${params.curveAddress} · Slippage: ${(params.slippageBps / 100).toFixed(2)}%`,
      to: params.curveAddress,
      data: fallbackData,
      value: 0n,
      expectedFeeBps: params.feeBps,
      sourceMode: 'direct-abi',
    },
  };
}

export async function planCurveMigration(params: {
  caller: Address;
  curveAddress: Address;
  feeBps: number;
}): Promise<TxPlan> {
  const sdkAny = AmmoraSDK as Record<string, any>;
  const blockNumber = await publicClient.getBlockNumber();

  const fallbackData = encodeFunctionData({
    abi: CURVE_TRADE_ABI,
    functionName: 'migrate',
    args: [],
  });

  if (typeof sdkAny.planMigrateAtBlock === 'function') {
    try {
      const migration = await sdkAny.planMigrateAtBlock({
        publicClient,
        curveAddress: params.curveAddress,
        caller: params.caller,
        blockNumber,
      });

      const extracted = extractTxFields(
        migration,
        params.curveAddress,
        fallbackData,
        0n
      );

      return {
        title: 'Migrate Curve to Liquidity Pool (Graduation)',
        description: `ALC Curve: ${params.curveAddress} · Block: ${blockNumber.toString()}`,
        ...extracted,
        expectedFeeBps: params.feeBps,
        sourceMode: 'sdk',
      };
    } catch {
      // Fallback to direct ABI plan
    }
  }

  return {
    title: 'Migrate Curve to Liquidity Pool (Graduation)',
    description: `ALC Curve: ${params.curveAddress} · Block: ${blockNumber.toString()}`,
    to: params.curveAddress,
    data: fallbackData,
    value: 0n,
    expectedFeeBps: params.feeBps,
    sourceMode: 'direct-abi',
  };
}

export async function executeConfirmedTx(
  account: Address,
  plan: TxPlan
): Promise<{ hash: Hash; status: 'success' | 'reverted' }> {
  if (plan.to === ZERO_ADDRESS) {
    throw new Error(
      'Target contract address is 0x0000...0000. Check GIWA Sepolia deployment addresses or environment variables.'
    );
  }

  const walletClient = getWalletClient();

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
