import React, { useEffect, useMemo, useState } from 'react';
import { isAddress, type Address } from 'viem';
import {
  APP_CONFIG,
  GIWA_CHAIN_ID,
  GIWA_EXPLORER_URL,
} from './config/giwaSepolia';
import {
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

  // Настройка комиссии оператора (проверка допустимых пресетов)
  const [selectedFeeBps, setSelectedFeeBps] = useState<number>(
    APP_CONFIG.defaultOwnerFeeBps
  );

  // Форма создания токена
  const [configId, setConfigId] = useState<string>('1');
  const [tokenName, setTokenName] = useState<string>('GIWA Demo Token');
  const [tokenSymbol, setTokenSymbol] = useState<string>('GDT');
  const [metadataUri, setMetadataUri] = useState<string>('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi');

  // Форма торговли на bonding curve
  const [curveAddress, setCurveAddress] = useState<string>('');
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [tradeAmount, setTradeAmount] = useState<string>('0.01');
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [quoteSummary, setQuoteSummary] = useState<{
    out: string;
    minOut: string;
  } | null>(null);

  // Форма регистрации Config (Оператор)
  const [partnerFeeWallet, setPartnerFeeWallet] = useState<string>(
    APP_CONFIG.partnerFeeRecipient
  );
  const [partnerLpWallet, setPartnerLpWallet] = useState<string>(
    APP_CONFIG.partnerLpRecipient
  );
  const [totalSupplyTokens, setTotalSupplyTokens] = useState<string>('1000000000');
  const [graduationTargetEth, setGraduationTargetEth] = useState<string>('2');

  // Состояние предпросмотра транзакции (Preview -> Confirm)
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
      // игнорируем временную ошибку RPC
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
      setErrorMessage(err?.message || 'Не удалось подключить кошелёк.');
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
    if (!account) return setErrorMessage('Сначала подключите кошелёк.');
    if (!isFeeSupported) {
      return setErrorMessage('Выберите поддерживаемый пресет комиссии.');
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
      });
      setPendingPlan(plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Ошибка подготовки транзакции запуска.');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuoteAndPreviewTrade(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Сначала подключите кошелёк.');
    if (!isAddress(curveAddress)) {
      return setErrorMessage('Введите корректный адрес ALC bonding curve.');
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
      });
      setQuoteSummary({
        out: res.quotedOutFormatted,
        minOut: res.minOutFormatted,
      });
      setPendingPlan(res.plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Ошибка расчёта котировки.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewMigration(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Сначала подключите кошелёк.');
    if (!isAddress(curveAddress)) {
      return setErrorMessage('Введите корректный адрес ALC bonding curve.');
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
      setErrorMessage(err?.message || 'Ошибка подготовки миграции.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewConfig(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!account) return setErrorMessage('Сначала подключите кошелёк.');
    if (!isAddress(partnerFeeWallet) || !isAddress(partnerLpWallet)) {
      return setErrorMessage('Укажите корректные EVM-адреса получателей.');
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
      });
      setPendingPlan(plan);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Ошибка подготовки регистрации Config.');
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
          ? 'Транзакция подтверждена в сети GIWA Sepolia.'
          : 'Транзакция отклонена контрактом (reverted).'
      );
      setPendingPlan(null);
      await refreshBalances(account);
    } catch (err: any) {
      setErrorMessage(err?.shortMessage || err?.message || 'Ошибка отправки транзакции.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container">
      <header className="header">
        <div>
          <span className="badge">GIWA Sepolia · Chain ID {GIWA_CHAIN_ID}</span>
          <h1>{APP_CONFIG.name}</h1>
          <p className="subtitle">
            Token Launchpad & Bonding Curve на базе @ammora-protocol/sdk v{deployment.sdkVersion}
          </p>
        </div>

        <div className="wallet-box">
          {account ? (
            <>
              <div className="wallet-meta">
                <span>
                  {account.slice(0, 6)}...{account.slice(-4)}
                </span>
                <span>ETH (газ): {formatEthBalance(ethBalance)} ETH</span>
              </div>
              {chainId !== GIWA_CHAIN_ID && (
                <button className="btn btn-warn" onClick={switchToGiwaSepolia}>
                  Переключить на GIWA Sepolia
                </button>
              )}
            </>
          ) : (
            <button className="btn btn-primary" onClick={connectWallet}>
              Подключить кошелёк
            </button>
          )}
        </div>
      </header>

      <section className="card info-bar">
        <div>
          <strong>Комиссия оператора (Owner Fee):</strong>{' '}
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
          onClick={() => setActiveTab('launch')}
        >
          1. Выпуск токена
        </button>
        <button
          className={activeTab === 'trade' ? 'tab active' : 'tab'}
          onClick={() => setActiveTab('trade')}
        >
          2. Торговля на кривой
        </button>
        <button
          className={activeTab === 'graduate' ? 'tab active' : 'tab'}
          onClick={() => setActiveTab('graduate')}
        >
          3. Градуация (Migration)
        </button>
        <button
          className={activeTab === 'operator' ? 'tab active' : 'tab'}
          onClick={() => setActiveTab('operator')}
        >
          4. Оператор (Config)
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
              Открыть в Explorer ↗
            </a>
          )}
        </div>
      )}

      {activeTab === 'launch' && (
        <form className="card form" onSubmit={handlePreviewLaunch}>
          <h2>Запуск нового токена по Config ID</h2>
          <label>
            Config ID (зарегистрированный в Registry)
            <input
              value={configId}
              onChange={(e) => setConfigId(e.target.value)}
              required
            />
          </label>
          <label>
            Название токена
            <input
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              required
            />
          </label>
          <label>
            Тикер (Symbol)
            <input
              value={tokenSymbol}
              onChange={(e) => setTokenSymbol(e.target.value)}
              required
            />
          </label>
          <label>
            Metadata URI (IPFS / HTTPS)
            <input
              value={metadataUri}
              onChange={(e) => setMetadataUri(e.target.value)}
            />
          </label>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Подготовка...' : 'Предпросмотр транзакции запуска'}
          </button>
        </form>
      )}

      {activeTab === 'trade' && (
        <form className="card form" onSubmit={handleQuoteAndPreviewTrade}>
          <h2>Покупка и продажа на Bonding Curve (ALC)</h2>
          <label>
            Адрес кривой (ALC Curve Address)
            <input
              placeholder="0x..."
              value={curveAddress}
              onChange={(e) => setCurveAddress(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <label>
              Направление
              <select
                value={tradeSide}
                onChange={(e) => setTradeSide(e.target.value as 'buy' | 'sell')}
              >
                <option value="buy">Купить (Buy)</option>
                <option value="sell">Продать (Sell)</option>
              </select>
            </label>
            <label>
              Сумма (в единицах актива)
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
                value={slippageBps}
                onChange={(e) => setSlippageBps(Number(e.target.value))}
              />
            </label>
          </div>
          {quoteSummary && (
            <div className="quote-box">
              <div>Ожидаемый выход: {quoteSummary.out}</div>
              <div>Минимум с учётом slippage: {quoteSummary.minOut}</div>
            </div>
          )}
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Расчёт котировки...' : 'Получить котировку и план'}
          </button>
        </form>
      )}

      {activeTab === 'graduate' && (
        <form className="card form" onSubmit={handlePreviewMigration}>
          <h2>Градуация в пул ликвидности (Migration)</h2>
          <p className="hint">
            После достижения целевого резерва на кривой отправьте отдельную транзакцию миграции для создания целевого пула ликвидности.
          </p>
          <label>
            Адрес кривой (ALC Curve Address)
            <input
              placeholder="0x..."
              value={curveAddress}
              onChange={(e) => setCurveAddress(e.target.value)}
              required
            />
          </label>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Проверка состояния...' : 'Предпросмотр миграции'}
          </button>
        </form>
      )}

      {activeTab === 'operator' && (
        <form className="card form" onSubmit={handlePreviewConfig}>
          <h2>Регистрация политики запуска (Operator Config)</h2>
          <label>
            Partner Fee Recipient (адрес получения комиссий)
            <input
              value={partnerFeeWallet}
              onChange={(e) => setPartnerFeeWallet(e.target.value)}
              required
            />
          </label>
          <label>
            Partner LP Recipient (адрес LP после градуации)
            <input
              value={partnerLpWallet}
              onChange={(e) => setPartnerLpWallet(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <label>
              Общая эмиссия (токенов)
              <input
                value={totalSupplyTokens}
                onChange={(e) => setTotalSupplyTokens(e.target.value)}
                required
              />
            </label>
            <label>
              Порог градуации (WETH)
              <input
                value={graduationTargetEth}
                onChange={(e) => setGraduationTargetEth(e.target.value)}
                required
              />
            </label>
          </div>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? 'Подготовка...' : 'Предпросмотр регистрации Config'}
          </button>
        </form>
      )}

      {pendingPlan && (
        <section className="card preview-panel">
          <h3>План транзакции (ожидает подтверждения)</h3>
          <p>
            <strong>Действие:</strong> {pendingPlan.title}
          </p>
          <p>{pendingPlan.description}</p>
          <ul className="plan-details">
            <li>
              <strong>Контракт (to):</strong> <code>{pendingPlan.to}</code>
            </li>
            <li>
              <strong>Native Value:</strong> {formatEthBalance(pendingPlan.value)} ETH
            </li>
            <li>
              <strong>Комиссия оператора:</strong> {(pendingPlan.expectedFeeBps / 100).toFixed(2)}%
            </li>
          </ul>
          <div className="row">
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={handleConfirmAndSign}
            >
              {busy ? 'Подпись и отправка...' : 'Подтвердить и подписать в кошельке'}
            </button>
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => setPendingPlan(null)}
            >
              Отмена
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
