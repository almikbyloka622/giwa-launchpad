import { defineChain } from 'viem';

export const GIWA_CHAIN_ID = Number(import.meta.env.VITE_GIWA_CHAIN_ID || 91342);
export const GIWA_RPC_URL =
  import.meta.env.VITE_GIWA_RPC_URL || 'https://sepolia-rpc.giwa.io';
export const GIWA_EXPLORER_URL =
  import.meta.env.VITE_GIWA_EXPLORER_URL || 'https://sepolia-explorer.giwa.io';

export const APP_CONFIG = {
  name: import.meta.env.VITE_APP_NAME || 'GIWA Launchpad',
  supportedFeePresetsBps: [100, 150, 200] as const, // 1%, 1.5%, 2%
  defaultOwnerFeeBps: Number(import.meta.env.VITE_PREFERRED_OWNER_FEE_BPS || 150),
  partnerFeeRecipient: (import.meta.env.VITE_PARTNER_FEE_RECIPIENT ||
    '0x0000000000000000000000000000000000000000') as `0x${string}`,
  partnerLpRecipient: (import.meta.env.VITE_PARTNER_LP_RECIPIENT ||
    '0x0000000000000000000000000000000000000000') as `0x${string}`,
};

export const giwaSepolia = defineChain({
  id: GIWA_CHAIN_ID,
  name: 'GIWA Sepolia',
  nativeCurrency: {
    name: 'Ether',
    symbol: 'ETH',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [GIWA_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: 'GIWA Sepolia Explorer',
      url: GIWA_EXPLORER_URL,
    },
  },
  testnet: true,
});
