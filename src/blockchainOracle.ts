import {
  AbiCoder,
  BrowserProvider,
  Contract,
  Interface,
  JsonRpcProvider,
  formatEther,
  formatUnits,
  getAddress,
  isAddress,
  keccak256,
  toUtf8Bytes,
  verifyMessage,
} from 'ethers';
import type { CustomAiWeights, OnChainTrainedModel } from './indicators';
import { assertSafeRpcUrl, assertWeb3OperationAllowed } from './securityGuard';

export interface EvmChainPreset {
  id: string;
  chainId: number;
  name: string;
  rpcUrl: string;
  explorerBase: string;
  currencySymbol: string;
}

export const EVM_CHAIN_PRESETS: EvmChainPreset[] = [
  {
    id: 'polygon-amoy',
    chainId: 80002,
    name: 'Polygon Amoy Testnet',
    rpcUrl: 'https://rpc-amoy.polygon.technology',
    explorerBase: 'https://amoy.polygonscan.com',
    currencySymbol: 'POL',
  },
  {
    id: 'sepolia',
    chainId: 11155111,
    name: 'Ethereum Sepolia Testnet',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorerBase: 'https://sepolia.etherscan.io',
    currencySymbol: 'ETH',
  },
  {
    id: 'hyperevm-testnet',
    chainId: 998,
    name: 'Hyperliquid HyperEVM Testnet',
    rpcUrl: 'https://rpc.hyperliquid-testnet.xyz/evm',
    explorerBase: 'https://testnet.purrsec.com',
    currencySymbol: 'HYPE',
  },
  {
    id: 'hyperevm-mainnet',
    chainId: 999,
    name: 'Hyperliquid HyperEVM Mainnet',
    rpcUrl: 'https://rpc.hyperliquid.xyz/evm',
    explorerBase: 'https://purrsec.com',
    currencySymbol: 'HYPE',
  },
  {
    id: 'arbitrum-sepolia',
    chainId: 421614,
    name: 'Arbitrum Sepolia',
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    explorerBase: 'https://sepolia.arbiscan.io',
    currencySymbol: 'ETH',
  },
  {
    id: 'base-sepolia',
    chainId: 84532,
    name: 'Base Sepolia',
    rpcUrl: 'https://sepolia.base.org',
    explorerBase: 'https://sepolia.basescan.org',
    currencySymbol: 'ETH',
  },
];

export const POLYGON_AMOY_PRESET: EvmChainPreset = EVM_CHAIN_PRESETS[0];

export const AI_ORACLE_ABI = [
  'function aiOperator() view returns (address)',
  'function latestPrediction() view returns (uint256)',
  'function statusKeputusan() view returns (string)',
  'function updatePrediksiAI(uint256 _skor, string memory _status) public',
  'event PrediksiDiperbarui(uint256 indexed skor, string status, address indexed operator, uint256 timestamp)',
];

const AI_ORACLE_IFACE = new Interface(AI_ORACLE_ABI);

export interface OnChainOracleState {
  contractAddress: string;
  chainId: number;
  blockNumber: number;
  aiOperator: string;
  latestPrediction: number;
  statusKeputusan: string;
  gasPriceGwei: string;
  fetchedAtMs: number;
}

export interface OracleConsensusReceipt {
  id: string;
  source: 'onchain-event' | 'onchain-tx' | 'wallet-attestation';
  chainId: number;
  contractAddress: string;
  txHash: string;
  blockNumber: number;
  timestampMs: number;
  coin: string;
  score: number;
  statusText: string;
  operator: string;
  gasUsed: string;
  gasPriceGwei: string;
  txFeeNative: string;
  currencySymbol: string;
  sigR: string;
  sigS: string;
  sigV: number | null;
  eip191Signature?: string;
  eip191Signer?: string;
  eip191Verified?: boolean;
  weightHash?: string;
}

export interface WalletConnectionResult {
  address: string;
  chainId: number;
}

export interface WalletOnChainMetrics {
  address: string;
  chainId: number;
  balanceNative: string;
  nonce: number;
  currencySymbol: string;
}

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

function getInjectedEthereum(): Eip1193Provider | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ethereum?: Eip1193Provider };
  return w.ethereum ?? null;
}

export function isValidEvmAddress(addr: string): boolean {
  return isAddress(addr.trim());
}

export function txExplorerUrl(preset: EvmChainPreset | undefined, txHash: string): string | null {
  const clean = txHash.trim();
  if (!preset || !/^0x[a-fA-F0-9]{64}$/.test(clean)) return null;
  return `${preset.explorerBase}/tx/${clean}`;
}

export function computePyTorchWeightHash(
  weights: CustomAiWeights,
  coefficients?: Record<keyof CustomAiWeights, number> | null
): string {
  const canonical = JSON.stringify({
    w: [
      weights.orderflow,
      weights.funding,
      weights.whales,
      weights.divergence,
      weights.trend,
      weights.quant ?? 15,
    ],
    c: coefficients
      ? [
          +coefficients.orderflow.toFixed(4),
          +coefficients.funding.toFixed(4),
          +coefficients.whales.toFixed(4),
          +coefficients.divergence.toFixed(4),
          +coefficients.trend.toFixed(4),
          +(coefficients.quant ?? 0.15).toFixed(4),
        ]
      : null,
  });
  return keccak256(toUtf8Bytes(canonical));
}

export async function readAiOracleState(
  rpcUrl: string,
  contractAddress: string
): Promise<OnChainOracleState> {
  const cleanAddr = contractAddress.trim();
  if (!isAddress(cleanAddr)) {
    throw new Error('Alamat Smart Contract tidak valid (harus 0x... 42 karakter).');
  }
  const cleanRpc = assertSafeRpcUrl(rpcUrl);

  const provider = new JsonRpcProvider(cleanRpc);
  const checksumAddr = getAddress(cleanAddr);
  const code = await provider.getCode(checksumAddr);
  if (!code || code === '0x') {
    throw new Error(`Belum ada kontrak ter-deploy di ${checksumAddr} pada jaringan RPC ini.`);
  }

  const contract = new Contract(checksumAddr, AI_ORACLE_ABI, provider);
  const [operator, scoreRaw, status, network, blockNumber, feeData] = await Promise.all([
    contract.aiOperator(),
    contract.latestPrediction(),
    contract.statusKeputusan(),
    provider.getNetwork(),
    provider.getBlockNumber(),
    provider.getFeeData().catch(() => null),
  ]);

  const gasPriceWei = feeData?.gasPrice ?? feeData?.maxFeePerGas ?? 0n;
  const gasPriceGwei = gasPriceWei > 0n ? (+formatUnits(gasPriceWei, 'gwei')).toFixed(2) : '0';

  return {
    contractAddress: checksumAddr,
    chainId: Number(network.chainId),
    blockNumber,
    aiOperator: String(operator),
    latestPrediction: Number(scoreRaw),
    statusKeputusan: String(status),
    gasPriceGwei,
    fetchedAtMs: Date.now(),
  };
}

/**
 * Fetches live incoming predictions, ECDSA signatures, and EVM gas receipts
 * directly from deployed AIOracle contract event logs & recent blocks.
 */
export async function fetchAiOracleConsensusFeed(params: {
  rpcUrl: string;
  contractAddress: string;
  currencySymbol: string;
  lookbackBlocks?: number;
}): Promise<{
  state: OnChainOracleState;
  receipts: OracleConsensusReceipt[];
}> {
  const state = await readAiOracleState(params.rpcUrl, params.contractAddress);
  const safeRpc = assertSafeRpcUrl(params.rpcUrl);
  const provider = new JsonRpcProvider(safeRpc);
  const contract = new Contract(state.contractAddress, AI_ORACLE_ABI, provider);

  const lookback = Math.max(50, Math.min(2500, params.lookbackBlocks ?? 450));
  const fromBlock = Math.max(0, state.blockNumber - lookback);
  const seenHashes = new Set<string>();
  const receipts: OracleConsensusReceipt[] = [];

  // 1. Try querying emitted PrediksiDiperbarui event logs
  try {
    const logs = await contract.queryFilter(
      contract.filters.PrediksiDiperbarui(),
      fromBlock,
      state.blockNumber
    );
    const recentLogs = logs.slice(-20).reverse();

    for (const log of recentLogs) {
      const txHash = log.transactionHash;
      if (!txHash || seenHashes.has(txHash)) continue;
      seenHashes.add(txHash);

      const [tx, rc, blk] = await Promise.all([
        provider.getTransaction(txHash).catch(() => null),
        provider.getTransactionReceipt(txHash).catch(() => null),
        provider.getBlock(log.blockNumber).catch(() => null),
      ]);

      let score = state.latestPrediction;
      let statusText = state.statusKeputusan;
      let operator = state.aiOperator;
      try {
        const parsed = AI_ORACLE_IFACE.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed) {
          score = Number(parsed.args[0]);
          statusText = String(parsed.args[1]);
          operator = String(parsed.args[2]);
        }
      } catch {
        // ignore log decode fallback
      }

      const gasUsed = rc?.gasUsed ?? 0n;
      const gasPrice = rc?.gasPrice ?? tx?.gasPrice ?? 0n;
      const feeWei = gasUsed * gasPrice;

      receipts.push({
        id: `ev-${txHash}`,
        source: 'onchain-event',
        chainId: state.chainId,
        contractAddress: state.contractAddress,
        txHash,
        blockNumber: log.blockNumber,
        timestampMs: blk ? Number(blk.timestamp) * 1000 : Date.now(),
        coin: 'ORACLE',
        score,
        statusText,
        operator: tx?.from || operator,
        gasUsed: gasUsed > 0n ? gasUsed.toString() : '—',
        gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
        txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
        currencySymbol: params.currencySymbol,
        sigR: tx?.signature?.r || '—',
        sigS: tx?.signature?.s || '—',
        sigV: tx?.signature?.v ?? null,
      });
    }
  } catch {
    // RPC may restrict wide log ranges or contract may be minimal eventless AIOracle
  }

  // 2. Fallback scan of last 8 blocks for direct updatePrediksiAI calldata (supports minimal eventless AIOracle)
  if (receipts.length === 0 && state.blockNumber > 0) {
    const startScan = Math.max(0, state.blockNumber - 7);
    const blockNumbers: number[] = [];
    for (let b = state.blockNumber; b >= startScan; b--) blockNumbers.push(b);

    const blocks = await Promise.all(
      blockNumbers.map(b => provider.getBlock(b, true).catch(() => null))
    );

    for (const blk of blocks) {
      if (!blk || !blk.prefetchedTransactions?.length) continue;
      for (const tx of blk.prefetchedTransactions) {
        if (!tx.to || tx.to.toLowerCase() !== state.contractAddress.toLowerCase()) continue;
        if (seenHashes.has(tx.hash)) continue;
        try {
          const decoded = AI_ORACLE_IFACE.parseTransaction({ data: tx.data, value: tx.value });
          if (decoded && decoded.name === 'updatePrediksiAI') {
            seenHashes.add(tx.hash);
            const rc = await provider.getTransactionReceipt(tx.hash).catch(() => null);
            const gasUsed = rc?.gasUsed ?? 0n;
            const gasPrice = rc?.gasPrice ?? tx.gasPrice ?? 0n;
            const feeWei = gasUsed * gasPrice;

            receipts.push({
              id: `tx-${tx.hash}`,
              source: 'onchain-tx',
              chainId: state.chainId,
              contractAddress: state.contractAddress,
              txHash: tx.hash,
              blockNumber: blk.number,
              timestampMs: Number(blk.timestamp) * 1000,
              coin: 'ORACLE',
              score: Number(decoded.args[0]),
              statusText: String(decoded.args[1]),
              operator: tx.from,
              gasUsed: gasUsed > 0n ? gasUsed.toString() : '—',
              gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
              txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
              currencySymbol: params.currencySymbol,
              sigR: tx.signature?.r || '—',
              sigS: tx.signature?.s || '—',
              sigV: tx.signature?.v ?? null,
            });
          }
        } catch {
          // unrelated calldata
        }
      }
    }
  }

  return { state, receipts };
}

export async function readWalletOnChainInfo(
  rpcUrl: string,
  walletAddress: string,
  currencySymbol: string
): Promise<WalletOnChainMetrics> {
  const cleanWallet = walletAddress.trim();
  if (!isAddress(cleanWallet)) {
    throw new Error('Alamat wallet tidak valid.');
  }
  const safeRpc = assertSafeRpcUrl(rpcUrl);
  const provider = new JsonRpcProvider(safeRpc);
  const checksum = getAddress(cleanWallet);
  const [balanceWei, nonce, network] = await Promise.all([
    provider.getBalance(checksum),
    provider.getTransactionCount(checksum),
    provider.getNetwork(),
  ]);

  return {
    address: checksum,
    chainId: Number(network.chainId),
    balanceNative: (+formatEther(balanceWei)).toFixed(5),
    nonce,
    currencySymbol,
  };
}

export async function connectEvmWallet(): Promise<WalletConnectionResult> {
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error(
      'Wallet Web3 (MetaMask / Rabby) tidak terdeteksi di browser. Pasang ekstensi wallet untuk menandatangani transaksi.'
    );
  }
  const provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  const signer = await provider.getSigner();
  const [address, network] = await Promise.all([signer.getAddress(), provider.getNetwork()]);
  return {
    address,
    chainId: Number(network.chainId),
  };
}

export async function switchWalletChain(preset: EvmChainPreset): Promise<void> {
  const eth = getInjectedEthereum();
  if (!eth) throw new Error('Wallet Web3 tidak ditemukan.');
  const hexChainId = `0x${preset.chainId.toString(16)}`;
  try {
    await eth.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: preset.name,
            rpcUrls: [preset.rpcUrl],
            nativeCurrency: {
              name: preset.currencySymbol,
              symbol: preset.currencySymbol,
              decimals: 18,
            },
            blockExplorerUrls: [preset.explorerBase],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function signValidatorAttestation(params: {
  contractAddress: string;
  chainId: number;
  coin: string;
  tf: string;
  score: number;
  statusText: string;
  weightHash: string;
}): Promise<{
  signature: string;
  signer: string;
  verified: boolean;
  message: string;
}> {
  assertWeb3OperationAllowed('tanda tangan validator EIP-191');
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error('Wallet Web3 (MetaMask / Rabby) diperlukan untuk menandatangani validator vote.');
  }
  const provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();

  const message = [
    'HyperScope AIOracle Validator Attestation',
    `ChainID: ${params.chainId}`,
    `Contract: ${params.contractAddress || 'UNBOUND'}`,
    `Market: ${params.coin} (${params.tf})`,
    `PredictionScore: ${Math.round(params.score)}/100`,
    `StatusKeputusan: ${params.statusText}`,
    `PyTorchWeightHash: ${params.weightHash}`,
    `Timestamp: ${new Date().toISOString()}`,
  ].join('\n');

  const signature = await signer.signMessage(message);
  const recovered = verifyMessage(message, signature);
  return {
    signature,
    signer: signerAddress,
    verified: recovered.toLowerCase() === signerAddress.toLowerCase(),
    message,
  };
}

export async function signNodeStakeCommitment(params: {
  chainId: number;
  stakeAmountNative: number;
  currencySymbol: string;
  weightHash: string;
  contractAddress: string;
}): Promise<{
  signature: string;
  signer: string;
  verified: boolean;
}> {
  assertWeb3OperationAllowed('komitmen staking node Web3');
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error('Hubungkan wallet Web3 (MetaMask / Rabby) untuk staking node.');
  }
  const provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();

  const payload = [
    'HyperScope AI Trainer Node Stake Commitment',
    `Operator: ${signerAddress}`,
    `ChainID: ${params.chainId}`,
    `TargetOracle: ${params.contractAddress || 'FEDERATED_GLOBAL'}`,
    `CommittedStake: ${params.stakeAmountNative} ${params.currencySymbol}`,
    `ModelWeightsHash: ${params.weightHash}`,
    `NonceTs: ${Date.now()}`,
  ].join('\n');

  const signature = await signer.signMessage(payload);
  const recovered = verifyMessage(payload, signature);
  return {
    signature,
    signer: signerAddress,
    verified: recovered.toLowerCase() === signerAddress.toLowerCase(),
  };
}

export async function publishAiOracleTx(params: {
  contractAddress: string;
  targetChainId: number;
  score: number;
  statusText: string;
  currencySymbol?: string;
}): Promise<{
  txHash: string;
  blockNumber: number;
  operator: string;
  gasUsed: string;
  gasPriceGwei: string;
  txFeeNative: string;
  sigR: string;
  sigS: string;
  sigV: number | null;
  timestampMs: number;
}> {
  assertWeb3OperationAllowed('updatePrediksiAI on-chain');
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error('MetaMask / Rabby tidak ditemukan untuk menandatangani updatePrediksiAI.');
  }

  const cleanAddr = params.contractAddress.trim();
  if (!isAddress(cleanAddr)) {
    throw new Error('Alamat Smart Contract tidak valid.');
  }

  const provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();
  const net = await provider.getNetwork();

  if (Number(net.chainId) !== params.targetChainId) {
    throw new Error(
      `Wallet berada di Chain ID ${Number(net.chainId)}, harap switch ke Chain ID ${params.targetChainId}.`
    );
  }

  const contract = new Contract(getAddress(cleanAddr), AI_ORACLE_ABI, signer);
  const clampedScore = Math.max(0, Math.min(100, Math.round(params.score)));
  const cleanStatus = params.statusText.trim().slice(0, 64) || 'NETRAL_TUNGGU';

  const tx = await contract.updatePrediksiAI(clampedScore, cleanStatus);
  const receipt = await tx.wait();
  const fetchedTx = await provider.getTransaction(tx.hash).catch(() => null);

  const gasUsed = receipt?.gasUsed ?? 0n;
  const gasPrice = receipt?.gasPrice ?? fetchedTx?.gasPrice ?? 0n;
  const feeWei = gasUsed * gasPrice;

  return {
    txHash: String(tx.hash),
    blockNumber: Number(receipt?.blockNumber || 0),
    operator: signerAddress,
    gasUsed: gasUsed > 0n ? gasUsed.toString() : '—',
    gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
    txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
    sigR: fetchedTx?.signature?.r || '—',
    sigS: fetchedTx?.signature?.s || '—',
    sigV: fetchedTx?.signature?.v ?? null,
    timestampMs: Date.now(),
  };
}

export interface PackagedPyTorchCalldata {
  score: number;
  decisionLabel: string;
  packedStatus: string;
  tensorScaled: [number, number, number, number, number];
  pillarWeights: [number, number, number, number, number];
  tensorDigest: string;
  tensorAbiBytesHex: string;
  functionSelector: string;
  calldataHex: string;
  calldataByteLength: number;
}

export function packagePyTorchWeightsToCalldata(params: {
  coin: string;
  tf: string;
  score: number;
  decisionLabel: string;
  weights: CustomAiWeights;
  trainedModel: OnChainTrainedModel | null;
}): PackagedPyTorchCalldata {
  const coefs = params.trainedModel?.featureCoefficients ?? {
    orderflow: +(params.weights.orderflow / 100).toFixed(4),
    funding: +(params.weights.funding / 100).toFixed(4),
    whales: +(params.weights.whales / 100).toFixed(4),
    divergence: +(params.weights.divergence / 100).toFixed(4),
    trend: +(params.weights.trend / 100).toFixed(4),
    quant: +((params.weights.quant ?? 15) / 100).toFixed(4),
  };

  // Fixed-point 1e4 quantization for PyTorch weight tensors (includes Quant SMA blended into trend/tensor digest)
  const tensorScaled: [number, number, number, number, number] = [
    Math.round(coefs.orderflow * 10000),
    Math.round(coefs.funding * 10000),
    Math.round(coefs.whales * 10000),
    Math.round(coefs.divergence * 10000),
    Math.round(((coefs.trend + (coefs.quant ?? 0)) * 10000)),
  ];
  const pillarWeights: [number, number, number, number, number] = [
    Math.max(0, Math.min(100, Math.round(params.weights.orderflow))),
    Math.max(0, Math.min(100, Math.round(params.weights.funding))),
    Math.max(0, Math.min(100, Math.round(params.weights.whales))),
    Math.max(0, Math.min(100, Math.round(params.weights.divergence))),
    Math.max(0, Math.min(100, Math.round(params.weights.trend))),
  ];

  const coder = AbiCoder.defaultAbiCoder();
  const tensorAbiBytesHex = coder.encode(
    ['int256[5]', 'uint8[5]'],
    [tensorScaled, pillarWeights]
  );
  const tensorDigest = keccak256(tensorAbiBytesHex);

  const clampedScore = Math.max(0, Math.min(100, Math.round(params.score)));
  const cleanCoin = params.coin.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'PERP';
  const cleanDecision =
    params.decisionLabel.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 18) || 'DISETUJUI';
  const packedStatus = `${cleanCoin}:${cleanDecision}|T:${tensorDigest.slice(2, 12)}`.slice(0, 64);

  const calldataHex = AI_ORACLE_IFACE.encodeFunctionData('updatePrediksiAI', [
    clampedScore,
    packedStatus,
  ]);

  return {
    score: clampedScore,
    decisionLabel: cleanDecision,
    packedStatus,
    tensorScaled,
    pillarWeights,
    tensorDigest,
    tensorAbiBytesHex,
    functionSelector: calldataHex.slice(0, 10),
    calldataHex,
    calldataByteLength: (calldataHex.length - 2) / 2,
  };
}

export async function estimateOracleCalldataGas(params: {
  rpcUrl: string;
  contractAddress: string;
  calldataHex: string;
  fromAddress?: string;
}): Promise<{
  gasUnits: string;
  gasPriceGwei: string;
  estFeeNative: string;
}> {
  const cleanAddr = params.contractAddress.trim();
  if (!isAddress(cleanAddr)) {
    throw new Error('Alamat Smart Contract tidak valid.');
  }
  const safeRpc = assertSafeRpcUrl(params.rpcUrl);
  const provider = new JsonRpcProvider(safeRpc);
  const txReq: { to: string; data: string; from?: string } = {
    to: getAddress(cleanAddr),
    data: params.calldataHex,
  };
  if (params.fromAddress && isAddress(params.fromAddress)) {
    txReq.from = getAddress(params.fromAddress);
  }

  const [gasEst, feeData] = await Promise.all([
    provider.estimateGas(txReq).catch(() => 65000n),
    provider.getFeeData().catch(() => null),
  ]);
  const gasPrice = feeData?.gasPrice ?? feeData?.maxFeePerGas ?? 0n;
  const estFeeWei = gasEst * gasPrice;

  return {
    gasUnits: gasEst.toString(),
    gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
    estFeeNative: estFeeWei > 0n ? (+formatEther(estFeeWei)).toFixed(6) : '0',
  };
}

export async function submitCalldataToPolygonAmoy(params: {
  contractAddress: string;
  calldataHex: string;
  autoSwitchToAmoy?: boolean;
}): Promise<{
  txHash: string;
  blockNumber: number;
  confirmations: number;
  operator: string;
  gasUsed: string;
  gasPriceGwei: string;
  txFeeNative: string;
  sigR: string;
  sigS: string;
  sigV: number | null;
  timestampMs: number;
}> {
  assertWeb3OperationAllowed('submit calldata Polygon Amoy');
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error('Wallet Web3 (MetaMask / Rabby) tidak terdeteksi untuk mengirim transaksi ke Polygon Amoy.');
  }
  const cleanAddr = params.contractAddress.trim();
  if (!isAddress(cleanAddr)) {
    throw new Error('Alamat kontrak AIOracle di Polygon Amoy tidak valid.');
  }

  let provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  let net = await provider.getNetwork();

  if (Number(net.chainId) !== POLYGON_AMOY_PRESET.chainId) {
    if (params.autoSwitchToAmoy) {
      await switchWalletChain(POLYGON_AMOY_PRESET);
      provider = new BrowserProvider(eth as never);
      net = await provider.getNetwork();
    } else {
      throw new Error(
        `Wallet berada di Chain ID ${Number(net.chainId)}. Switch ke Polygon Amoy (${POLYGON_AMOY_PRESET.chainId}) terlebih dahulu.`
      );
    }
  }

  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();

  const tx = await signer.sendTransaction({
    to: getAddress(cleanAddr),
    data: params.calldataHex,
  });
  const receipt = await tx.wait(1);
  const fetchedTx = await provider.getTransaction(tx.hash).catch(() => null);

  const gasUsed = receipt?.gasUsed ?? 0n;
  const gasPrice = receipt?.gasPrice ?? fetchedTx?.gasPrice ?? 0n;
  const feeWei = gasUsed * gasPrice;

  return {
    txHash: String(tx.hash),
    blockNumber: Number(receipt?.blockNumber || 0),
    confirmations: 1,
    operator: signerAddress,
    gasUsed: gasUsed > 0n ? gasUsed.toString() : '—',
    gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
    txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
    sigR: fetchedTx?.signature?.r || '—',
    sigS: fetchedTx?.signature?.s || '—',
    sigV: fetchedTx?.signature?.v ?? null,
    timestampMs: Date.now(),
  };
}

export async function confirmReceiptStatusOnChain(
  rpcUrl: string,
  txHash: string
): Promise<{
  confirmed: boolean;
  statusOk: boolean;
  blockNumber: number;
  confirmations: number;
  gasUsed: string;
  gasPriceGwei: string;
  txFeeNative: string;
}> {
  if (!/^0x[a-fA-F0-9]{64}$/.test(txHash.trim())) {
    throw new Error('Format Tx Hash tidak valid.');
  }
  const safeRpc = assertSafeRpcUrl(rpcUrl);
  const provider = new JsonRpcProvider(safeRpc);
  const [rc, latestBlock] = await Promise.all([
    provider.getTransactionReceipt(txHash.trim()),
    provider.getBlockNumber(),
  ]);
  if (!rc) {
    return {
      confirmed: false,
      statusOk: false,
      blockNumber: 0,
      confirmations: 0,
      gasUsed: '0',
      gasPriceGwei: '0',
      txFeeNative: '0',
    };
  }
  const gasUsed = rc.gasUsed ?? 0n;
  const gasPrice = rc.gasPrice ?? 0n;
  const feeWei = gasUsed * gasPrice;
  const confirmations = Math.max(1, latestBlock - rc.blockNumber + 1);
  return {
    confirmed: confirmations >= 1,
    statusOk: rc.status === 1,
    blockNumber: rc.blockNumber,
    confirmations,
    gasUsed: gasUsed.toString(),
    gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
    txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
  };
}

export async function readErc20Balance(params: {
  rpcUrl: string;
  tokenAddress: string;
  walletAddress: string;
}): Promise<{ symbol: string; balance: string; decimals: number }> {
  const token = params.tokenAddress.trim();
  const wallet = params.walletAddress.trim();
  if (!isAddress(token) || !isAddress(wallet)) {
    throw new Error('Alamat token ERC-20 atau wallet tidak valid.');
  }
  const safeRpc = assertSafeRpcUrl(params.rpcUrl);
  const provider = new JsonRpcProvider(safeRpc);
  const erc20 = new Contract(
    getAddress(token),
    [
      'function balanceOf(address owner) view returns (uint256)',
      'function decimals() view returns (uint8)',
      'function symbol() view returns (string)',
    ],
    provider
  );
  const [rawBal, dec, sym] = await Promise.all([
    erc20.balanceOf(getAddress(wallet)),
    erc20.decimals().catch(() => 18),
    erc20.symbol().catch(() => 'TOKEN'),
  ]);
  const decimals = Number(dec);
  const formatted = (+formatUnits(rawBal, decimals)).toFixed(4);
  return { symbol: String(sym), balance: formatted, decimals };
}

export function buildExportedWeightsJson(params: {
  coin: string;
  tf: string;
  weights: CustomAiWeights;
  trainedModel: OnChainTrainedModel | null;
  globalRounds?: number;
}): string {
  const payload = {
    schema: 'hyperscope-federated-model-v1',
    exportedAt: new Date().toISOString(),
    coin: params.coin,
    tf: params.tf,
    globalRounds: params.globalRounds ?? 0,
    pillarWeights: params.weights,
    featureCoefficients: params.trainedModel?.featureCoefficients ?? {
      orderflow: +(params.weights.orderflow / 100).toFixed(4),
      funding: +(params.weights.funding / 100).toFixed(4),
      whales: +(params.weights.whales / 100).toFixed(4),
      divergence: +(params.weights.divergence / 100).toFixed(4),
      trend: +(params.weights.trend / 100).toFixed(4),
      quant: +((params.weights.quant ?? 15) / 100).toFixed(4),
    },
    validationAccuracyPct: params.trainedModel?.validationAccuracyPct ?? null,
    sampleBars: params.trainedModel?.sampleBars ?? null,
    weightHash: computePyTorchWeightHash(
      params.weights,
      params.trainedModel?.featureCoefficients ?? null
    ),
  };
  return JSON.stringify(payload, null, 2);
}

export const SOLIDITY_ORACLE_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract AIOracle {
    address public aiOperator;
    uint256 public latestPrediction;
    string public statusKeputusan;

    event PrediksiDiperbarui(
        uint256 indexed skor,
        string status,
        address indexed operator,
        uint256 timestamp
    );

    constructor() {
        aiOperator = msg.sender; // Hanya wallet AI kamu yang boleh update hasil
    }

    function updatePrediksiAI(uint256 _skor, string memory _status) public {
        require(msg.sender == aiOperator, "Bukan wallet AI resmi!");
        require(_skor <= 100, "Skor maksimal 100");
        latestPrediction = _skor;
        statusKeputusan = _status;
        emit PrediksiDiperbarui(_skor, _status, msg.sender, block.timestamp);
    }
}`;

export const PYTHON_WORKER_SOURCE = `import json, os, time
from pathlib import Path
import requests, torch
import torch.nn as nn
from web3 import Web3

# 1. KONEKSI KE JARINGAN BLOCKCHAIN (AMBIL PRIVATE KEY DARI ENV)
RPC_URL = os.getenv("RPC_URL", "https://rpc-amoy.polygon.technology")
CHAIN_ID = int(os.getenv("CHAIN_ID", "80002"))
CONTRACT_ADDRESS = os.getenv("CONTRACT_ADDRESS", "0xAlamatSmartContractKamu")
WALLET_ADDRESS = os.getenv("WALLET_ADDRESS", "0xAlamatWalletKamu")
PRIVATE_KEY = os.getenv("PRIVATE_KEY", "")  # Simpan di .env, jangan hardcode!

CONTRACT_ABI = [{
    "inputs": [
        {"internalType": "uint256", "name": "_skor", "type": "uint256"},
        {"internalType": "string", "name": "_status", "type": "string"}
    ],
    "name": "updatePrediksiAI",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
}]

web3 = Web3(Web3.HTTPProvider(RPC_URL))
assert web3.is_connected(), "Gagal konek ke RPC Blockchain"
contract = web3.eth.contract(address=Web3.to_checksum_address(CONTRACT_ADDRESS), abi=CONTRACT_ABI)

# 2. MUAT & JALANKAN MODEL AI PYTORCH (ai_buatan_sendiri.pth atau hyperscope_model_weights.json)
class CustomAI(nn.Module):
    def __init__(self):
        super().__init__()
        self.layer1 = nn.Linear(2, 8)
        self.aktivasi = nn.ReLU()
        self.layer2 = nn.Linear(8, 1)
        self.sigmoid = nn.Sigmoid()

    def forward(self, x):
        return self.sigmoid(self.layer2(self.aktivasi(self.layer1(x))))

if Path("ai_buatan_sendiri.pth").exists():
    model = CustomAI()
    model.load_state_dict(torch.load("ai_buatan_sendiri.pth", map_location="cpu"))
    model.eval()
    with torch.no_grad():
        probabilitas = float(model(torch.tensor([[6.0, 7.0]])).item())
else:
    bundle = json.loads(Path("hyperscope_model_weights.json").read_text())
    c = bundle["featureCoefficients"]
    res = requests.post("https://api.hyperliquid.xyz/info", json={"type": "metaAndAssetCtxs"}, timeout=10).json()
    meta, ctxs = res[0]["universe"], res[1]
    idx = next((i for i, u in enumerate(meta) if u["name"] == bundle["coin"]), 0)
    ctx = ctxs[idx]
    mark_px, prev_px = float(ctx["markPx"]), float(ctx["prevDayPx"])
    chg = (mark_px - prev_px) / prev_px * 100 if prev_px > 0 else 0.0
    x = [max(-1.0, min(1.0, chg / 5.0))] * 5
    z = sum(float(c[k]) * xi for k, xi in zip(["orderflow","funding","whales","divergence","trend"], x))
    probabilitas = float(torch.sigmoid(torch.tensor(z)).item())

skor_bulat = max(0, min(100, int(round(probabilitas * 100))))
keputusan = "DISETUJUI" if skor_bulat >= 70 else "DITOLAK"
print(f"Hasil AI -> Skor: {skor_bulat} | Keputusan: {keputusan}")

# 3. KIRIM HASIL AI KE BLOCKCHAIN (TRANSAKSI)
sender = Web3.to_checksum_address(WALLET_ADDRESS)
tx = contract.functions.updatePrediksiAI(skor_bulat, keputusan).build_transaction({
    "chainId": CHAIN_ID,
    "gas": 200000,
    "gasPrice": web3.eth.gas_price,
    "nonce": web3.eth.get_transaction_count(sender),
    "from": sender,
})
signed_tx = web3.eth.account.sign_transaction(tx, private_key=PRIVATE_KEY)
tx_hash = web3.eth.send_raw_transaction(signed_tx.raw_transaction)
receipt = web3.eth.wait_for_transaction_receipt(tx_hash)
print("Sukses tercatat di blok nomor:", receipt.blockNumber, "| Gas Used:", receipt.gasUsed)`;

export const AUTO_TRADER_ABI = [
  'function owner() view returns (address)',
  'function totalOrders() view returns (uint256)',
  'function executeSignalOrder(string memory _coin, bool _isLong, uint256 _leverage, uint256 _entryPxE6, uint256 _slPxE6, uint256 _tpPxE6, uint256 _pytorchScore, uint256 _smaSignal) public returns (uint256 orderId)',
  'event OrderSubmitted(uint256 indexed orderId, address indexed trader, string coin, bool isLong, uint256 leverage, uint256 entryPxE6, uint256 pytorchScore, uint256 smaSignal)',
];

const AUTO_TRADER_IFACE = new Interface(AUTO_TRADER_ABI);

export const SOLIDITY_AUTO_TRADER_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract HyperScopeAutoTrader {
    struct TradeOrder {
        address trader;
        string coin;
        bool isLong;
        uint256 leverage;
        uint256 entryPxE6;
        uint256 slPxE6;
        uint256 tpPxE6;
        uint256 pytorchScore;
        uint256 smaSignal;
        uint256 timestamp;
    }

    address public owner;
    uint256 public totalOrders;
    mapping(uint256 => TradeOrder) public orders;

    event OrderSubmitted(
        uint256 indexed orderId,
        address indexed trader,
        string coin,
        bool isLong,
        uint256 leverage,
        uint256 entryPxE6,
        uint256 pytorchScore,
        uint256 smaSignal
    );

    constructor() {
        owner = msg.sender;
    }

    function executeSignalOrder(
        string memory _coin,
        bool _isLong,
        uint256 _leverage,
        uint256 _entryPxE6,
        uint256 _slPxE6,
        uint256 _tpPxE6,
        uint256 _pytorchScore,
        uint256 _smaSignal
    ) public returns (uint256 orderId) {
        require(_pytorchScore <= 100, "Skor maksimal 100");
        require(_entryPxE6 > 0, "Harga entry harus > 0");
        totalOrders += 1;
        orderId = totalOrders;
        orders[orderId] = TradeOrder({
            trader: msg.sender,
            coin: _coin,
            isLong: _isLong,
            leverage: _leverage,
            entryPxE6: _entryPxE6,
            slPxE6: _slPxE6,
            tpPxE6: _tpPxE6,
            pytorchScore: _pytorchScore,
            smaSignal: _smaSignal,
            timestamp: block.timestamp
        });
        emit OrderSubmitted(orderId, msg.sender, _coin, _isLong, _leverage, _entryPxE6, _pytorchScore, _smaSignal);
    }
}`;

export function encodeAutoTradeCalldata(params: {
  contractMode: 'auto_trader' | 'ai_oracle';
  coin: string;
  side: 'LONG' | 'SHORT';
  leverage: number;
  entryPx: number;
  slPx: number;
  tpPx: number;
  pytorchScore: number;
  smaSignal: 0 | 1;
}): { calldataHex: string; functionName: string; summaryArgs: string } {
  const cleanCoin = params.coin.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'BTC';
  const clampedScore = Math.max(0, Math.min(100, Math.round(params.pytorchScore)));

  if (params.contractMode === 'ai_oracle') {
    const statusText = `${cleanCoin}:${params.side}_PY${clampedScore}_SMA${params.smaSignal}`.slice(0, 64);
    return {
      calldataHex: AI_ORACLE_IFACE.encodeFunctionData('updatePrediksiAI', [clampedScore, statusText]),
      functionName: 'updatePrediksiAI',
      summaryArgs: `(${clampedScore}, "${statusText}")`,
    };
  }

  const isLong = params.side === 'LONG';
  const levInt = Math.max(1, Math.round(params.leverage));
  const entryE6 = Math.max(1, Math.round(params.entryPx * 1e6));
  const slE6 = Math.max(1, Math.round(params.slPx * 1e6));
  const tpE6 = Math.max(1, Math.round(params.tpPx * 1e6));

  return {
    calldataHex: AUTO_TRADER_IFACE.encodeFunctionData('executeSignalOrder', [
      cleanCoin,
      isLong,
      levInt,
      entryE6,
      slE6,
      tpE6,
      clampedScore,
      params.smaSignal,
    ]),
    functionName: 'executeSignalOrder',
    summaryArgs: `("${cleanCoin}", ${isLong}, ${levInt}x, entry=${entryE6}, score=${clampedScore})`,
  };
}

export async function submitAutomatedWeb3Order(params: {
  contractAddress: string;
  targetChainId: number;
  contractMode: 'auto_trader' | 'ai_oracle';
  coin: string;
  side: 'LONG' | 'SHORT';
  leverage: number;
  entryPx: number;
  slPx: number;
  tpPx: number;
  pytorchScore: number;
  smaSignal: 0 | 1;
  autoSwitchChain?: boolean;
}): Promise<{
  txHash: string;
  blockNumber: number;
  operator: string;
  gasUsed: string;
  gasPriceGwei: string;
  txFeeNative: string;
  sigR: string;
  sigS: string;
  sigV: number | null;
  calldataHex: string;
  functionName: string;
  timestampMs: number;
}> {
  assertWeb3OperationAllowed('eksekusi order otomatis Web3');
  const eth = getInjectedEthereum();
  if (!eth) {
    throw new Error('Wallet Web3 (MetaMask / Rabby) tidak terdeteksi di browser.');
  }
  const cleanAddr = params.contractAddress.trim();
  if (!isAddress(cleanAddr)) {
    throw new Error('Alamat Smart Contract tujuan tidak valid (harus 0x... 42 karakter).');
  }

  let provider = new BrowserProvider(eth as never);
  await provider.send('eth_requestAccounts', []);
  let net = await provider.getNetwork();

  if (Number(net.chainId) !== params.targetChainId) {
    const preset = EVM_CHAIN_PRESETS.find(c => c.chainId === params.targetChainId);
    if (params.autoSwitchChain && preset) {
      await switchWalletChain(preset);
      provider = new BrowserProvider(eth as never);
      net = await provider.getNetwork();
    } else {
      throw new Error(
        `Wallet aktif di Chain ID ${Number(net.chainId)}, sedangkan target kontrak ada di Chain ID ${params.targetChainId}.`
      );
    }
  }

  const checksumContract = getAddress(cleanAddr);
  const code = await provider.getCode(checksumContract);
  if (!code || code === '0x') {
    throw new Error(`Tidak ditemukan Smart Contract aktif di alamat ${checksumContract} pada jaringan ini.`);
  }

  const encoded = encodeAutoTradeCalldata({
    contractMode: params.contractMode,
    coin: params.coin,
    side: params.side,
    leverage: params.leverage,
    entryPx: params.entryPx,
    slPx: params.slPx,
    tpPx: params.tpPx,
    pytorchScore: params.pytorchScore,
    smaSignal: params.smaSignal,
  });

  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();

  const tx = await signer.sendTransaction({
    to: checksumContract,
    data: encoded.calldataHex,
  });
  const receipt = await tx.wait(1);
  const fetchedTx = await provider.getTransaction(tx.hash).catch(() => null);

  const gasUsed = receipt?.gasUsed ?? 0n;
  const gasPrice = receipt?.gasPrice ?? fetchedTx?.gasPrice ?? 0n;
  const feeWei = gasUsed * gasPrice;

  return {
    txHash: String(tx.hash),
    blockNumber: Number(receipt?.blockNumber || 0),
    operator: signerAddress,
    gasUsed: gasUsed > 0n ? gasUsed.toString() : '—',
    gasPriceGwei: gasPrice > 0n ? (+formatUnits(gasPrice, 'gwei')).toFixed(2) : '0',
    txFeeNative: feeWei > 0n ? (+formatEther(feeWei)).toFixed(6) : '0',
    sigR: fetchedTx?.signature?.r || '—',
    sigS: fetchedTx?.signature?.s || '—',
    sigV: fetchedTx?.signature?.v ?? null,
    calldataHex: encoded.calldataHex,
    functionName: encoded.functionName,
    timestampMs: Date.now(),
  };
}
