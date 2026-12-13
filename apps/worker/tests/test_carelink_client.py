import httpx
import pytest

from carelink import CareLinkClient, RefreshRefused, TokenBundle, TransientError
from carelink.client import COMMON_HEADERS
from tests.synthetic import DISCOVERY_URL, FakeCareLink, make_payload


def fake() -> FakeCareLink:
    from datetime import datetime

    return FakeCareLink(payload_for=lambda _: make_payload(datetime(2026, 12, 13, 10, 0)))


def test_refresh_rotates_and_old_token_dies() -> None:
    fc = fake()
    bundle = TokenBundle.from_mapping(fc.issue())
    client = CareLinkClient(fc.client(), DISCOVERY_URL)
    cfg = client.config("CL")
    new = client.refresh(cfg, bundle)
    assert new.refresh_token != bundle.refresh_token
    with pytest.raises(RefreshRefused):
        client.refresh(cfg, bundle)


@pytest.mark.parametrize("status", [400, 401, 403])
def test_refused_codes(status: int) -> None:
    fc = fake()
    fc.refresh_status = status
    client = CareLinkClient(fc.client(), DISCOVERY_URL)
    with pytest.raises(RefreshRefused) as e:
        client.refresh(client.config("CL"), TokenBundle.from_mapping(fc.issue()))
    assert e.value.status_code == status


def test_5xx_and_network_are_transient() -> None:
    fc = fake()
    fc.refresh_status = 503
    client = CareLinkClient(fc.client(), DISCOVERY_URL)
    with pytest.raises(TransientError):
        client.refresh(client.config("CL"), TokenBundle.from_mapping(fc.issue()))

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("synthetic")

    with pytest.raises(TransientError):
        CareLinkClient(httpx.Client(transport=httpx.MockTransport(boom)), DISCOVERY_URL).config("CL")


def test_does_not_mutate_global_headers_and_hides_tokens() -> None:
    fc = fake()
    bundle = TokenBundle.from_mapping(fc.issue())
    client = CareLinkClient(fc.client(), DISCOVERY_URL)
    client.get_user(client.config("CL"), bundle)
    assert "Authorization" not in COMMON_HEADERS
    assert bundle.refresh_token not in repr(bundle) and bundle.access_token not in repr(bundle)
