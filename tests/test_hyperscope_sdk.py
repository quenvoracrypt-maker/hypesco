"""Unit tests for HyperScope Public API v1 Python SDK."""

import pytest

from hyperscope_sdk import HyperScopeAPIError, HyperScopeClient


class _FakeResponse:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._payload = payload

    def json(self) -> dict:
        return self._payload


class _FakeSession:
    def __init__(self, response: _FakeResponse):
        self.response = response
        self.calls = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append(
            {"url": url, "params": params, "headers": headers, "timeout": timeout}
        )
        return self.response


def test_signals_sends_api_key_and_params():
    session = _FakeSession(_FakeResponse(200, {"ok": True, "data": {"coin": "BTC", "signal": "LONG"}}))
    client = HyperScopeClient("https://example.com/", api_key="hs_live_test", session=session)

    data = client.signals("btc", tf="1h", max_dd=10, target_tp=20, breakeven=10)

    assert data["coin"] == "BTC"
    call = session.calls[0]
    assert call["url"] == "https://example.com/api/v1/signals/BTC"
    assert call["headers"]["X-API-Key"] == "hs_live_test"
    assert call["params"]["maxDd"] == 10
    assert call["params"]["targetTp"] == 20


def test_invalid_inputs_rejected():
    client = HyperScopeClient("https://example.com")
    with pytest.raises(ValueError):
        client.orderbook("BTC!bad")
    with pytest.raises(ValueError):
        client.wallet("0x1234")
    with pytest.raises(ValueError):
        HyperScopeClient("ftp://invalid")


def test_api_error_raised_when_not_ok():
    session = _FakeSession(_FakeResponse(401, {"ok": False, "error": "API key tidak valid"}))
    client = HyperScopeClient("https://example.com", api_key="hs_live_bad", session=session)

    with pytest.raises(HyperScopeAPIError, match="API key tidak valid"):
        client.markets()
