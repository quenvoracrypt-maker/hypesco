"""
HyperScope AI Oracle Worker (PyTorch + Web3.py)
-----------------------------------------------
Mendukung DUA mode:
1) Model PyTorch lokal kamu (`ai_buatan_sendiri.pth` dengan class CustomAI).
2) Bobot terlatih HyperScope (`hyperscope_model_weights.json`) + data live Hyperliquid L1.

Instalasi dependensi:
  pip install web3 torch requests

Jalankan:
  export RPC_URL="https://rpc-amoy.polygon.technology"
  export CHAIN_ID="80002"
  export CONTRACT_ADDRESS="0xAlamatSmartContractKamu"
  export WALLET_ADDRESS="0xAlamatWalletKamu"
  export PRIVATE_KEY="PRIVATE_KEY_DARI_ENV"
  python scripts/ai_oracle_worker.py
"""

import json
import os
import time
from pathlib import Path

import requests
import torch
import torch.nn as nn
from web3 import Web3

# ==========================================
# 1. KONEKSI KE JARINGAN BLOCKCHAIN
# ==========================================
RPC_URL = os.getenv("RPC_URL", "https://rpc-amoy.polygon.technology")
CHAIN_ID = int(os.getenv("CHAIN_ID", "80002"))  # Polygon Amoy: 80002 | Sepolia: 11155111 | HyperEVM: 999
CONTRACT_ADDRESS = os.getenv("CONTRACT_ADDRESS", "0x0000000000000000000000000000000000000000")
WALLET_ADDRESS = os.getenv("WALLET_ADDRESS", "0x0000000000000000000000000000000000000000")
PRIVATE_KEY = os.getenv("PRIVATE_KEY", "")  # Simpan di environment variable / .env!
TARGET_COIN = os.getenv("TARGET_COIN", "BTC")

CONTRACT_ABI = [
    {
        "inputs": [
            {"internalType": "uint256", "name": "_skor", "type": "uint256"},
            {"internalType": "string", "name": "_status", "type": "string"},
        ],
        "name": "updatePrediksiAI",
        "outputs": [],
        "stateMutability": "nonpayable",
        "type": "function",
    },
    {
        "inputs": [],
        "name": "latestPrediction",
        "outputs": [{"internalType": "uint256", "name": "", "type": "uint256"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [],
        "name": "statusKeputusan",
        "outputs": [{"internalType": "string", "name": "", "type": "string"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [],
        "name": "aiOperator",
        "outputs": [{"internalType": "address", "name": "", "type": "address"}],
        "stateMutability": "view",
        "type": "function",
    },
]


# ==========================================
# 2. MUAT & JALANKAN MODEL AI KAMU (PYTORCH)
# ==========================================
class CustomAI(nn.Module):
    def __init__(self):
        super().__init__()
        self.layer1 = nn.Linear(2, 8)
        self.aktivasi = nn.ReLU()
        self.layer2 = nn.Linear(8, 1)
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.sigmoid(self.layer2(self.aktivasi(self.layer1(x))))


def fetch_hyperliquid_live_features(coin: str = "BTC") -> list[float]:
    resp = requests.post(
        "https://api.hyperliquid.xyz/info",
        json={"type": "metaAndAssetCtxs"},
        timeout=10,
    )
    resp.raise_for_status()
    meta, ctxs = resp.json()
    universe = meta.get("universe", [])
    idx = next((i for i, u in enumerate(universe) if u.get("name") == coin), 0)
    ctx = ctxs[idx]

    mark_px = float(ctx.get("markPx", 0) or 0)
    prev_px = float(ctx.get("prevDayPx", mark_px) or mark_px)
    oracle_px = float(ctx.get("oraclePx", mark_px) or mark_px)
    funding = float(ctx.get("funding", 0) or 0)
    oi = float(ctx.get("openInterest", 0) or 0)

    chg_pct = ((mark_px - prev_px) / prev_px * 100.0) if prev_px > 0 else 0.0
    prem_pct = ((mark_px - oracle_px) / oracle_px * 100.0) if oracle_px > 0 else 0.0
    funding_apr = funding * 100.0 * 24.0 * 365.0

    return [
        max(-1.0, min(1.0, prem_pct / 0.15)),
        max(-1.0, min(1.0, (funding_apr - 10.95) / 55.0)),
        max(-1.0, min(1.0, (oi * mark_px) / 5e8 - 0.2)),
        max(-1.0, min(1.0, chg_pct / 6.0)),
        max(-1.0, min(1.0, chg_pct / 4.0)),
    ]


def compute_prediction() -> tuple[int, str]:
    weights_file = Path("hyperscope_model_weights.json")
    pth_file = Path("ai_buatan_sendiri.pth")

    if pth_file.exists():
        model = CustomAI()
        model.load_state_dict(torch.load(pth_file, map_location="cpu"))
        model.eval()
        features = fetch_hyperliquid_live_features(TARGET_COIN)
        with torch.no_grad():
            data_input = torch.tensor([[6.0 + features[3], 7.0 + features[1]]], dtype=torch.float32)
            probabilitas = float(model(data_input).item())
    elif weights_file.exists():
        bundle = json.loads(weights_file.read_text(encoding="utf-8"))
        c = bundle.get("featureCoefficients", {})
        features = fetch_hyperliquid_live_features(bundle.get("coin", TARGET_COIN))
        keys = ["orderflow", "funding", "whales", "divergence", "trend"]
        z = sum(float(c.get(k, 0.2)) * x for k, x in zip(keys, features))
        probabilitas = float(torch.sigmoid(torch.tensor(z)).item())
    else:
        features = fetch_hyperliquid_live_features(TARGET_COIN)
        z = sum(0.2 * x for x in features)
        probabilitas = float(torch.sigmoid(torch.tensor(z)).item())

    skor_bulat = max(0, min(100, int(round(probabilitas * 100))))
    keputusan = "DISETUJUI" if skor_bulat >= 70 else "DITOLAK"
    return skor_bulat, keputusan


# ==========================================
# 3. KIRIM HASIL AI KE BLOCKCHAIN (TRANSAKSI)
# ==========================================
def main():
    if not PRIVATE_KEY:
        raise RuntimeError("Set environment variable PRIVATE_KEY terlebih dahulu!")

    web3 = Web3(Web3.HTTPProvider(RPC_URL))
    if not web3.is_connected():
        raise ConnectionError(f"Gagal terhubung ke RPC: {RPC_URL}")
    print("Terhubung ke jaringan Blockchain!")

    skor_bulat, keputusan = compute_prediction()
    print(f"Hasil AI -> Skor: {skor_bulat} | Keputusan: {keputusan}")

    contract = web3.eth.contract(
        address=Web3.to_checksum_address(CONTRACT_ADDRESS),
        abi=CONTRACT_ABI,
    )
    sender = Web3.to_checksum_address(WALLET_ADDRESS)
    nonce = web3.eth.get_transaction_count(sender)

    tx = contract.functions.updatePrediksiAI(skor_bulat, keputusan).build_transaction(
        {
            "chainId": CHAIN_ID,
            "gas": 200000,
            "gasPrice": web3.eth.gas_price,
            "nonce": nonce,
            "from": sender,
        }
    )

    signed_tx = web3.eth.account.sign_transaction(tx, private_key=PRIVATE_KEY)
    tx_hash = web3.eth.send_raw_transaction(signed_tx.raw_transaction)
    print("Mengirim prediksi ke blockchain... Hash:", web3.to_hex(tx_hash))

    receipt = web3.eth.wait_for_transaction_receipt(tx_hash)
    print(f"Sukses tercatat di blok nomor: {receipt.blockNumber} (gasUsed={receipt.gasUsed}) @ {int(time.time())}")


if __name__ == "__main__":
    main()
