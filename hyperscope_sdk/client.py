"""Lightweight read-only client for HyperScope Public API v1."""

from __future__ import annotations

import re
from typing import Any, Dict, Optional
from urllib.parse import quote

import requests

_COIN_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,32}$")
_ADDR_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")


class HyperScopeAPIError(RuntimeError):
    """Raised when the HyperScope API returns a non-OK response."""


class HyperScopeClient:
    """Read-only HTTP client for HyperScope ``/api/v1`` endpoints."""

    def __init__(
        self,
        base_url: str,
        api_key: Optional[str] = None,
        timeout: float = 10.0,
        session: Optional[requests.Session] = None,
    ) -> None:
        cleaned = (base_url or "").strip().rstrip("/")
        if not cleaned.startswith(("https://", "http://")):
            raise ValueError("base_url harus diawali http:// atau https://")
        self.base_url = cleaned
        self.api_key = api_key.strip() if api_key else None
        self.timeout = timeout
        self._session = session or requests.Session()

    def _headers(self) -> Dict[str, str]:
        headers = {"Accept": "application/json"}
        if self.api_key:
            headers["X-API-Key"] = self.api_key
        return headers

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        url = f"{self.base_url}/api/v1{path}"
        resp = self._session.get(
            url,
            params=params,
            headers=self._headers(),
            timeout=self.timeout,
        )
        try:
            payload = resp.json()
        except ValueError as exc:
            raise HyperScopeAPIError(f"Respon bukan JSON (HTTP {resp.status_code})") from exc

        if not resp.ok or not payload.get("ok"):
            err = payload.get("error") or f"HTTP {resp.status_code}"
            raise HyperScopeAPIError(str(err))
        return payload.get("data")

    @staticmethod
    def _check_coin(coin: str) -> str:
        c = (coin or "").strip().upper()
        if not _COIN_RE.match(c):
            raise ValueError(f"Simbol coin tidak valid: {coin!r}")
        return quote(c, safe="")

    @staticmethod
    def _check_address(address: str) -> str:
        addr = (address or "").strip()
        if not _ADDR_RE.match(addr):
            raise ValueError(f"Alamat wallet 0x tidak valid: {address!r}")
        return addr

    def health(self) -> Any:
        return self._get("/health")

    def markets(self, limit: int = 30, sort: str = "vol") -> Any:
        return self._get("/markets", params={"limit": limit, "sort": sort})

    def orderbook(self, coin: str, depth: int = 15) -> Any:
        return self._get(f"/orderbook/{self._check_coin(coin)}", params={"depth": depth})

    def signals(
        self,
        coin: str,
        tf: str = "1h",
        max_dd: float = 10,
        target_tp: float = 20,
        breakeven: float = 10,
    ) -> Any:
        return self._get(
            f"/signals/{self._check_coin(coin)}",
            params={
                "tf": tf,
                "maxDd": max_dd,
                "targetTp": target_tp,
                "breakeven": breakeven,
            },
        )

    def funding(self, limit: int = 25) -> Any:
        return self._get("/funding", params={"limit": limit})

    def spot(self, limit: int = 30) -> Any:
        return self._get("/spot", params={"limit": limit})

    def dev_wallet(self) -> Any:
        return self._get("/dev-wallet")

    def wallet(self, address: str) -> Any:
        return self._get(f"/wallet/{self._check_address(address)}")

    def whales(self, limit: int = 20, window: str = "day") -> Any:
        return self._get("/whales", params={"limit": limit, "window": window})

    def hyperevm(self) -> Any:
        return self._get("/hyperevm")

    def validators(self) -> Any:
        return self._get("/validators")

    def auction(self) -> Any:
        return self._get("/auction")
