import React, { useEffect, useMemo, useState } from 'react';
import { isAddress, type Address } from 'viem';
import {
  APP_CONFIG,
  GIWA_CHAIN_ID,
  GIWA_EXPLORER_URL,
} from './config/giwaSepolia';
import {
  LAUNCH_TOKEN_DECIMALS,
  executeConfirmedTx,
  formatEthBalance,
  getWalletClient,
  inspectAmmoraDeployment,
  planCreateLaunch,
  planCurveMigration,
  planRegisterConfig,
  publicClient,
  quoteAndPlanCurveTrade,
  switchToGiwaSepolia,
  type TxPlan,
} from './lib/ammora';

type Tab = 'launch' | 'trade' | 'graduate' | 'operator';

export function App() {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [ethBalance, setEthBalance] = useState<bigint>(0n);
  const [activeTab, setActiveTab] = useState<Tab>('launch');

  const [selectedFeeBps, setSelectedFeeBps] = useState<number>(
    APP_CONFIG.defaultOwnerFeeBps
  );

  const [configId, setConfigId] = useState<string>('18');
  const [tokenName, setTokenName] = useState<string>('GIWA Demo Token');
  const [tokenSymbol, setTokenSymbol] = useState<string>('GDT');
  const [tokenDecimals, setTokenDecimals] = useState<number>(
    LAUNCH_TOKEN_DECIMALS
  );
  const [metadataUri, setMetadataUri] = useState<string>(
    'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  );

  const [curveAddress, setCurveAddress] = useState<string>('');
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [tradeAmount, setTradeAmount] = useState<string>('0.01');
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [quoteSummary, setQuoteSummary] = useState<{
    out: string;
    minOut: string;
  } | null>(null);

  const [partnerFeeWallet, setPartnerFeeWallet] = useState<string>(
    APP_CONFIG.partnerFeeRecipient
  );
  const [partnerLpWallet, setPartnerLpWallet] = useState<string>(
    APP_CONFIG.partnerLpRecipient
  );
  const [totalSupplyTokens, setTotalSupplyTokens] =
    useState<string>('1000000000');
  const [graduationTargetEth, setGraduationTargetEth] = useState<string>('2');

  const [pendingPlan, setPendingPlan] = useState<TxPlan | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deployment = useMemo(() => inspectAmmoraDeployment(), []);

  const isFeeSupported = (
    APP_CONFIG.supportedFeePresetsBps as readonly number[]
  ).includes(selectedFeeBps);

  async function refreshBalances(addr: Address) {
    try {
      const bal = await publicClient.getBalance({ address: addr });
      setEthBalance(bal);
    } catch {
      // Ignore transient RPC read errors
    }
  }

  async function connectWallet() {
    setErrorMessage(null);
    try {
      const walletClient = getWalletClient();
      const [addr] = await walletClient.requestAddresses();
      const currentChain = await walletClient.getChainId();
      setAccount(addr);
      setChainId(currentChain);
      if (currentChain !== GIWA_CHAIN_ID) {
        await switchToGiwaSepolia();
        setChainId(GIWA_CHAIN_ID);
      }
      await refreshBalances(addr);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to connect wallet.');
    }
  }

  useEffect(() => {
    const eth = (window as unknown as { ethereum?: any }).ethereum;
    if (!eth?.on) return;

    const handleAccountsChanged = (accounts: string[]) => {
      if (accounts.length > 0 && isAddress(accounts[0])) {
        const addr = accounts[0] as Address;
        setAccount(addr);
        refreshBalances(addr);
      } else {
        setAccount(null);
        setEthBalance(0n);
      }
    };

    const handleChainChanged = (hexId: string) => {
      setChainId(parseInt(hexId, 16));
    };

    eth.on('accountsChanged', handleAccountsChanged);
    eth.on('chainChanged', handleChainChanged);
    return () => {
      eth.removeListener?.('accountsChanged', handleAccountsChanged);
      eth.removeListener?.('chainChanged', handleChainChanged);
    };
  }, []);

  async function handlePreviewLaunch(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Please connect your wallet first.');
    if (!isFeeSupported) {
      return setErrorMessage('Please select a supported owner fee preset.');
    }
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 9) {
      return setErrorMessage(
        'tokenDecimals must be an unsigned integer no greater than 9.'
      );
    }

    setBusy(true);
    try {
      const plan = await planCreateLaunch({
        creator: account,
        configId,
        name: tokenName.trim(),
        symbol: tokenSymbol.trim().toUpperCase(),
        metadataUri: metadataUri.trim(),
        feeBps: selectedFeeBps,
        tokenDecimals,
      });
      setPendingPlan(plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to prepare launch transaction.');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuoteAndPreviewTrade(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Please connect your wallet first.');
    if (!isAddress(curveAddress)) {
      return setErrorMessage('Please enter a valid ALC bonding curve address.');
    }

    setBusy(true);
    try {
      const res = await quoteAndPlanCurveTrade({
        trader: account,
        curveAddress: curveAddress as Address,
        side: tradeSide,
        amountDecimal: tradeAmount,
        slippageBps,
        feeBps: selectedFeeBps,
        tokenDecimals,
      });
      setQuoteSummary({
        out: res.quotedOutFormatted,
        minOut: res.minOutFormatted,
      });
      setPendingPlan(res.plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to quote bonding curve trade.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewMigration(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Please connect your wallet first.');
    if (!isAddress(curveAddress)) {
      return setErrorMessage('Please enter a valid ALC bonding curve address.');
    }

    setBusy(true);
    try {
      const plan = await planCurveMigration({
        caller: account,
        curveAddress: curveAddress as Address,
        feeBps: selectedFeeBps,
      });
      setPendingPlan(plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to prepare migration transaction.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewConfig(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Please connect your wallet first.');
    if (!isAddress(partnerFeeWallet) || !isAddress(partnerLpWallet)) {
      return setErrorMessage('Please enter valid EVM recipient addresses.');
    }
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 9) {
      return setErrorMessage(
        'tokenDecimals must be an unsigned integer no greater than 9.'
      );
    }

    setBusy(true);
    try {
      const plan = await planRegisterConfig({
        owner: account,
        partnerFeeRecipient: partnerFeeWallet as Address,
        partnerLpRecipient: partnerLpWallet as Address,
        ownerFeeBps: selectedFeeBps,
        totalSupplyTokens,
        graduationTargetEth,
        tokenDecimals,
      });
      setPendingPlan(plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to prepare Config registration.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmAndSign() {
    if (!account || !pendingPlan) return;
    setErrorMessage(null);
    setBusy(true);
    try {
      const result = await executeConfirmedTx(account, pendingPlan);
      setLastTxHash(result.hash);
      setStatusMessage(
        result.status === 'success'
          ? 'Transaction confirmed on GIWA Sepolia.'
          : 'Transaction reverted on-chain.'
      );
      setPendingPlan(null);
      await refreshBalances(account);
    } catch (err: any) {
      setErrorMessage(
        err?.shortMessage || err?.message || 'Transaction submission failed.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container">
      <header className="header">
        <div>
          <span className="badge">
            GIWA Sepolia · Chain ID {GIWA_CHAIN_ID}
          </span>
          <h1>{APP_CONFIG.name}</h1>
          <p className="subtitle">
            Token Launchpad &amp; Bonding Curve powered by @ammora-protocol/sdk v
            {deployment.sdkVersion}
          </p>
        </div>

        <div className="wallet-box">
          {account ? (
            <>
              <div className="wallet-meta">
                <span>
                  {account.slice(0, 6)}...{account.slice(-4)}
                </span>
                <span>Native ETH (gas): {formatEthBalance(ethBalance)} ETH</span>
              </div>
              {chainId !== GIWA_CHAIN_ID && (
                <button className="btn btn-warn" onClick={switchToGiwaSepolia}>
                  Switch to GIWA Sepolia
                </button>
              )}
            </>
          ) : (
            <button className="btn btn-primary" onClick={connectWallet}>
              Connect Wallet
            </button>
          )}
        </div>
      </header>

      <section className="card info-bar">
        <div>
          <strong>Preferred Owner Fee:</strong>{' '}
          <div className="preset-row">
            {APP_CONFIG.supportedFeePresetsBps.map((bps) => (
              <button
                key={bps}
                type="button"
                className={`chip ${selectedFeeBps === bps ? 'chip-active' : ''}`}
                onClick={() => setSelectedFeeBps(bps)}
              >
                {(bps / 100).toFixed(1)}% ({bps} bps)
              </button>
            ))}
          </div>
        </div>
        <div className="rpc-info">
          <div>RPC: {deployment.rpcUrl}</div>
          <div>WETH: {deployment.wethAddress}</div>
        </div>
      </section>

      <nav className="tabs">
        <button
          className={activeTab === 'launch' ? 'tab active' : 'tab'}
          onClick={() => {
            setErrorMessage(null);
            setPendingPlan(null);
            setActiveTab('launch');
          }}
        >
          1. Launch Token
        </button>
        <button
          className={activeTab === 'trade' ? 'tab active' : 'tab'}
          onClick={() => {
            setErrorMessage(null);
            setPendingPlan(null);
            setActiveTab('trade');
          }}
        >
          2. Curve Trading
        </button>
        <button
          className={activeTab === 'graduate' ? 'tab active' : 'tab'}
          onClick={() => {
            setErrorMessage(null);
            setPendingPlan(null);
            setActiveTab('graduate');
          }}
        >
          3. Graduation
        </button>
        <button
          className={activeTab === 'operator' ? 'tab active' : 'tab'}
          onClick={() => {
            setErrorMessage(null);
            setPendingPlan(null);
            setActiveTab('operator');
          }}
        >
          4. Operator Config
        </button>
      </nav>

      {errorMessage && <div className="alert alert-error">{errorMessage}</div>}
      {statusMessage && (
        <div className="alert alert-success">
          {statusMessage}{' '}
          {lastTxHash && (
            <a
              href={`${GIWA_EXPLORER_URL}/tx/${lastTxHash}`}
              target="_blank"
              rel="noreferrer"
            >
              View on Explorer ↗
            </a>
          )}
        </div>
      )}

      {activeTab === 'launch' && (
        <form className="card form" onSubmit={handlePreviewLaunch}>
          <h2>Launch a New Token from Config ID</h2>
          <label>
            Config ID (registered in Registry)
            <input
              value={configId}
              onChange={(e) => setConfigId(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <label>
              Token Name
              <input
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                required
              />
            </label>
            <label>
              Symbol
              <input
                value={tokenSymbol}
                onChange={(e) => setTokenSymbol(e.target.value)}
                required
              />
            </label>
            <label>
              Token Decimals (max 9)
              <input
                type="number"
                min={0}
                max={9}
                value={tokenDecimals}
                onChange={(e) => setTokenDecimals(Number(e.target.value))}
                required
              />
            </label>
          </div>
          <label>
            Metadata URI (IPFS / HTTPS)
            <input
              value={metadataUri}
              onChange={(e) => setMetadataUri(e.target.value)}
            />
          </label>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Preparing...' : 'Preview Launch Transaction'}
          </button>
        </form>
      )}

      {activeTab === 'trade' && (
        <form className="card form" onSubmit={handleQuoteAndPreviewTrade}>
          <h2>Trade on Bonding Curve (ALC)</h2>
          <label>
            ALC Bonding Curve Address
            <input
              placeholder="0x..."
              value={curveAddress}
              onChange={(e) => setCurveAddress(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <label>
              Side
              <select
                value={tradeSide}
                onChange={(e) => setTradeSide(e.target.value as 'buy' | 'sell')}
              >
                <option value="buy">Buy</option>
                <option value="sell">Sell</option>
              </select>
            </label>
            <label>
              Amount (in input asset units)
              <input
                value={tradeAmount}
                onChange={(e) => setTradeAmount(e.target.value)}
                required
              />
            </label>
            <label>
              Slippage (bps)
              <input
                type="number"
                min={0}
                max={5000}
                value={slippageBps}
                onChange={(e) => setSlippageBps(Number(e.target.value))}
              />
            </label>
          </div>
          {quoteSummary && (
            <div className="quote-box">
              <div>Quoted Output: {quoteSummary.out}</div>
              <div>Minimum Output (after slippage): {quoteSummary.minOut}</div>
            </div>
          )}
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Quoting...' : 'Quote & Preview Trade'}
          </button>
        </form>
      )}

      {activeTab === 'graduate' && (
        <form className="card form" onSubmit={handlePreviewMigration}>
          <h2>Graduate Curve to Liquidity Pool</h2>
          <p className="hint">
            Once the bonding curve reaches its graduation reserve target, submit a separate migration transaction to create the liquidity pool.
          </p>
          <label>
            ALC Bonding Curve Address
            <input
              placeholder="0x..."
              value={curveAddress}
              onChange={(e) => setCurveAddress(e.target.value)}
              required
            />
          </label>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Checking state...' : 'Preview Migration'}
          </button>
        </form>
      )}

      {activeTab === 'operator' && (
        <form className="card form" onSubmit={handlePreviewConfig}>
          <h2>Register Launch Policy (Operator Config)</h2>
          <label>
            Partner Fee Recipient
            <input
              value={partnerFeeWallet}
              onChange={(e) => setPartnerFeeWallet(e.target.value)}
              required
            />
          </label>
          <label>
            Partner LP Recipient
            <input
              value={partnerLpWallet}
              onChange={(e) => setPartnerLpWallet(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <label>
              Total Supply (tokens)
              <input
                value={totalSupplyTokens}
                onChange={(e) => setTotalSupplyTokens(e.target.value)}
                required
              />
            </label>
            <label>
              Graduation Target (WETH)
              <input
                value={graduationTargetEth}
                onChange={(e) => setGraduationTargetEth(e.target.value)}
                required
              />
            </label>
            <label>
              Token Decimals (max 9)
              <input
                type="number"
                min={0}
                max={9}
                value={tokenDecimals}
                onChange={(e) => setTokenDecimals(Number(e.target.value))}
                required
              />
            </label>
          </div>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Preparing...' : 'Preview Config Registration'}
          </button>
        </form>
      )}

      {pendingPlan && (
        <section className="card preview-panel">
          <h3>Transaction Plan (Awaiting Confirmation)</h3>
          <p>
            <strong>Action:</strong> {pendingPlan.title}
          </p>
          <p>{pendingPlan.description}</p>
          <ul className="plan-details">
            <li>
              <strong>Target Contract (to):</strong> <code>{pendingPlan.to}</code>
            </li>
            <li>
              <strong>Native Value:</strong> {formatEthBalance(pendingPlan.value)} ETH
            </li>
            <li>
              <strong>Owner Fee:</strong> {(pendingPlan.expectedFeeBps / 100).toFixed(2)}%
            </li>
          </ul>
          <div className="row">
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={handleConfirmAndSign}
            >
              {busy ? 'Signing & Sending...' : 'Confirm & Sign in Wallet'}
            </button>
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => setPendingPlan(null)}
            >
              Cancel
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
