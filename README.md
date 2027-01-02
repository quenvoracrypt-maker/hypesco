# HyperScope

Web terminal Hyperliquid (market data, order book depth, quant & 3-AI signals, wallet monitor, and public API v1) dilengkapi paket Python SDK read-only (`hyperscope-api-client`).

## Web App (Node.js / Vite)

```bash
npm install
npm run dev
npm run build
```

The web app is deployed automatically to GitHub Pages from `main`. The production
build derives the repository subpath automatically, so local development still
uses `/` while Pages uses `/hypesco/`.

GitHub Pages hosts the static web client only. The Node.js API in `server.ts`
must run separately when API-key management or `/api/v1/*` endpoints are needed.

## Python SDK & Oracle Worker

```bash
conda env update --file environment.yml --name base
flake8 . --count --select=E9,F63,F7,F82 --show-source --statistics
pytest
python -m build
```

Contoh penggunaan `hyperscope_sdk`:

```python
from hyperscope_sdk import HyperScopeClient

client = HyperScopeClient("https://YOUR_HYPERSCOPE_URL", api_key="hs_live_KEY_ANDA")
print(client.signals("BTC", tf="1h"))
```

Untuk menjalankan `scripts/ai_oracle_worker.py`, pasang extras opsional `pip install -e ".[oracle]"`.
